"""The autonomous investigation pipeline. Stage status and timings are written as the work happens."""
import logging
import time
import uuid
from urllib.parse import urlsplit

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.db import SessionLocal, utcnow
from app.core.errors import AppError
from app.engines.disagreement.engine import analyse
from app.engines.graph import engine as graph
from app.engines.intelligence.collector import collect
from app.engines.intelligence.normalize import InvalidIndicator, lexical_profile, parse
from app.engines.provenance.engine import audit, digest, new_evidence
from app.engines.risk.engine import assess, host_of
from app.integrations.base import Finding, Link
from app.integrations.synthetic import world
from app.models import (EvidenceRecord, Indicator, IndicatorRelationship, Investigation, Organization, RiskAssessment, ThreatObservation)
from app.repositories.context import IntelContext
from app.services import activity
from app.services.providers import note_results, providers_for, sync_sources

log = logging.getLogger("threatlens.investigation")
STAGES = [("identify", "Identifying indicator"), ("collect", "Collecting intelligence"), ("infrastructure", "Analysing infrastructure"),
          ("relationships", "Discovering relationships"), ("risk", "Evaluating risk"), ("intelligence", "Generating intelligence")]
MAX_NEIGHBOURS = 14
STRUCTURAL = "ThreatLens parser"


def blank_stages():
    return [{"key": k, "label": lab, "status": "pending", "started_at": None, "duration_ms": None, "detail": "", "metrics": {}} for k, lab in STAGES]


def upsert_indicator(db: Session, org: Organization, type_: str, value: str) -> Indicator:
    row = db.scalar(select(Indicator).where(Indicator.org_id == org.id, Indicator.type == type_, Indicator.value == value))
    if row is None:
        row = Indicator(org_id=org.id, type=type_, value=value, synthetic=org.is_demo)
        db.add(row)
        db.flush()
    return row


def start(db: Session, org: Organization, user_id, raw: str) -> tuple[Investigation, bool]:
    """Creates the investigation, or returns the one already running for the same indicator."""
    try:
        p = parse(raw)
    except InvalidIndicator as e:
        raise AppError(422, "invalid_indicator", str(e)) from None
    ind = upsert_indicator(db, org, p.type, p.value)
    running = db.scalar(select(Investigation).where(Investigation.org_id == org.id, Investigation.indicator_id == ind.id, Investigation.status.in_(("queued", "running"))))
    if running:
        db.commit()
        return running, False
    inv = Investigation(org_id=org.id, indicator_id=ind.id, created_by=user_id, stages=blank_stages(), result={"notes": p.notes})
    db.add(inv)
    db.flush()
    activity.record(db, org.id, "investigation_started", f"Investigation opened on {ind.value}", indicator_id=ind.id)
    audit(db, org.id, user_id, "investigation.start", ind.value, {"investigation_id": str(inv.id)})
    db.commit()
    return inv, True


class Stage:
    def __init__(self, db: Session, inv: Investigation, key: str):
        self.db, self.inv, self.key = db, inv, key
        self.detail, self.metrics = "", {}

    def _write(self, **changes):
        stages = [dict(s) for s in self.inv.stages]
        next(s for s in stages if s["key"] == self.key).update(changes)
        self.inv.stages = stages
        self.db.commit()

    def __enter__(self):
        self.t = time.perf_counter()
        self._write(status="running", started_at=utcnow().isoformat())
        return self

    def __exit__(self, exc_type, exc, tb):
        ms = round((time.perf_counter() - self.t) * 1000)
        if exc_type:
            self.db.rollback()
            self._write(status="failed", duration_ms=ms, detail="This stage could not finish.")
        else:
            self._write(status="completed", duration_ms=ms, detail=self.detail, metrics=self.metrics)
        return False


