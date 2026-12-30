import asyncio
import json
from collections import Counter, defaultdict
from datetime import timedelta

from fastapi import APIRouter, Depends, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.api.deps import get_db, org_of, reply, viewer
from app.core.config import get_settings
from app.core.db import SessionLocal, utcnow
from app.engines.risk.engine import category
from app.integrations.synthetic import world
from app.models import (ActivityEvent, Incident, Indicator, IndicatorRelationship, IntelligenceSource, Investigation, ThreatEvent, ThreatObservation, User)
from app.services.providers import providers_for
from app.services.seed import demo_user

router = APIRouter()
an = APIRouter(prefix="/analytics", tags=["Analytics"])


def _count(db, model, *where):
    return db.scalar(select(func.count()).select_from(model).where(*where))


def _sources(db: Session, user: User) -> list[dict]:
    mine = {p.key: p for p in providers_for(org_of(db, user))}
    rows = {s.key: s for s in db.scalars(select(IntelligenceSource))}
    out = []
    for k, p in mine.items():
        s = rows.get(k)
        status = s.last_status if s else "never_queried"
        out.append({"key": k, "name": p.name, "kind": p.kind, "reliability": p.reliability, "description": p.description, "status": status, "healthy": status in ("ok", "no_record"),
                    "last_checked_at": s.last_checked_at if s else None, "latency_ms": s.last_latency_ms if s else None, "successes": s.success_count if s else 0, "failures": s.failure_count if s else 0})
    return out


@an.get("/overview")
def overview(user: User = Depends(viewer), db: Session = Depends(get_db)):
    o, now = user.org_id, utcnow()
    org = org_of(db, user)
    src = _sources(db, user)
    cls = dict(db.execute(select(Indicator.classification, func.count()).where(Indicator.org_id == o).group_by(Indicator.classification)).all())
    looked_at = set(db.scalars(select(Indicator.value).join(Investigation, Investigation.indicator_id == Indicator.id).where(Indicator.org_id == o)))
    return reply({
        "workspace": {"name": org.name, "is_demo": org.is_demo, "notice": world()["notice"] if org.is_demo else None, "suggested": [s for s in world()["suggested"] if s not in looked_at] if org.is_demo else []},
        "indicators": {"total": sum(cls.values()), "analysed": _count(db, Indicator, Indicator.org_id == o, Indicator.state == "analysed"), "suspicious": cls.get("suspicious", 0) + cls.get("malicious", 0),
                       "critical": _count(db, Indicator, Indicator.org_id == o, Indicator.critical_confirmed.is_(True)), "by_classification": cls},
        "investigations": {"active": _count(db, Investigation, Investigation.org_id == o, Investigation.status.in_(("queued", "running"))), "total": _count(db, Investigation, Investigation.org_id == o)},
        "relationships": {"total": _count(db, IndicatorRelationship, IndicatorRelationship.org_id == o), "derived": _count(db, IndicatorRelationship, IndicatorRelationship.org_id == o, IndicatorRelationship.status != "observed"),
                          "new_30d": _count(db, IndicatorRelationship, IndicatorRelationship.org_id == o, IndicatorRelationship.first_seen >= now - timedelta(days=30))},
        "incidents": {"open": _count(db, Incident, Incident.org_id == o, Incident.status != "closed"), "high_risk": _count(db, Incident, Incident.org_id == o, Incident.status != "closed", Incident.severity.in_(("high", "critical")))},
        "sources": {"healthy": sum(s["healthy"] for s in src), "total": len(src), "items": src}, "generated_at": now})


