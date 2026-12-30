import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import Page, analyst, get_db, org_of, owned, paginate, reply, viewer
from app.core.db import as_utc, utcnow
from app.core.errors import AppError, not_found
from app.engines.disagreement.engine import analyse as disagree
from app.engines.dna.engine import compare, profile
from app.engines.graph import engine as graph
from app.engines.prediction.engine import predict, risk_history
from app.engines.provenance.engine import audit
from app.engines.reconstruction.engine import EVENT_TYPES, reconstruct
from app.engines.risk.engine import VERSION, WEIGHTS, assess
from app.models import (AnalystFeedback, Indicator, Investigation, InvestigationReport, RiskAssessment, User)
from app.repositories.context import IntelContext
from app.schemas import Ask, BulkSubmit, Feedback, RiskIn, Submit
from app.services import activity, copilot, reports
from app.services.investigation import start
from app.workers import dispatch

router = APIRouter()


def ind_view(i: Indicator) -> dict:
    return {"id": str(i.id), "type": i.type, "value": i.value, "state": i.state, "classification": i.classification, "risk_score": i.risk_score, "confidence": i.confidence,
            "critical_confirmed": i.critical_confirmed, "first_seen": i.first_seen, "last_seen": i.last_seen, "synthetic": i.synthetic}


def inv_view(inv: Investigation, ind: Indicator, full: bool = True) -> dict:
    d = {"id": str(inv.id), "status": inv.status, "indicator": ind_view(ind), "created_at": inv.created_at, "completed_at": inv.completed_at, "error": inv.error}
    if full:
        d |= {"stages": inv.stages, "result": inv.result if inv.status == "completed" else None}
    return d


def _begin(db, user, raw):
    inv, fresh = start(db, org_of(db, user), user.id, raw)
    if fresh:
        dispatch.investigation(inv.id)
    return inv


# --- Threat intelligence ----------------------------------------------------------------------------------------
intel = APIRouter(prefix="/intelligence", tags=["Threat intelligence"])


@intel.post("/analyze", status_code=202)
def analyze(body: Submit, user: User = Depends(analyst), db: Session = Depends(get_db)):
    """Validates the indicator and queues a full investigation. Poll `GET /investigations/{id}`."""
    inv = _begin(db, user, body.indicator)
    return reply(inv_view(inv, db.get(Indicator, inv.indicator_id)), 202)


@intel.post("/analyze/bulk", status_code=202)
def analyze_bulk(body: BulkSubmit, user: User = Depends(analyst), db: Session = Depends(get_db)):
    out = []
    for raw in body.indicators:
        try:
            inv = _begin(db, user, raw)
            out.append({"input": raw, "accepted": True, "investigation_id": str(inv.id)})
        except AppError as e:
            db.rollback()
            out.append({"input": raw, "accepted": False, "message": e.message})
    return reply(out, 202)


@intel.get("/search")
def search(q: str = Query("", max_length=200), type: str | None = None, classification: str | None = None, state: str | None = None, min_risk: float | None = Query(None, ge=0, le=100),
           sort: str = Query("-last_seen", pattern="^-?(last_seen|first_seen|risk_score|value)$"), page: Page = Depends(), user: User = Depends(viewer), db: Session = Depends(get_db)):
    s = select(Indicator).where(Indicator.org_id == user.org_id)
    if q:
        s = s.where(Indicator.value.icontains(q.strip().replace("[.]", ".").lower(), autoescape=True))
    for col, v in ((Indicator.type, type), (Indicator.classification, classification), (Indicator.state, state)):
        if v:
            s = s.where(col == v)
    if min_risk is not None:
        s = s.where(Indicator.risk_score >= min_risk)
    col = getattr(Indicator, sort.lstrip("-"))
    s = s.order_by((col.desc() if sort[0] == "-" else col.asc()).nulls_last(), Indicator.id)
    return reply(paginate(db, s, page, ind_view))


@intel.get("/dna/compare")
def dna_compare(a: uuid.UUID, b: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Indicator, a, user, "Indicator"), owned(db, Indicator, b, user, "Indicator")
    if a == b:
        raise AppError(422, "same_indicator", "Choose two different indicators to compare.")
    ctx = IntelContext(db, user.org_id)
    pa, pb = profile(ctx, a), profile(ctx, b)
    return reply({"a": pa, "b": pb, **compare(pa, pb)})


