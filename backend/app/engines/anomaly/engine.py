"""Behavioural anomaly detection: Isolation Forest + Local Outlier Factor + robust per-subject deviation.

Fitted on the earlier part of the data and scored on the later part, so reported metrics are out-of-sample.
An anomaly is unusual behaviour. It is not proof of malicious activity.
"""
import hashlib

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.metrics import average_precision_score, precision_recall_fscore_support
from sklearn.neighbors import LocalOutlierFactor
from sklearn.preprocessing import RobustScaler

NAME = "behaviour-ensemble"
FEATURES = ["logins", "failed_logins", "distinct_ips", "requests", "bytes_out_mb", "off_hours_ratio", "new_device"]
LABELS = {"logins": "sign-ins", "failed_logins": "failed sign-ins", "distinct_ips": "distinct addresses", "requests": "requests", "bytes_out_mb": "MB sent out",
          "off_hours_ratio": "off-hours share", "new_device": "new device"}
FLOOR = {"logins": 1.5, "failed_logins": 1.0, "distinct_ips": 0.8, "requests": 40, "bytes_out_mb": 6, "off_hours_ratio": 0.05, "new_device": 0.35}
PARAMS = {"isolation_forest": {"n_estimators": 250, "random_state": 11}, "lof": {"n_neighbors": 25}, "threshold": 0.62, "train_fraction": 0.5,
          "weights": {"isolation_forest": 0.3, "lof": 0.2, "deviation": 0.5}}


class NotEnoughData(ValueError):
    pass


def _features(df: pd.DataFrame, train: pd.Series):
    x = df[FEATURES].astype(float).copy()
    for c in ("requests", "bytes_out_mb", "failed_logins"):
        x[c] = np.log1p(x[c])
    z = pd.DataFrame(0.0, index=df.index, columns=FEATURES)
    for f in FEATURES:
        base = df[train].groupby("subject")[f]
        med = df["subject"].map(base.median()).fillna(df.loc[train, f].median())
        mad = df["subject"].map(base.apply(lambda v: (v - v.median()).abs().median())).fillna(0) * 1.4826
        z[f] = (df[f] - med) / np.maximum(mad, FLOOR[f])
    return x, z


def run(df: pd.DataFrame) -> dict:
    df = df.sort_values(["at", "subject"]).reset_index(drop=True)
    if len(df) < 60 or df["at"].nunique() < 6:
        raise NotEnoughData("Anomaly analysis needs at least 60 records across 6 or more time windows.")
    cut = df["at"].drop_duplicates().sort_values().iloc[int(df["at"].nunique() * PARAMS["train_fraction"])]
    train = df["at"] < cut
    x, z = _features(df, train)
    scaler = RobustScaler().fit(x[train])
    xt, xa = scaler.transform(x[train]), scaler.transform(x)
    iso = IsolationForest(**PARAMS["isolation_forest"]).fit(xt)
    lof = LocalOutlierFactor(n_neighbors=min(PARAMS["lof"]["n_neighbors"], len(xt) - 1), novelty=True).fit(xt)

    def squash(raw):
        """0.5 at the training 97th percentile, towards 1 beyond it."""
        ref, spread = np.quantile(raw[train], 0.97), max(np.quantile(raw[train], 0.97) - np.median(raw[train]), 1e-6)
        return 1 / (1 + np.exp(-2.2 * (raw - ref) / spread))

    parts = {"isolation_forest": squash(-iso.score_samples(xa)), "lof": squash(np.log(-lof.score_samples(xa))),
             "deviation": 1 / (1 + np.exp(-(z.clip(lower=0).max(axis=1).to_numpy() - 4.5) * 0.9))}
    score = sum(PARAMS["weights"][k] * v for k, v in parts.items())
    test = ~train
    flagged = score >= PARAMS["threshold"]
    metrics = {"evaluated_rows": int(test.sum()), "training_rows": int(train.sum()), "labelled": False}
    if "label" in df and df["label"].fillna("").astype(bool)[test].any():
        y = df["label"].fillna("").astype(bool).to_numpy()
        p, r, f1, _ = precision_recall_fscore_support(y[test], flagged[test], average="binary", zero_division=0)
        fp, tn = int((flagged & ~y & test).sum()), int((~flagged & ~y & test).sum())
        curve = []
        for t in np.linspace(0.3, 0.9, 13):
            pp, rr, _, _ = precision_recall_fscore_support(y[test], score[test] >= t, average="binary", zero_division=0)
            curve.append({"threshold": round(float(t), 2), "precision": round(float(pp), 3), "recall": round(float(rr), 3)})
        metrics |= {"labelled": True, "precision": round(float(p), 3), "recall": round(float(r), 3), "f1": round(float(f1), 3), "false_positive_rate": round(fp / max(fp + tn, 1), 4),
                    "average_precision": round(float(average_precision_score(y[test], score[test])), 3), "true_anomalies": int(y[test].sum()), "false_positives": fp,
                    "missed": int((~flagged & y & test).sum()), "curve": curve}
    found = []
    for n in np.flatnonzero(flagged & test):
        devs = sorted(({"feature": f, "label": LABELS[f], "value": float(df.at[n, f]), "deviation": round(float(z.at[n, f]), 1)} for f in FEATURES if z.at[n, f] >= 2.5), key=lambda d: -d["deviation"])
        why = ", ".join(f"{d['label']} at {d['value']:g} ({d['deviation']:g}× normal spread)" for d in devs[:3]) or "an unusual combination of otherwise ordinary values"
        found.append({"subject": df.at[n, "subject"], "at": df.at[n, "at"], "score": round(float(score[n]), 3), "detectors": {k: round(float(v[n]), 3) for k, v in parts.items()},
                      "features": {f: float(df.at[n, f]) for f in FEATURES}, "deviations": devs, "explanation": f"Unusual for {df.at[n, 'subject']}: {why}."})
    fp = hashlib.sha256(pd.util.hash_pandas_object(df[["subject", *FEATURES]], index=False).values.tobytes()).hexdigest()[:10]
    return {"version": f"1.1.0+{fp}", "parameters": PARAMS, "metrics": metrics, "anomalies": sorted(found, key=lambda a: -a["score"])}
