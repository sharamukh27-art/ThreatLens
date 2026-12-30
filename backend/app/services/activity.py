from sqlalchemy.orm import Session

from app.models import ActivityEvent


def record(db: Session, org_id, kind: str, message: str, level: str = "info", indicator_id=None, incident_id=None) -> None:
    db.add(ActivityEvent(org_id=org_id, kind=kind, message=message[:400], level=level, indicator_id=indicator_id, incident_id=incident_id))