@intel.get("/history/{indicator_id}")
def history(indicator_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    """Verdicts, risk evolution and relationship changes over time."""
    i = owned(db, Indicator, indicator_id, user, "Indicator")
    ctx = IntelContext(db, user.org_id)
    if not ctx.known(i.id):
        return reply({"indicator": ind_view(i), "available": False, "message": "No dated observations exist for this indicator yet.", "changes": [], "risk": []})
    changes = [{"at": o.observed_at, "kind": "observation", "text": o.summary, "classification": o.classification, "source": ctx.sources[o.source_id].name, "evidence": ctx.codes([o.evidence_id])} for o in ctx.observations.get(i.id, [])]
    for r in ctx.adjacent.get(i.id, []):
        n = ctx.indicators[ctx.other(r, i.id)]
        changes.append({"at": r.first_seen, "kind": "relationship", "text": f"{r.type.replace('_', ' ').capitalize()}: {n.value}", "classification": r.status, "source": r.origin, "evidence": ctx.codes(r.evidence_ids)[:3]})
    changes.sort(key=lambda c: c["at"])
    first = changes[0]["at"]
    return reply({"indicator": ind_view(i), "available": True, "first": first, "last": ctx.as_of, "changes": changes, "risk": risk_history(db, user.org_id, i.id, first, ctx.as_of, 14)})


@intel.get("/{indicator_id}")
def detail(indicator_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    i = owned(db, Indicator, indicator_id, user, "Indicator")
    ctx = IntelContext(db, user.org_id)
    last = db.scalar(select(Investigation.id).where(Investigation.indicator_id == i.id, Investigation.status == "completed").order_by(Investigation.created_at.desc()).limit(1))
    fb = db.scalars(select(AnalystFeedback).where(AnalystFeedback.indicator_id == i.id).order_by(AnalystFeedback.created_at.desc()).limit(20))
    return reply({**ind_view(i), "attributes": ctx.attributes(i.id), "disagreement": disagree(ctx, i.id), "latest_investigation_id": last,
                  "observations": [{"at": o.observed_at, "source": ctx.sources[o.source_id].name, "classification": o.classification, "score": o.score, "summary": o.summary, "evidence": ctx.codes([o.evidence_id])} for o in ctx.observations.get(i.id, [])],
                  "feedback": [{"verdict": f.verdict, "comment": f.comment, "at": f.created_at} for f in fb]})


@intel.get("/{indicator_id}/dna")
def dna(indicator_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Indicator, indicator_id, user, "Indicator")
    ctx = IntelContext(db, user.org_id)
    me = profile(ctx, indicator_id)
    peers = []
    for n, x in ctx.indicators.items():
        if n != indicator_id and x.type == me["indicator"]["type"] and ctx.known(n):
            c = compare(me, profile(ctx, n))
            if c["similarity"] > 0:
                peers.append({"id": str(n), "value": x.value, "classification": graph.latest_class(ctx, n), "similarity": c["similarity"], "explanation": c["explanation"]})
    return reply({**me, "closest": sorted(peers, key=lambda p: -p["similarity"])[:6]})


@intel.get("/{indicator_id}/disagreement")
def disagreement(indicator_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Indicator, indicator_id, user, "Indicator")
    return reply(disagree(IntelContext(db, user.org_id), indicator_id))


@intel.get("/{indicator_id}/snapshot")
def snapshot(indicator_id: uuid.UUID, at: datetime, user: User = Depends(viewer), db: Session = Depends(get_db)):
    """The indicator, its risk and its graph exactly as the evidence stood at `at`."""
    i = owned(db, Indicator, indicator_id, user, "Indicator")
    t = min(as_utc(at), utcnow())
    ctx = IntelContext(db, user.org_id, t)
    if not ctx.known(i.id):
        raise AppError(404, "no_snapshot", f"No historical data exists for this indicator on or before {t:%d %b %Y}.")
    return reply({"as_of": t, "indicator": ind_view(i), "risk": assess(ctx, i.id), "disagreement": disagree(ctx, i.id), "graph": graph.subgraph(ctx, i.id, 2),
                  "observation_count": len(ctx.observations.get(i.id, [])), "attributes": ctx.attributes(i.id)})


@intel.get("/{indicator_id}/prediction")
def prediction(indicator_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Indicator, indicator_id, user, "Indicator")
    ctx = IntelContext(db, user.org_id)
    if not ctx.known(indicator_id):
        raise AppError(409, "insufficient_evidence", "There is no dated evidence to forecast from. Investigate the indicator first.")
    return reply(predict(db, ctx, indicator_id))


@intel.post("/{indicator_id}/feedback", status_code=201)
def feedback(indicator_id: uuid.UUID, body: Feedback, user: User = Depends(analyst), db: Session = Depends(get_db)):
    i = owned(db, Indicator, indicator_id, user, "Indicator")
    db.add(AnalystFeedback(org_id=user.org_id, indicator_id=i.id, user_id=user.id, verdict=body.verdict, comment=body.comment))
    activity.record(db, user.org_id, "feedback", f"{user.name} marked {i.value}: {body.verdict.replace('_', ' ')}", "info", i.id)
    audit(db, user.org_id, user.id, "feedback.create", i.value, body.model_dump())
    db.commit()
    return {"saved": True}


# --- Graph ------------------------------------------------------------------------------------------------------
g = APIRouter(prefix="/graph", tags=["Graph intelligence"])


@g.get("")
def whole(limit: int = Query(250, ge=10, le=1000), cases: bool = True, user: User = Depends(viewer), db: Session = Depends(get_db)):
    return reply(graph.subgraph(IntelContext(db, user.org_id), None, limit=limit, include_cases=cases))


@g.get("/clusters")
def cluster_list(user: User = Depends(viewer), db: Session = Depends(get_db)):
    return reply(graph.cluster_summaries(IntelContext(db, user.org_id)))


@g.get("/indicator/{indicator_id}")
def indicator_graph(indicator_id: uuid.UUID, hops: int = Query(2, ge=1, le=5), as_of: datetime | None = None, cases: bool = False, user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Indicator, indicator_id, user, "Indicator")
    return reply(graph.subgraph(IntelContext(db, user.org_id, as_utc(as_of) if as_of else None), indicator_id, hops, include_cases=cases))


@g.get("/neighborhood/{indicator_id}")
def neighbourhood(indicator_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Indicator, indicator_id, user, "Indicator")
    return reply(graph.subgraph(IntelContext(db, user.org_id), indicator_id, 1))


@g.get("/relationships/{indicator_id}")
def relationships(indicator_id: uuid.UUID, status: str | None = None, user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Indicator, indicator_id, user, "Indicator")
    ctx = IntelContext(db, user.org_id)
    rs = [r for r in ctx.adjacent.get(indicator_id, []) if not status or r.status == status]
    return reply([{**graph.edge_view(ctx, r), "other": graph.node_view(ctx, ctx.other(r, indicator_id))} for r in sorted(rs, key=lambda r: -r.confidence)])


# --- Risk -------------------------------------------------------------------------------------------------------
risk = APIRouter(prefix="/risk", tags=["Risk intelligence"])


@risk.get("/model")
def model(user: User = Depends(viewer)):
    return {"version": VERSION, "weights": WEIGHTS}


@risk.post("/assess")
def risk_assess(body: RiskIn, user: User = Depends(analyst), db: Session = Depends(get_db)):
    i = owned(db, Indicator, body.indicator_id, user, "Indicator")
    r = assess(IntelContext(db, user.org_id), i.id)
    i.risk_score, i.confidence, i.classification, i.critical_confirmed = None if r["category"] == "undetermined" else r["score"], r["confidence"], r["classification"], r["critical_confirmed"]
    db.add(RiskAssessment(org_id=user.org_id, indicator_id=i.id, score=r["score"], category=r["category"], confidence=r["confidence"], model_version=r["model_version"], result={**r, "as_of": r["as_of"].isoformat()}))
    audit(db, user.org_id, user.id, "risk.assess", i.value, {"score": r["score"]})
    db.commit()
    return reply(r)


@risk.get("/{indicator_id}")
def risk_latest(indicator_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Indicator, indicator_id, user, "Indicator")
    row = db.scalar(select(RiskAssessment).where(RiskAssessment.indicator_id == indicator_id).order_by(RiskAssessment.created_at.desc()).limit(1))
    if row is None:
        raise not_found("A risk assessment for this indicator")
    return reply({**row.result, "stored_at": row.created_at})


@risk.get("/history/{indicator_id}")
def risk_hist(indicator_id: uuid.UUID, page: Page = Depends(), user: User = Depends(viewer), db: Session = Depends(get_db)):
    owned(db, Indicator, indicator_id, user, "Indicator")
    s = select(RiskAssessment).where(RiskAssessment.indicator_id == indicator_id).order_by(RiskAssessment.created_at.desc())
    return reply(paginate(db, s, page, lambda r: {"at": r.created_at, "score": r.score, "category": r.category, "confidence": r.confidence, "model_version": r.model_version}))


# --- Investigations ---------------------------------------------------------------------------------------------
invr = APIRouter(prefix="/investigations", tags=["Investigations"])


@invr.post("/start", status_code=202)
def inv_start(body: Submit, user: User = Depends(analyst), db: Session = Depends(get_db)):
    return analyze(body, user, db)


@invr.get("")
def inv_list(status: str | None = None, page: Page = Depends(), user: User = Depends(viewer), db: Session = Depends(get_db)):
    s = select(Investigation, Indicator).join(Indicator, Indicator.id == Investigation.indicator_id).where(Investigation.org_id == user.org_id).order_by(Investigation.created_at.desc())
    if status:
        s = s.where(Investigation.status == status)
    return reply(paginate(db, s, page, lambda a, b: inv_view(a, b, False)))


@invr.get("/{investigation_id}")
def inv_get(investigation_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    inv = owned(db, Investigation, investigation_id, user, "Investigation")
    return reply(inv_view(inv, db.get(Indicator, inv.indicator_id)))


def _done(db, id_, user) -> Investigation:
    inv = owned(db, Investigation, id_, user, "Investigation")
    if inv.status != "completed":
        raise AppError(409, "not_ready", "This investigation has not finished yet.")
    return inv


@invr.post("/{investigation_id}/ask")
def inv_ask(investigation_id: uuid.UUID, body: Ask, user: User = Depends(analyst), db: Session = Depends(get_db)):
    inv = _done(db, investigation_id, user)
    out = copilot.answer(IntelContext(db, user.org_id), inv.indicator_id, body.question)
    audit(db, user.org_id, user.id, "copilot.ask", str(inv.id), {"question": body.question, "mode": out["mode"]})
    db.commit()
    return reply(out)


@invr.post("/{investigation_id}/report", status_code=201)
def inv_report(investigation_id: uuid.UUID, user: User = Depends(analyst), db: Session = Depends(get_db)):
    rep = reports.build(db, _done(db, investigation_id, user))
    audit(db, user.org_id, user.id, "report.create", str(rep.id), {"sha256": rep.sha256})
    activity.record(db, user.org_id, "report", rep.content["title"])
    db.commit()
    return reply({"id": rep.id, "sha256": rep.sha256, "content": rep.content}, 201)


@invr.get("/reports/{report_id}.pdf")
def report_pdf(report_id: uuid.UUID, user: User = Depends(viewer), db: Session = Depends(get_db)):
    rep = owned(db, InvestigationReport, report_id, user, "Report")
    return Response(reports.pdf(rep), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="threatlens-report-{str(rep.id)[:8]}.pdf"'})


# --- Reconstruction ---------------------------------------------------------------------------------------------
rec = APIRouter(prefix="/reconstruction", tags=["Attack reconstruction"])


@rec.get("/event-types")
def event_types(user: User = Depends(viewer)):
    return EVENT_TYPES


@rec.get("")
def reconstruction(incident_id: uuid.UUID | None = None, indicator_id: uuid.UUID | None = None, user: User = Depends(viewer), db: Session = Depends(get_db)):
    if bool(incident_id) == bool(indicator_id):
        raise AppError(422, "choose_one", "Pass either incident_id or indicator_id.")
    ctx = IntelContext(db, user.org_id)
    if incident_id:
        if incident_id not in ctx.incidents:
            raise not_found("Incident")
        return reply(reconstruct(ctx, ctx.incident_indicators.get(incident_id, set()), incident_id))
    if indicator_id not in ctx.indicators:
        raise not_found("Indicator")
    return reply(reconstruct(ctx, {indicator_id} | {ctx.other(r, indicator_id) for r in ctx.adjacent.get(indicator_id, [])}))


for r in (intel, g, risk, invr, rec):
    router.include_router(r)
