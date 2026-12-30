"""Forecasts how a threat might develop. Every output is a possibility with stated support and assumptions."""
import math
from datetime import timedelta

import networkx as nx
import numpy as np
from sqlalchemy.orm import Session

from app.engines.dna.engine import compare, profile
from app.engines.graph.engine import build, clusters, latest_class, simple
from app.engines.risk.engine import assess
from app.repositories.context import IntelContext

VERSION = "forecast-1.1.0"
HORIZONS = (7, 14, 28)


def risk_history(db: Session, org_id, indicator_id, first, now, points: int = 9) -> list[dict]:
    """Re-runs the risk engine on the evidence that existed at each past moment."""
    span = max((now - first).total_seconds(), 1)
    out = []
    for k in range(points):
        t = first + timedelta(seconds=span * (k + 1) / points)
        ctx = IntelContext(db, org_id, t)
        if indicator_id in ctx.indicators and ctx.known(indicator_id):
            r = assess(ctx, indicator_id)
            out.append({"at": t, "score": r["score"], "confidence": r["confidence"]})
    return out


def _fit(xs, ys):
    """Weighted straight line (recent points count more) with its residual spread."""
    w = 0.75 ** np.arange(len(xs))[::-1]
    slope, icept = np.polyfit(xs, ys, 1, w=np.sqrt(w)) if len(xs) > 1 and np.ptp(xs) > 0 else (0.0, ys[-1])
    sd = float(np.sqrt(np.average((ys - (slope * xs + icept)) ** 2, weights=w))) if len(xs) > 2 else 12.0
    return float(slope), float(icept), max(sd, 3.0)


def forecast(history: list[dict]) -> dict:
    if len(history) < 4:
        return {"available": False, "reason": "At least four dated risk points are needed for a trajectory.", "points": [], "backtest_mae": None}
    t0 = history[0]["at"]
    xs = np.array([(h["at"] - t0).total_seconds() / 86400 for h in history])
    ys = np.array([h["score"] for h in history])
    slope, _, sd = _fit(xs, ys)
    pts = []
    for hz in HORIZONS:
        mid = ys[-1] + slope * 14 * (1 - math.exp(-hz / 14))  # damped: trends rarely continue in a straight line
        half = 1.28 * sd * math.sqrt(1 + hz / 14)
        pts.append({"at": history[-1]["at"] + timedelta(days=hz), "days": hz, "score": round(float(np.clip(mid, 0, 100)), 1),
                    "low": round(float(np.clip(mid - half, 0, 100)), 1), "high": round(float(np.clip(mid + half, 0, 100)), 1)})
    errs = []
    for cut in range(3, len(xs)):
        s, _, _ = _fit(xs[:cut], ys[:cut])
        dt = xs[cut] - xs[cut - 1]
        errs.append(abs(ys[cut] - np.clip(ys[cut - 1] + s * 14 * (1 - math.exp(-dt / 14)), 0, 100)))
    return {"available": True, "points": pts, "trend_per_week": round(slope * 7, 2), "backtest_mae": round(float(np.mean(errs)), 1), "backtest_points": len(errs),
            "interval": "80% range from past fit error. Not a guarantee."}


