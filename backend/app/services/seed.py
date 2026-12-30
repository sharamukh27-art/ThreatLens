"""Seeds the demo workspace by running the real pipeline over the synthetic dataset. No results are written by hand."""
import secrets
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import SessionLocal, utcnow
from app.engines.intelligence.normalize import parse
from app.engines.provenance.engine import audit, new_evidence
from app.integrations.synthetic import world
from app.models import Asset, Incident, IncidentIndicator, IncidentNote, Investigation, Organization, ThreatEvent, User
from app.security.auth import hash_password
from app.services import anomalies
from app.services.investigation import run_investigation, start, upsert_indicator

DEMO_EMAIL = "demo@threatlens.example"


def demo_user(db: Session) -> User | None:
    return db.scalar(select(User).where(User.email == DEMO_EMAIL))


def seed_demo() -> str:
    w = world()
    with SessionLocal() as db:
        if demo_user(db):
            return "Demo workspace already exists."
        now = utcnow()
        org = Organization(name="Demo workspace", is_demo=True, demo_anchor=now)
        db.add(org)
        db.flush()
        # The password is random and never shown: the demo is opened through POST /auth/demo.
        user = User(org_id=org.id, email=DEMO_EMAIL, name="Demo Analyst", role="admin", password_hash=hash_password(secrets.token_urlsafe(32)))
        db.add(user)
        assets = [Asset(org_id=org.id, **a) for a in w["assets"]]
        db.add_all(assets)
        db.flush()

        def ind(value):
            p = parse(value)
            return upsert_indicator(db, org, p.type, p.value)

        cases = {}
        for c in w["incidents"]:
            opened = now + timedelta(days=c["opened"])
            closed = now + timedelta(days=c["closed"]) if c["closed"] else None
            inc = Incident(org_id=org.id, number=c["ref"], title=c["title"], description=c["description"], severity=c["severity"], status=c["status"], assignee_id=user.id,
                           created_at=opened, updated_at=closed or opened, closed_at=closed)
            db.add(inc)
            db.flush()
            cases[c["ref"]] = inc
            db.add_all(IncidentIndicator(incident_id=inc.id, indicator_id=ind(v).id) for v in c["indicators"])
        db.add(IncidentNote(incident_id=cases[2].id, author_id=user.id, body="Payroll server and build runner both reached the same destination. Confirm whether the archive was opened on CI-11."))
        for e in w["events"]:
            at, i = now + timedelta(days=e["day"]), ind(e["indicator"]) if e["indicator"] else None
            inc, asset = cases.get(e["incident"]), assets[e["asset"]]
            ev = new_evidence(org.id, type="telemetry", source_name="Organisation telemetry", observed_at=at, summary=f"{e['title']} on {asset.name}", reference=e["type"],
                              payload={"type": e["type"], "asset": asset.name, "indicator": e["indicator"], **e["attributes"]}, reliability=0.95, confidence=0.95 if e["status"] == "observed" else 0.45,
                              indicator_id=i.id if i else None, incident_id=inc.id if inc else None, synthetic=True)
            db.add(ev)
            db.flush()
            db.add(ThreatEvent(org_id=org.id, occurred_at=at, type=e["type"], title=e["title"], severity=e["severity"], status=e["status"], indicator_id=i.id if i else None, asset_id=asset.id,
                               incident_id=inc.id if inc else None, evidence_id=ev.id, attributes=e["attributes"]))
        audit(db, org.id, None, "workspace.seeded", org.name, {"dataset": w["version"]})
        db.commit()
        for v in w["analysed"]:
            inv, _ = start(db, org, user.id, v)
            run_investigation(inv.id, seeding=True)
        db.expire_all()
        anomalies.analyse(db, org, anomalies.synthetic_frame(org), "synthetic-telemetry")
        db.commit()
        n = db.query(Investigation).filter_by(org_id=org.id, status="completed").count()
        return f"Demo workspace ready: {n} investigations completed by the pipeline."


if __name__ == "__main__":
    print(seed_demo())