class Pipeline:
    def __init__(self, db: Session, inv: Investigation, seeding: bool = False):
        self.db, self.inv = db, inv
        self.org = db.get(Organization, inv.org_id)
        self.ind = db.get(Indicator, inv.indicator_id)
        self.providers = providers_for(self.org, seeding)
        self.sources = sync_sources(db, self.providers)
        self.touched: dict[uuid.UUID, Indicator] = {self.ind.id: self.ind}
        self.new_relationships: list[IndicatorRelationship] = []
        self.new_evidence = 0

    # -- persistence ---------------------------------------------------------------------------------------------
    def _store_finding(self, ind: Indicator, source_key: str, f: Finding) -> None:
        src = self.sources[source_key]
        fp = digest([f.classification, f.score, f.summary, f.category, f.attributes, f.report_ref, None if src.kind == "live" else f.observed_at.isoformat()])
        if self.db.scalar(select(ThreatObservation.id).where(ThreatObservation.org_id == self.org.id, ThreatObservation.indicator_id == ind.id,
                                                             ThreatObservation.source_id == src.id, ThreatObservation.fingerprint == fp)):
            return
        ev = new_evidence(self.org.id, type=f.category or "reputation", source_name=src.name, source_id=src.id, observed_at=f.observed_at, summary=f.summary, reference=f.report_ref,
                          payload={"indicator": ind.value, "classification": f.classification, "score": f.score, "attributes": f.attributes, "tags": f.tags},
                          reliability=src.reliability, confidence=src.reliability, indicator_id=ind.id, synthetic=src.kind == "synthetic")
        self.db.add(ev)
        self.db.flush()
        self.db.add(ThreatObservation(org_id=self.org.id, indicator_id=ind.id, source_id=src.id, evidence_id=ev.id, observed_at=f.observed_at, classification=f.classification, score=f.score,
                                      category=f.category, summary=f.summary, attributes=f.attributes, tags=f.tags, report_ref=f.report_ref, fingerprint=fp))
        self.new_evidence += 1
        self._seen(ind, f.observed_at, f.observed_at)

    @staticmethod
    def _seen(ind: Indicator, first, last):
        ind.first_seen = min(ind.first_seen or first, first)
        ind.last_seen = max(ind.last_seen or last, last)

    def _store_link(self, source_name: str, reliability: float, ln: Link, source_id=None, synthetic=False) -> Indicator | None:
        a, b = upsert_indicator(self.db, self.org, ln.src_type, ln.src), upsert_indicator(self.db, self.org, ln.dst_type, ln.dst)
        row = self.db.scalar(select(IndicatorRelationship).where(IndicatorRelationship.org_id == self.org.id, IndicatorRelationship.source_indicator_id == a.id,
                                                                 IndicatorRelationship.target_indicator_id == b.id, IndicatorRelationship.type == ln.rel))
        for x in (a, b):
            self._seen(x, ln.first_seen, ln.last_seen)
        if row:
            row.first_seen, row.last_seen = min(row.first_seen, ln.first_seen), max(row.last_seen, ln.last_seen)
            return None
        text = f"{source_name} recorded {ln.src} {ln.rel.replace('_', ' ')} {ln.dst}."
        ev = new_evidence(self.org.id, type="relationship", source_name=source_name, source_id=source_id, observed_at=ln.first_seen, summary=text,
                          payload={"source": ln.src, "relationship": ln.rel, "target": ln.dst, "first_seen": ln.first_seen.isoformat()}, reliability=reliability, confidence=ln.confidence,
                          indicator_id=a.id, synthetic=synthetic)
        self.db.add(ev)
        self.db.flush()
        rel = IndicatorRelationship(org_id=self.org.id, source_indicator_id=a.id, target_indicator_id=b.id, type=ln.rel, status="observed", confidence=ln.confidence, explanation=text,
                                    origin=source_name, evidence_ids=[str(ev.id)], factors=[], first_seen=ln.first_seen, last_seen=ln.last_seen)
        self.db.add(rel)
        self.db.flush()
        self.new_relationships.append(rel)
        self.new_evidence += 1
        return None

    def _structural(self, ind: Indicator):
        """Facts that follow from the indicator's own text: a URL has a host, an address has a domain."""
        now = utcnow()
        if ind.type == "url":
            host = urlsplit(ind.value).hostname
            p = parse(host)
            self._store_link(STRUCTURAL, 1.0, Link("url", ind.value, "hosted_on", p.type, p.value, ind.first_seen or now, now, 1.0))
        elif ind.type == "email":
            self._store_link(STRUCTURAL, 1.0, Link("email", ind.value, "sent_from", "domain", ind.value.split("@")[1], ind.first_seen or now, now, 1.0))

    def _enrich(self, ind: Indicator):
        results = collect(self.providers, ind.type, ind.value)
        note_results(self.sources, results)
        for r in results:
            for f in r.findings:
                self._store_finding(ind, r.source, f)
            src = self.sources[r.source]
            for ln in r.links:
                self._store_link(src.name, src.reliability, ln, src.id, src.kind == "synthetic")
        self.touched[ind.id] = ind
        self.db.flush()
        return results

    def _neighbours(self, ids) -> list[Indicator]:
        out = {}
        for r in self.db.scalars(select(IndicatorRelationship).where(IndicatorRelationship.org_id == self.org.id, IndicatorRelationship.status == "observed",
                                                                     IndicatorRelationship.source_indicator_id.in_(ids) | IndicatorRelationship.target_indicator_id.in_(ids))):
            for n in (r.source_indicator_id, r.target_indicator_id):
                if n not in self.touched:
                    out[n] = self.db.get(Indicator, n)
        return sorted(out.values(), key=lambda i: (i.type, i.value))

    # -- stages --------------------------------------------------------------------------------------------------
    def run(self):
        db, inv, ind = self.db, self.inv, self.ind
        notes = inv.result.get("notes", [])
        result = {"notes": notes}
        with Stage(db, inv, "identify") as st:
            known = db.scalar(select(ThreatObservation.id).where(ThreatObservation.indicator_id == ind.id).limit(1)) is not None
            host = host_of(ind)
            result["identity"] = {"type": ind.type, "value": ind.value, "previously_known": known,
                                  "lexical": lexical_profile(host, world()["protected_brands"]) if host and "." in host and not host.replace(".", "").isdigit() else None}
            st.detail = f"Recognised as {ind.type}. " + ("Already in this workspace's memory." if known else "Not seen in this workspace before.")
        with Stage(db, inv, "collect") as st:
            before = self.new_evidence
            self._structural(ind)
            results = self._enrich(ind)
            result["providers"] = [{"source": r.source, "name": self.sources[r.source].name, "status": r.status, "findings": len(r.findings), "links": len(r.links), "latency_ms": r.latency_ms,
                                    "attempts": r.attempts, "message": r.message} for r in results]
            ok = sum(r.status == "ok" for r in results)
            bad = sum(r.status in ("error", "timeout") for r in results)
            st.metrics = {"sources_queried": len(results), "sources_with_records": ok, "sources_failed": bad, "evidence_added": self.new_evidence - before}
            st.detail = (f"{ok} of {len(results)} sources hold records." + (f" {bad} could not be reached." if bad else "")) if results else "No external sources are enabled for this workspace."
        with Stage(db, inv, "infrastructure") as st:
            ring = self._neighbours([ind.id])[:MAX_NEIGHBOURS]
            for n in ring:
                self._enrich(n)
            ring2 = self._neighbours(list(self.touched))[:MAX_NEIGHBOURS]
            for n in ring2:
                self._enrich(n)
            st.metrics = {"direct": len(ring), "second_ring": len(ring2)}
            st.detail = f"Pivoted through {len(ring)} directly linked records and {len(ring2)} beyond them." if ring else "No linked infrastructure is on record."
        with Stage(db, inv, "relationships") as st:
            ctx = IntelContext(db, self.org.id)
            existing = {(r.source_indicator_id, r.target_indicator_id): r for r in ctx.relationships if r.type == graph.DERIVED}
            derived = []
            for c in graph.discover(ctx, set(self.touched)):
                row = existing.get((c["a"], c["b"]))
                if row is None:
                    row = IndicatorRelationship(org_id=self.org.id, source_indicator_id=c["a"], target_indicator_id=c["b"], type=graph.DERIVED, origin="ThreatLens correlation engine")
                    db.add(row)
                    self.new_relationships.append(row)
                row.status, row.confidence, row.explanation, row.factors = c["status"], c["confidence"], c["explanation"], c["factors"]
                row.evidence_ids, row.first_seen, row.last_seen = c["evidence_ids"], c["first_seen"], c["last_seen"]
                derived.append(row)
            db.flush()
            ctx = IntelContext(db, self.org.id)
            mine = [r for r in ctx.adjacent[ind.id] if r.type == graph.DERIVED]
            result["invisible_connections"] = [{**graph.edge_view(ctx, r), "other": {"id": str(ctx.other(r, ind.id)), "value": ctx.indicators[ctx.other(r, ind.id)].value, "type": ctx.indicators[ctx.other(r, ind.id)].type,
                                                "classification": graph.latest_class(ctx, ctx.other(r, ind.id))}} for r in sorted(mine, key=lambda r: -r.confidence)]
            result["paths_to_malicious"] = graph.path_to_malicious(ctx, ind.id)
            st.metrics = {"relationships_added": len(self.new_relationships), "derived": len(mine), "paths_to_malicious": len(result["paths_to_malicious"])}
            st.detail = f"{len(self.new_relationships)} new relationships. {len(mine)} were not stated by any single source." if self.new_relationships or mine else "No relationships beyond what is already known."
            if self.new_relationships:
                activity.record(db, self.org.id, "relationship_discovered", f"{len(self.new_relationships)} relationships discovered around {ind.value}", "signal", ind.id)
        with Stage(db, inv, "risk") as st:
            old = ind.risk_score
            for n in list(self.touched.values()):
                r = assess(ctx, n.id)
                if n.id != ind.id and n.risk_score is not None and abs(n.risk_score - r["score"]) < 0.05:
                    continue
                n.risk_score, n.confidence, n.classification, n.critical_confirmed = None if r["category"] == "undetermined" else r["score"], r["confidence"], r["classification"], r["critical_confirmed"]
                stored = {**r, "as_of": r["as_of"].isoformat()}
                db.add(RiskAssessment(org_id=self.org.id, indicator_id=n.id, score=r["score"], category=r["category"], confidence=r["confidence"], model_version=r["model_version"], result=stored))
                if n.id == ind.id:
                    result["risk"] = stored
            result["disagreement"] = _jsonable(analyse(ctx, ind.id))
            rk = result["risk"]
            st.metrics = {"score": rk["score"], "confidence": rk["confidence"], "conflict": result["disagreement"]["conflict"]}
            st.detail = "Not enough evidence to score." if rk["category"] == "undetermined" else f"{rk['score']:g} of 100 ({rk['category']}), confidence {rk['confidence']:.0%}." + (" Sources disagree." if result["disagreement"]["status"] == "conflict" else "")
            if rk["score"] >= 60:
                activity.record(db, self.org.id, "high_risk", f"{ind.value} scored {rk['score']:g} ({rk['category']})", "critical" if rk["critical_confirmed"] else "warning", ind.id)
            elif old is not None and abs(old - rk["score"]) >= 1:
                activity.record(db, self.org.id, "risk_changed", f"{ind.value} moved from {old:g} to {rk['score']:g}", "info", ind.id)
        with Stage(db, inv, "intelligence") as st:
            result["related_incidents"] = _related_incidents(ctx, ind.id)
            result["recommendations"] = recommendations(ctx, ind, result)
            result["summary"] = summary(ind, result)
            st.metrics = {"recommendations": len(result["recommendations"]), "related_incidents": len(result["related_incidents"])}
            st.detail = f"Summary, {len(result['recommendations'])} recommended checks and evidence index are ready."
        ind.state = "analysed"
        inv.result = _jsonable(result)
        inv.status, inv.completed_at = "completed", utcnow()
        activity.record(db, self.org.id, "investigation_completed", f"Investigation of {ind.value} completed", "info", ind.id)
        audit(db, self.org.id, inv.created_by, "investigation.complete", ind.value, {"investigation_id": str(inv.id), "score": result["risk"]["score"], "model": result["risk"]["model_version"]})
        db.commit()


