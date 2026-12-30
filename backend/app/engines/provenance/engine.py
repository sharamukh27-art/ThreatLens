"""Evidence integrity and the append-only audit chain."""
import hashlib
import json
import uuid
from datetime import datetime

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.db import utcnow
from app.models import AuditLog, EvidenceRecord, Organization


def canonical(payload) -> str:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str, ensure_ascii=False)


def digest(payload) -> str:
    return hashlib.sha256(canonical(payload).encode()).hexdigest()


def new_evidence(org_id, *, type: str, source_name: str, observed_at: datetime, summary: str, payload: dict, reliability: float,
                 confidence: float, source_id=None, indicator_id=None, incident_id=None, reference="", synthetic=False) -> EvidenceRecord:
    body = json.loads(canonical({"source": source_name, "observed_at": observed_at.isoformat(), "reference": reference, "payload": payload}))
    eid = uuid.uuid4()
    return EvidenceRecord(id=eid, org_id=org_id, code=f"EV-{eid.hex[:8].upper()}", type=type, source_id=source_id, source_name=source_name,
                          observed_at=observed_at, reference=reference, summary=summary, payload=body, sha256=digest(body), reliability=reliability,
                          confidence=confidence, indicator_id=indicator_id, incident_id=incident_id, synthetic=synthetic)


def verify(record: EvidenceRecord) -> dict:
    actual = digest(record.payload)
    return {"valid": actual == record.sha256, "stored": record.sha256, "recomputed": actual, "checked_at": utcnow()}


def _link(prev: str, seq: int, actor, action: str, target: str, detail: dict, at: datetime) -> str:
    return digest([prev, seq, str(actor) if actor else None, action, target, detail, at.isoformat()])


def audit(db: Session, org_id, actor_id, action: str, target: str = "", detail: dict | None = None) -> AuditLog:
    db.flush()
    # A no-op write on the organisation row serialises writers, so two requests cannot claim the same sequence number.
    db.execute(update(Organization).where(Organization.id == org_id).values(name=Organization.name))
    last = db.execute(select(AuditLog.seq, AuditLog.hash).where(AuditLog.org_id == org_id).order_by(AuditLog.seq.desc()).limit(1)).first()
    seq, prev = (last[0] + 1, last[1]) if last else (1, "0" * 64)
    at, detail = utcnow(), json.loads(canonical(detail or {}))
    row = AuditLog(org_id=org_id, seq=seq, actor_id=actor_id, action=action, target=target[:255], detail=detail,
                   prev_hash=prev, created_at=at, hash=_link(prev, seq, actor_id, action, target[:255], detail, at))
    db.add(row)
    db.flush()
    return row


def verify_chain(db: Session, org_id) -> dict:
    prev, expected = "0" * 64, 1
    for r in db.scalars(select(AuditLog).where(AuditLog.org_id == org_id).order_by(AuditLog.seq)):
        if r.seq != expected or r.prev_hash != prev or r.hash != _link(prev, r.seq, r.actor_id, r.action, r.target, r.detail, r.created_at):
            return {"valid": False, "broken_at": r.seq}
        prev, expected = r.hash, expected + 1
    return {"valid": True, "entries": db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.org_id == org_id))}