@an.get("/threat-trends")
def trends(days: int = Query(120, ge=7, le=730), user: User = Depends(viewer), db: Session = Depends(get_db)):
    """Weekly counts of dated verdicts, telemetry events and new relationships."""
    now, o = utcnow(), user.org_id
    weeks = max(1, -(-days // 7))
    buckets = [{"start": now - timedelta(days=7 * (weeks - n)), "malicious": 0, "suspicious": 0, "benign": 0, "events": 0, "relationships": 0, "incidents": 0} for n in range(weeks)]
    since = buckets[0]["start"]

    def put(at, key):
        buckets[min(weeks - 1, int((at - since).total_seconds() // (7 * 86400)))][key] += 1

    for at, c in db.execute(select(ThreatObservation.observed_at, ThreatObservation.classification).where(ThreatObservation.org_id == o, ThreatObservation.observed_at >= since, ThreatObservation.classification != "unknown")):
        put(at, c)
    for col, org_col, key in ((ThreatEvent.occurred_at, ThreatEvent.org_id, "events"), (IndicatorRelationship.first_seen, IndicatorRelationship.org_id, "relationships"), (Incident.created_at, Incident.org_id, "incidents")):
        for at in db.scalars(select(col).where(org_col == o, col >= since)):
            put(at, key)
    return reply({"interval": "week", "buckets": buckets})


@an.get("/risk-distribution")
def risk_distribution(user: User = Depends(viewer), db: Session = Depends(get_db)):
    rows = db.execute(select(Indicator.type, Indicator.classification, Indicator.risk_score).where(Indicator.org_id == user.org_id)).all()
    scored = [r for r in rows if r[2] is not None]
    hist = [{"from": n * 10, "to": n * 10 + 10, "count": sum(1 for r in scored if min(9, int(r[2] // 10)) == n)} for n in range(10)]
    return reply({"histogram": hist, "categories": Counter(category(r[2]) for r in scored), "classification": Counter(r[1] for r in rows), "types": Counter(r[0] for r in rows), "unscored": len(rows) - len(scored)})


@an.get("/source-reliability")
def source_reliability(user: User = Depends(viewer), db: Session = Depends(get_db)):
    """Stated reliability next to how often each source agrees with the others on the same indicator."""
    latest: dict = defaultdict(dict)
    for i, s, c in db.execute(select(ThreatObservation.indicator_id, ThreatObservation.source_id, ThreatObservation.classification).where(ThreatObservation.org_id == user.org_id, ThreatObservation.classification != "unknown").order_by(ThreatObservation.observed_at)):
        latest[i][s] = "bad" if c in ("malicious", "suspicious") else "good"
    agree, total = Counter(), Counter()
    for v in latest.values():
        for s, c in v.items():
            for s2, c2 in v.items():
                if s != s2:
                    total[s] += 1
                    agree[s] += c == c2
    obs = dict(db.execute(select(ThreatObservation.source_id, func.count()).where(ThreatObservation.org_id == user.org_id).group_by(ThreatObservation.source_id)).all())
    ids = {s.key: s.id for s in db.scalars(select(IntelligenceSource))}
    return reply([{**s, "observations": obs.get(ids.get(s["key"]), 0), "compared": total[ids.get(s["key"])], "agreement": round(agree[ids[s["key"]]] / total[ids[s["key"]]], 3) if total[ids.get(s["key"])] else None} for s in _sources(db, user)])


@an.get("/graph-statistics")
def graph_stats(user: User = Depends(viewer), db: Session = Depends(get_db)):
    r = IndicatorRelationship
    return reply({"by_type": dict(db.execute(select(r.type, func.count()).where(r.org_id == user.org_id).group_by(r.type)).all()), "by_status": dict(db.execute(select(r.status, func.count()).where(r.org_id == user.org_id).group_by(r.status)).all()),
                  "mean_confidence": round(db.scalar(select(func.avg(r.confidence)).where(r.org_id == user.org_id)) or 0, 3)})


act = APIRouter(prefix="/activity", tags=["Activity"])


def _act(a: ActivityEvent) -> dict:
    return {"id": str(a.id), "at": a.created_at, "kind": a.kind, "message": a.message, "level": a.level, "indicator_id": a.indicator_id, "incident_id": a.incident_id}


@act.get("")
def feed(limit: int = Query(30, ge=1, le=200), user: User = Depends(viewer), db: Session = Depends(get_db)):
    return reply([_act(a) for a in db.scalars(select(ActivityEvent).where(ActivityEvent.org_id == user.org_id).order_by(ActivityEvent.created_at.desc()).limit(limit))])


@act.get("/stream")
async def stream(request: Request, user: User = Depends(viewer)):
    """Server-Sent Events: new activity rows for this organisation, as they are written."""
    org_id = user.org_id

    def fetch(after):
        with SessionLocal() as db:
            return [_act(a) for a in db.scalars(select(ActivityEvent).where(ActivityEvent.org_id == org_id, ActivityEvent.created_at > after).order_by(ActivityEvent.created_at).limit(50))]

    async def gen():
        after, idle = utcnow(), 0
        yield ": connected\n\n"
        while not await request.is_disconnected():
            rows = await asyncio.to_thread(fetch, after)
            for r in rows:
                after = r["at"]
                yield f"id: {r['id']}\nevent: activity\ndata: {json.dumps(jsonable_encoder(r))}\n\n"
            idle = 0 if rows else idle + 1
            if idle and idle % 15 == 0:
                yield ": keep-alive\n\n"
            await asyncio.sleep(1)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


sysr = APIRouter(prefix="/system", tags=["System"])


@sysr.get("/health")
def health(db: Session = Depends(get_db)):
    s = get_settings()
    try:
        db.execute(text("select 1"))
        ok = True
    except Exception:
        ok = False
    return {"status": "ok" if ok else "degraded", "database": ok, "task_mode": s.task_mode, "live_providers": s.live_providers, "copilot": "llm" if s.anthropic_api_key else "rules", "demo_available": bool(s.demo_mode and ok and demo_user(db))}


for r in (an, act, sysr):
    router.include_router(r)