def _jsonable(d):
    import json
    return json.loads(json.dumps(d, default=lambda o: o.isoformat() if hasattr(o, "isoformat") else str(o)))


def _related_incidents(ctx: IntelContext, i) -> list[dict]:
    import networkx as nx
    s = graph.simple(graph.build(ctx))
    if i not in s:
        return []
    dist, out = nx.single_source_shortest_path_length(s, i, cutoff=3), {}
    for iid, members in ctx.incident_indicators.items():
        near = min(((dist[m], str(m), m) for m in members if m in dist), default=None)
        if near:
            inc = ctx.incidents[iid]
            out[iid] = {"id": str(iid), "number": inc.number, "title": inc.title, "severity": inc.severity, "status": inc.status, "hops": near[0], "via": ctx.indicators[near[2]].value}
    return sorted(out.values(), key=lambda x: x["hops"])


def recommendations(ctx: IntelContext, ind: Indicator, res: dict) -> list[dict]:
    out, risk, dis = [], res["risk"], res["disagreement"]

    def add(priority, text, why, evidence=()):
        out.append({"priority": priority, "text": text, "why": why, "evidence": list(evidence)[:4]})

    touched = [e for e in ctx.events if e.indicator_id == ind.id]
    for e in touched[:2]:
        asset = ctx.assets.get(e.asset_id)
        add(1, f"Review activity on {asset.name if asset else 'the affected asset'} from {e.occurred_at:%d %b %Y %H:%M} UTC onward.", f"Recorded event: {e.title}.", ctx.codes([e.evidence_id] if e.evidence_id else []))
    if risk["score"] >= 60:
        add(1, f"Decide whether to block {ind.value} at the mail gateway and DNS resolver.", f"Risk is {risk['score']:g} ({risk['category']}). Test the effect in the What-If Simulator first.")
    for c in res["invisible_connections"][:2]:
        if c["other"]["classification"] in ("malicious", "suspicious"):
            add(2, f"Search logs for {c['other']['value']} as well.", c["explanation"].split(". This suggests")[0] + ".", c["evidence"])
    if dis["status"] == "conflict":
        add(2, "Resolve the source conflict before acting on a single verdict.", dis["explanation"])
    if dis["status"] in ("single_source", "no_verdicts"):
        add(2, "Get a second opinion from an independent source.", dis["explanation"])
    for p in res["paths_to_malicious"][:1]:
        add(2, f"Check for traffic to {p['target']['value']}.", f"It is {p['hops']} steps away through recorded evidence.", p["steps"][-1]["evidence"])
    if risk["dimensions"]["behavioural"]["score"] is None:
        add(3, "Query DNS and proxy logs for this indicator.", "No internal telemetry mentions it yet, so behavioural risk is unknown.")
    if not out:
        add(3, "No action needed now. Re-run if new evidence appears.", "Available evidence shows no concern.")
    return sorted(out, key=lambda r: r["priority"])


