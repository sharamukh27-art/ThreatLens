import json
from datetime import timedelta

import pandas as pd
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.engines.anomaly import engine
from app.integrations.synthetic import DATASETS
from app.models import Anomaly, MLModelVersion, Organization
from app.services import activity


def synthetic_frame(org: Organization) -> pd.DataFrame:
    df = pd.read_csv(DATASETS / "telemetry.csv", keep_default_na=False)
    base = org.demo_anchor.replace(hour=0, minute=0, second=0, microsecond=0)
    df["at"] = [base + timedelta(days=int(d)) for d in df["day"]]
    return df


def analyse(db: Session, org: Organization, df: pd.DataFrame, dataset: str) -> tuple[MLModelVersion, int]:
    out = engine.run(df)
    mv = db.scalar(select(MLModelVersion).where(MLModelVersion.name == engine.NAME, MLModelVersion.version == out["version"], MLModelVersion.dataset == dataset))
    if mv is None:
        mv = MLModelVersion(name=engine.NAME, version=out["version"], dataset=dataset, parameters=out["parameters"], metrics=out["metrics"])
        db.add(mv)
        db.flush()
    db.execute(delete(Anomaly).where(Anomaly.org_id == org.id, Anomaly.model_version_id == mv.id))
    for a in out["anomalies"]:
        db.add(Anomaly(org_id=org.id, model_version_id=mv.id, subject=a["subject"], window_start=a["at"].to_pydatetime() if hasattr(a["at"], "to_pydatetime") else a["at"], score=a["score"], detectors=a["detectors"],
                       features=json.loads(json.dumps(a["features"])), deviations=a["deviations"], explanation=a["explanation"]))
    activity.record(db, org.id, "anomaly_run", f"Behaviour model flagged {len(out['anomalies'])} unusual account-days", "signal")
    return mv, len(out["anomalies"])