def predict(db: Session, ctx: IntelContext, i) -> dict:
    ind = ctx.indicators[i]
    first = min([o.observed_at for o in ctx.observations.get(i, [])] + [r.first_seen for r in ctx.adjacent.get(i, [])], default=ctx.as_of)
    history = risk_history(db, ctx.org_id, i, first, ctx.as_of)
    fc = forecast(history)
    g = build(ctx)
    s, groups = simple(g), clusters(ctx, g)
    members = {n for n, c in groups.items() if c == groups.get(i)} or {i}
    scenarios = []

    moves = [r for r in ctx.relationships if r.type == "resolves_to" and r.source_indicator_id in members]
    if moves:
        # Rate over the last 90 days: how often names in this cluster took a new address.
        window = [r for r in moves if (ctx.as_of - r.first_seen).days <= 90]
        lam = len(window) / 90 * 30
        scenarios.append({"kind": "infrastructure_change", "title": "The cluster takes on new hosting within 30 days", "probability": round(1 - math.exp(-lam), 2),
                          "confidence": round(min(0.75, 0.25 + 0.07 * len(window)), 2),
                          "supporting": [{"text": f"{ctx.indicators[r.source_indicator_id].value} first used {ctx.indicators[r.target_indicator_id].value} on {r.first_seen:%d %b %Y}", "evidence": ctx.codes(r.evidence_ids)}
                                         for r in sorted(window, key=lambda r: r.first_seen, reverse=True)[:4]],
                          "assumptions": ["Address changes arrive independently at the recent rate (Poisson model)."],
                          "uncertainty": f"Based on {len(window)} address changes in 90 days across {len(members)} connected indicators.",
                          "verify": "Watch passive DNS for the names listed here and alert on new A or AAAA records."})

    # What followed the same event types in earlier incidents?
    mine = [e for e in ctx.events if e.indicator_id == i]
    if mine:
        last, nexts, seen_n, where = mine[-1], {}, 0, []
        for iid in ctx.incidents:
            seq = [e for e in ctx.events if e.incident_id == iid]
            for a, b in zip(seq, seq[1:]):
                if a.type == last.type and b.type != a.type and a.indicator_id != i:
                    seen_n += 1
                    nexts[b.type] = nexts.get(b.type, 0) + 1
                    where.append({"text": f"INC-{ctx.incidents[iid].number:03d}: {a.title.lower()} was followed by “{b.title}” {(b.occurred_at - a.occurred_at).total_seconds() / 60:.0f} minutes later",
                                  "evidence": ctx.codes([x for x in (a.evidence_id, b.evidence_id) if x])})
        if nexts:
            top = max(nexts, key=nexts.get)
            scenarios.append({"kind": "historical_pattern", "title": f"“{last.type.replace('_', ' ')}” is followed by “{top.replace('_', ' ')}”", "probability": round((nexts[top] + 1) / (seen_n + 3), 2),
                              "confidence": round(min(0.6, 0.15 + 0.1 * seen_n), 2), "supporting": where[:4],
                              "assumptions": ["Past incidents in this workspace are representative.", "Laplace smoothing is applied because the sample is small."],
                              "uncertainty": f"Only {seen_n} comparable sequence{'s' if seen_n != 1 else ''} on record.", "verify": f"Check the affected asset for {top.replace('_', ' ')} activity after {last.occurred_at:%d %b %Y %H:%M} UTC."})

    related = []
    if i in s:
        candidates = [n for n in nx.single_source_shortest_path_length(s, i, cutoff=3) if n != i and not s.has_edge(i, n) and ctx.indicators[n].type in ("domain", "ipv4", "ipv6", "url", "hash")]
        ranked = sorted(nx.adamic_adar_index(s, [(i, n) for n in candidates]), key=lambda x: -x[2])
        for _, n, v in ranked[:5]:
            if v > 0:
                related.append({"id": str(n), "type": ctx.indicators[n].type, "value": ctx.indicators[n].value, "score": round(1 - math.exp(-v), 2), "classification": latest_class(ctx, n),
                                "shared": [ctx.indicators[x].value for x in list(nx.common_neighbors(s, i, n))[:4]]})

    me, similar = profile(ctx, i), []
    for iid, ids in ctx.incident_indicators.items():
        best = max(((compare(me, profile(ctx, n)), n) for n in ids if n != i and ctx.known(n)), key=lambda x: x[0]["similarity"], default=None)
        if best and best[0]["similarity"] >= 0.08:
            inc = ctx.incidents[iid]
            similar.append({"incident_id": str(iid), "number": inc.number, "title": inc.title, "severity": inc.severity, "status": inc.status, "similarity": best[0]["similarity"],
                            "closest_indicator": ctx.indicators[best[1]].value, "why": best[0]["explanation"]})
    similar.sort(key=lambda x: -x["similarity"])
    n_obs = len(ctx.observations.get(i, []))
    overall = min(0.8, 0.15 + 0.05 * min(n_obs, 6) + (0.2 if fc["available"] and fc["backtest_mae"] < 12 else 0) + (0.1 if similar else 0))
    return {"label": "PREDICTION", "model_version": VERSION, "indicator": {"id": str(i), "type": ind.type, "value": ind.value}, "as_of": ctx.as_of, "history": history, "forecast": fc,
            "scenarios": sorted(scenarios, key=lambda x: -x["probability"]), "related": related, "similar_incidents": similar[:4], "confidence": round(overall, 2),
            "uncertainty": [f"{n_obs} observations support this indicator.", "Models use only this workspace's records.", "Probabilities come from small samples and are not externally calibrated."],
            "disclaimer": "These are possible developments, not findings. Nothing here has been observed."}
