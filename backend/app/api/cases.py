import uuid
from collections import Counter

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import Page, analyst, get_db, org_of, owned, paginate, reply, viewer
from app.api.intel import ind_view
from app.core.db import as_utc, utcnow
from app.core.errors import AppError
from app.engines.anomaly.engine import NotEnoughData
from app.engines.provenance.engine import audit, new_evidence, verify, verify_chain
from app.engines.simulation import engine as sim_engine
from app.models import (Anomaly, Asset, AuditLog, EvidenceRecord, Incident, IncidentIndicator, IncidentNote, Indicator, IndicatorRelationship, MLModelVersion, Simulation, ThreatEvent, User)
from app.repositories.context import IntelContext
from app.schemas import AnomalyIn, EventIn, EvidenceIn, IncidentIn, IncidentPatch, NoteIn, SimulationIn
from app.services import activity, anomalies

router = APIRouter()
inc = APIRouter(prefix="/incidents", tags=["Incident management"])


def _users(db, org_id):
    return {u.id: u.name for u in db.scalars(select(User).where(User.org_id == org_id))}


def inc_view(i: Incident, names: dict, count: int | None = None) -> dict:
    return {"id": str(i.id), "number": i.number, "code": f"INC-{i.number:03d}", "title": i.title, "description": i.description, "severity": i.severity, "status": i.status, "assignee_id": i.assignee_id,
            "assignee": names.get(i.assignee_id), "created_at": i.created_at, "updated_at": i.updated_at, "closed_at": i.closed_at, "indicator_count": count}


def _own_indicators(db, user, ids) -> list[uuid.UUID]:
    ids = list(dict.fromkeys(ids))
    found = set(db.scalars(select(Indicator.id).where(Indicator.org_id == user.org_id, Indicator.id.in_(ids)))) if ids else set()
    if len(found) != len(ids):
        raise AppError(422, "unknown_indicator", "One or more indicators do not exist in this organisation.")
    return ids


def _assignee(db, user, id_):
    if id_:
        owned(db, User, id_, user, "Assignee")


@inc.post("", status_code=201)
def create(body: IncidentIn, user: User = Depends(analyst), db: Session = Depends(get_db)):
    ids = _own_indicators(db, user, body.indicator_ids)
    _assignee(db, user, body.assignee_id)
    audit(db, user.org_id, user.id, "incident.create", body.title, {"severity": body.severity})  # also serialises numbering
    n = (db.scalar(select(func.max(Incident.number)).where(Incident.org_id == user.org_id)) or 0) + 1
    i = Incident(org_id=user.org_id, number=n, title=body.title, description=body.description, severity=body.severity, assignee_id=body.assignee_id)
    db.add(i)
    db.flush()
    db.add_all(IncidentIndicator(incident_id=i.id, indicator_id=x) for x in ids)
    activity.record(db, user.org_id, "incident", f"INC-{n:03d} opened: {i.title}", "critical" if i.severity == "critical" else "warning", incident_id=i.id)
    db.commit()
    return reply(inc_view(i, _users(db, user.org_id), len(ids)), 201)


@inc.get("")
def listing(status: str | None = None, severity: str | None = None, page: Page = Depends(), user: User = Depends(viewer), db: Session = Depends(get_db)):
    count = select(func.count()).where(IncidentIndicator.incident_id == Incident.id).scalar_subquery()
    s = select(Incident, count).where(Incident.org_id == user.org_id).order_by(Incident.created_at.desc())
    if status:
        s = s.where(Incident.status == status)
    if severity:
        s = s.where(Incident.severity == severity)
    names = _users(db, user.org_id)
    return reply(paginate(db, s, page, lambda i, c: inc_view(i, names, c)))