def summary(ind: Indicator, res: dict) -> str:
    r, d, inv = res["risk"], res["disagreement"], res["invisible_connections"]
    if r["category"] == "undetermined":
        s = f"There is not enough evidence to score {ind.value}. "
    else:
        s = f"{ind.value} scores {r['score']:g} of 100 ({r['category']}) with {r['confidence']:.0%} confidence. "
    if not d["verdicts"]:
        s += "No source has a verdict for it. That means little is known, not that it is safe. "
    else:
        s += d["explanation"] + " "
    if inv:
        s += f"The correlation engine linked it to {len(inv)} other domain{'s' if len(inv) > 1 else ''}, most strongly {inv[0]['other']['value']} ({inv[0]['confidence']:.0%}). "
    if res["paths_to_malicious"]:
        p = res["paths_to_malicious"][-1]
        s += f"Recorded evidence connects it to {p['target']['value']} in {p['hops']} steps. "
    if res["related_incidents"]:
        s += f"The nearest case is INC-{res['related_incidents'][0]['number']:03d}, {res['related_incidents'][0]['title']}."
    return s.strip()


def run_investigation(investigation_id: str, seeding: bool = False) -> None:
    """Entry point for both the thread pool and Celery. Safe to call twice: only a queued row is claimed."""
    iid = uuid.UUID(str(investigation_id))
    with SessionLocal() as db:
        claimed = db.execute(update(Investigation).where(Investigation.id == iid, Investigation.status == "queued").values(status="running", started_at=utcnow()))
        db.commit()
        if not claimed.rowcount:
            return
        inv = db.get(Investigation, iid)
        try:
            Pipeline(db, inv, seeding).run()
        except Exception:
            log.exception("investigation %s failed", iid)
            db.rollback()
            inv = db.get(Investigation, iid)
            inv.status, inv.error, inv.completed_at = "failed", "The investigation stopped because of an internal error. Completed stages were kept. You can run it again.", utcnow()
            activity.record(db, inv.org_id, "investigation_failed", "An investigation stopped before finishing", "warning", inv.indicator_id)
            db.commit()