@inc.get("/{incident_id}")
def get(incident_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    i, names = owned(db, Incident, incident_id, user, "Incident"), _users(db, user.org_id)
    inds = db.scalars(select(Indicator).join(IncidentIndicator, IncidentIndicator.indicator_id == Indicator.id).where(IncidentIndicator.incident_id == i.id)).all()
    notes = db.scalars(select(IncidentNote).where(IncidentNote.incident_id == i.id).order_by(IncidentNote.created_at.desc()))
    hist = db.scalars(select(AuditLog).where(AuditLog.org_id == user.org_id, AuditLog.target == f"INC-{i.number:03d}").order_by(AuditLog.seq.desc()).limit(50))
    ev = db.scalars(select(EvidenceRecord).where(EvidenceRecord.incident_id == i.id).order_by(EvidenceRecord.observed_at))
    return reply({**inc_view(i, names, len(inds)), "indicators": [ind_view(x) for x in inds], "notes": [{"id": n.id, "author": names.get(n.author_id), "body": n.body, "at": n.created_at} for n in notes],
                  "history": [{"at": h.created_at, "action": h.action, "actor": names.get(h.actor_id), "detail": h.detail} for h in hist], "evidence": [ev_view(e) for e in ev]})


@inc.patch("/{incident_id}")
def patch(incident_id: uuid.UUID, body: IncidentPatch, user: User = Depends(analyst), db: Session = Depends(get_db)):
    i = owned(db, Incident, incident_id, user, "Incident")
    changes = body.model_dump(exclude_unset=True, exclude={"add_indicator_ids", "remove_indicator_ids"})
    if any(changes.get(k, 0) is None for k in ("title", "description", "severity", "status")):
        raise AppError(422, "validation_error", "Only the assignee can be cleared.")
    _assignee(db, user, changes.get("assignee_id"))
    add, before = _own_indicators(db, user, body.add_indicator_ids), {}
    for k, v in changes.items():
        before[k] = getattr(i, k)
        setattr(i, k, v)
    if changes.get("status") == "closed" and before["status"] != "closed":
        i.closed_at = utcnow()
    elif changes.get("status") and changes["status"] != "closed":
        i.closed_at = None
    have = {x.indicator_id: x for x in db.scalars(select(IncidentIndicator).where(IncidentIndicator.incident_id == i.id))}
    db.add_all(IncidentIndicator(incident_id=i.id, indicator_id=x) for x in add if x not in have)
    for x in body.remove_indicator_ids:
        if x in have:
            db.delete(have[x])
    i.updated_at = utcnow()
    code = f"INC-{i.number:03d}"
    audit(db, user.org_id, user.id, "incident.update", code, {"before": before, "after": changes, "added": add, "removed": body.remove_indicator_ids})
    if "status" in changes and changes["status"] != before["status"]:
        activity.record(db, user.org_id, "incident", f"{code} moved to {i.status}", incident_id=i.id)
    db.commit()
    return get(incident_id, user, db)


@inc.post("/{incident_id}/notes", status_code=201)
def note(incident_id: uuid.UUID, body: NoteIn, user: User = Depends(analyst), db: Session = Depends(get_db)):
    i = owned(db, Incident, incident_id, user, "Incident")
    db.add(IncidentNote(incident_id=i.id, author_id=user.id, body=body.body))
    i.updated_at = utcnow()
    audit(db, user.org_id, user.id, "incident.note", f"INC-{i.number:03d}")
    db.commit()
    out = get(incident_id, user, db)
    out.status_code = 201
    return out


@inc.post("/{incident_id}/events", status_code=201)
def add_event(incident_id: uuid.UUID, body: EventIn, user: User = Depends(analyst), db: Session = Depends(get_db)):
    from app.engines.reconstruction.engine import EVENT_TYPES
    i = owned(db, Incident, incident_id, user, "Incident")
    if body.type not in EVENT_TYPES:
        raise AppError(422, "unknown_event_type", f"Use one of: {', '.join(EVENT_TYPES)}.")
    if as_utc(body.occurred_at) > utcnow():
        raise AppError(422, "future_event", "An event cannot be dated in the future.")
    if body.indicator_id:
        owned(db, Indicator, body.indicator_id, user, "Indicator")
    if body.asset_id:
        owned(db, Asset, body.asset_id, user, "Asset")
    ev = new_evidence(user.org_id, type="telemetry", source_name=f"Recorded by {user.name}", observed_at=as_utc(body.occurred_at), summary=body.title, reference=body.type, payload=body.model_dump(mode="json"),
                      reliability=0.8, confidence=0.8 if body.status == "observed" else 0.4, indicator_id=body.indicator_id, incident_id=i.id)
    db.add(ev)
    db.flush()
    e = ThreatEvent(org_id=user.org_id, incident_id=i.id, evidence_id=ev.id, **body.model_dump())
    db.add(e)
    audit(db, user.org_id, user.id, "incident.event", f"INC-{i.number:03d}", {"title": body.title, "evidence": ev.code})
    activity.record(db, user.org_id, "evidence", f"Evidence {ev.code} added to INC-{i.number:03d}", "signal", body.indicator_id, i.id)
    db.commit()
    return reply({"id": e.id, "evidence": ev.code}, 201)


@inc.get("/{incident_id}/evidence")
def inc_evidence(incident_id: uuid.UUID, page: Page = Depends(), user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Incident, incident_id, user, "Incident")
    return reply(paginate(db, select(EvidenceRecord).where(EvidenceRecord.incident_id == incident_id).order_by(EvidenceRecord.observed_at.desc()), page, ev_view))


# --- Evidence ---------------------------------------------------------------------------------------------------
evd = APIRouter(prefix="/evidence", tags=["Evidence provenance"])


def ev_view(e: EvidenceRecord) -> dict:
    return {"id": str(e.id), "code": e.code, "type": e.type, "source": e.source_name, "observed_at": e.observed_at, "collected_at": e.collected_at, "summary": e.summary, "reference": e.reference, "sha256": e.sha256,
            "reliability": e.reliability, "confidence": e.confidence, "indicator_id": e.indicator_id, "incident_id": e.incident_id, "synthetic": e.synthetic}


def _ev_detail(db, user, e):
    ctx = IntelContext(db, user.org_id)
    sid = str(e.id)
    rels = [r for r in ctx.relationships if sid in r.evidence_ids]
    corroborating = [{"code": ctx.evidence_codes[o.evidence_id], "source": ctx.sources[o.source_id].name, "summary": o.summary} for o in ctx.observations.get(e.indicator_id, [])
                     if o.evidence_id != e.id and ctx.sources[o.source_id].name != e.source_name and o.classification == (e.payload.get("payload") or {}).get("classification") != "unknown"] if e.indicator_id else []
    ind, case = ctx.indicators.get(e.indicator_id), ctx.incidents.get(e.incident_id)
    return {**ev_view(e), "payload": e.payload, "integrity": verify(e), "indicator": ind_view(ind) if ind else None, "incident": {"id": str(case.id), "code": f"INC-{case.number:03d}", "title": case.title} if case else None,
            "supports": [{"id": str(r.id), "text": r.explanation, "status": r.status, "confidence": r.confidence} for r in rels], "corroborating": corroborating[:8]}


@evd.post("", status_code=201)
def ev_create(body: EvidenceIn, user: User = Depends(analyst), db: Session = Depends(get_db)):
    if body.indicator_id:
        owned(db, Indicator, body.indicator_id, user, "Indicator")
    if body.incident_id:
        owned(db, Incident, body.incident_id, user, "Incident")
    d = body.model_dump()
    d["observed_at"] = as_utc(d["observed_at"])
    if d["observed_at"] > utcnow():
        raise AppError(422, "future_evidence", "Evidence cannot be dated in the future.")
    e = new_evidence(user.org_id, **d)
    db.add(e)
    db.flush()
    audit(db, user.org_id, user.id, "evidence.create", e.code, {"sha256": e.sha256})
    activity.record(db, user.org_id, "evidence", f"Evidence {e.code} recorded", "signal", e.indicator_id, e.incident_id)
    db.commit()
    return reply(_ev_detail(db, user, e), 201)


@evd.get("")
def ev_list(q: str = Query("", max_length=200), type: str | None = None, source: str | None = None, indicator_id: uuid.UUID | None = None, incident_id: uuid.UUID | None = None, page: Page = Depends(),
            user: User = Depends(viewer), db: Session = Depends(get_db)):
    s = select(EvidenceRecord).where(EvidenceRecord.org_id == user.org_id)
    if q:
        s = s.where(EvidenceRecord.summary.icontains(q, autoescape=True) | EvidenceRecord.code.icontains(q, autoescape=True) | EvidenceRecord.sha256.startswith(q.lower(), autoescape=True))
    for col, v in ((EvidenceRecord.type, type), (EvidenceRecord.source_name, source), (EvidenceRecord.indicator_id, indicator_id), (EvidenceRecord.incident_id, incident_id)):
        if v:
            s = s.where(col == v)
    out = paginate(db, s.order_by(EvidenceRecord.observed_at.desc(), EvidenceRecord.id), page, ev_view)
    mine = EvidenceRecord.org_id == user.org_id
    out["facets"] = {"types": sorted(db.scalars(select(EvidenceRecord.type).where(mine).distinct())), "sources": sorted(db.scalars(select(EvidenceRecord.source_name).where(mine).distinct()))}
    return reply(out)


@evd.get("/audit")
def audit_list(page: Page = Depends(), user: User = Depends(viewer), db: Session = Depends(get_db)):
    names = _users(db, user.org_id)
    out = paginate(db, select(AuditLog).where(AuditLog.org_id == user.org_id).order_by(AuditLog.seq.desc()), page,
                   lambda a: {"seq": a.seq, "at": a.created_at, "actor": names.get(a.actor_id, "System"), "action": a.action, "target": a.target, "hash": a.hash})
    return reply({**out, "chain": verify_chain(db, user.org_id)})


@evd.get("/{evidence_id}")
def ev_get(evidence_id: str, user: User = Depends(viewer), db: Session = Depends(get_db)):
    """Accepts the record id or its EV- code."""
    if evidence_id.upper().startswith("EV-"):
        e = db.scalar(select(EvidenceRecord).where(EvidenceRecord.org_id == user.org_id, EvidenceRecord.code == evidence_id.upper()))
        if e is None:
            raise AppError(404, "not_found", "Evidence was not found in this organisation.")
    else:
        try:
            e = owned(db, EvidenceRecord, uuid.UUID(evidence_id), user, "Evidence")
        except ValueError:
            raise AppError(422, "validation_error", "That is not an evidence id.") from None
    return reply(_ev_detail(db, user, e))


# --- Simulation -------------------------------------------------------------------------------------------------
sim = APIRouter(prefix="/simulation", tags=["What-if simulation"])


def sim_view(s: Simulation) -> dict:
    return {"id": str(s.id), "name": s.name, "status": s.status, "focus_indicator_id": s.focus_indicator_id, "actions": s.actions, "result": s.result or None, "created_at": s.created_at}


@sim.post("/create", status_code=201)
def sim_create(body: SimulationIn, user: User = Depends(analyst), db: Session = Depends(get_db)):
    owned(db, Indicator, body.focus_indicator_id, user, "Indicator")
    models = {"block_indicator": Indicator, "set_condition": Indicator, "isolate_asset": Asset, "remove_relationship": IndicatorRelationship}
    for a in body.actions:
        owned(db, models[a.type], a.target_id, user, "A simulated target")
        if a.type == "set_condition" and not a.value:
            raise AppError(422, "validation_error", "Choose the verdict to assume.")
    s = Simulation(org_id=user.org_id, created_by=user.id, name=body.name, focus_indicator_id=body.focus_indicator_id, actions=[a.model_dump(mode="json") for a in body.actions])
    db.add(s)
    db.commit()
    return reply(sim_view(s), 201)


@sim.get("")
def sim_list(page: Page = Depends(), user: User = Depends(viewer), db: Session = Depends(get_db)):
    return reply(paginate(db, select(Simulation).where(Simulation.org_id == user.org_id).order_by(Simulation.created_at.desc()), page, lambda s: {**sim_view(s), "result": None}))


@sim.get("/{simulation_id}")
def sim_get(simulation_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    return reply(sim_view(owned(db, Simulation, simulation_id, user, "Simulation")))


@sim.post("/{simulation_id}/run")
def sim_run(simulation_id: uuid.UUID, user: User = Depends(analyst), db: Session = Depends(get_db)):
    from fastapi.encoders import jsonable_encoder
    from datetime import datetime
    s = owned(db, Simulation, simulation_id, user, "Simulation")
    acts = [{**a, "target_id": uuid.UUID(a["target_id"]), "at": as_utc(datetime.fromisoformat(a["at"].replace("Z", "+00:00"))) if a.get("at") else None} for a in s.actions]
    s.result, s.status = jsonable_encoder(sim_engine.run(IntelContext(db, user.org_id), s.focus_indicator_id, acts)), "completed"
    audit(db, user.org_id, user.id, "simulation.run", s.name, {"simulation_id": str(s.id)})
    activity.record(db, user.org_id, "simulation", f"Simulation “{s.name}” completed (sandboxed)", "info", s.focus_indicator_id)
    db.commit()
    return reply(sim_view(s))


# --- Anomalies --------------------------------------------------------------------------------------------------
ano = APIRouter(prefix="/anomalies", tags=["Anomaly detection"])


def ano_view(a: Anomaly) -> dict:
    return {"id": str(a.id), "subject": a.subject, "at": a.window_start, "score": a.score, "detectors": a.detectors, "features": a.features, "deviations": a.deviations, "explanation": a.explanation}


@ano.post("/analyze")
def ano_run(body: AnomalyIn, user: User = Depends(analyst), db: Session = Depends(get_db)):
    """Scores submitted telemetry, or the synthetic dataset when no records are sent from a demo workspace."""
    import pandas as pd
    org = org_of(db, user)
    if body.records:
        df, name = pd.DataFrame([r.model_dump() for r in body.records]), "submitted-telemetry"
        df["at"] = pd.to_datetime(df["at"], utc=True)
    elif org.is_demo:
        df, name = anomalies.synthetic_frame(org), "synthetic-telemetry"
    else:
        raise AppError(422, "no_records", "Send telemetry records to analyse.")
    try:
        mv, n = anomalies.analyse(db, org, df, name)
    except NotEnoughData as e:
        raise AppError(422, "not_enough_data", str(e)) from None
    audit(db, user.org_id, user.id, "anomaly.run", name, {"version": mv.version, "flagged": n})
    db.commit()
    return reply({"model_version": mv.version, "dataset": name, "flagged": n, "metrics": mv.metrics})


@ano.get("")
def ano_list(page: Page = Depends(), user: User = Depends(viewer), db: Session = Depends(get_db)):
    return reply(paginate(db, select(Anomaly).where(Anomaly.org_id == user.org_id).order_by(Anomaly.score.desc()), page, ano_view))


@ano.get("/model")
def ano_model(user: User = Depends(viewer), db: Session = Depends(get_db)):
    mv = db.scalar(select(MLModelVersion).join(Anomaly, Anomaly.model_version_id == MLModelVersion.id).where(Anomaly.org_id == user.org_id).order_by(MLModelVersion.created_at.desc()).limit(1))
    return reply({"name": mv.name, "version": mv.version, "dataset": mv.dataset, "parameters": mv.parameters, "metrics": mv.metrics, "trained_at": mv.created_at} if mv else None)


@ano.get("/{anomaly_id}")
def ano_get(anomaly_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    return reply(ano_view(owned(db, Anomaly, anomaly_id, user, "Anomaly")))


assets = APIRouter(prefix="/assets", tags=["Assets"])


@assets.get("")
def asset_list(user: User = Depends(viewer), db: Session = Depends(get_db)):
    seen = Counter(db.scalars(select(ThreatEvent.asset_id).where(ThreatEvent.org_id == user.org_id)))
    return reply([{"id": a.id, "name": a.name, "kind": a.kind, "criticality": a.criticality, "events": seen[a.id]} for a in db.scalars(select(Asset).where(Asset.org_id == user.org_id).order_by(Asset.name))])


for r in (inc, evd, sim, ano, assets):
    router.include_router(r)
