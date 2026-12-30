"""Loads one organisation's intelligence into memory, optionally as it stood at a past moment.

Engines read only from this object. That keeps tenant isolation in one place and makes "as of" queries
exact: observations, relationships and events after `as_of` are not loaded at all, then the same engines run.
Suited to workspaces of up to roughly 50k relationships; beyond that, load a k-hop neighbourhood instead.
"""
import uuid
from collections import defaultdict
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import utcnow
from app.models import (Asset, EvidenceRecord, Incident, IncidentIndicator, Indicator, IndicatorRelationship, IntelligenceSource, ThreatEvent,
                        ThreatObservation)


class IntelContext:
    def __init__(self, db: Session, org_id: uuid.UUID, as_of: datetime | None = None):
        self.org_id, self.as_of = org_id, as_of or utcnow()
        t = self.as_of
        self.sources = {s.id: s for s in db.scalars(select(IntelligenceSource))}
        self.indicators = {i.id: i for i in db.scalars(select(Indicator).where(Indicator.org_id == org_id))}
        self.observations: dict[uuid.UUID, list[ThreatObservation]] = defaultdict(list)
        for o in db.scalars(select(ThreatObservation).where(ThreatObservation.org_id == org_id, ThreatObservation.observed_at <= t)
                            .order_by(ThreatObservation.observed_at)):
            self.observations[o.indicator_id].append(o)
        self.relationships = list(db.scalars(select(IndicatorRelationship).where(
            IndicatorRelationship.org_id == org_id, IndicatorRelationship.first_seen <= t)))
        self.adjacent: dict[uuid.UUID, list[IndicatorRelationship]] = defaultdict(list)
        for r in self.relationships:
            self.adjacent[r.source_indicator_id].append(r)
            self.adjacent[r.target_indicator_id].append(r)
        self.assets = {a.id: a for a in db.scalars(select(Asset).where(Asset.org_id == org_id))}
        self.events = list(db.scalars(select(ThreatEvent).where(ThreatEvent.org_id == org_id, ThreatEvent.occurred_at <= t).order_by(ThreatEvent.occurred_at)))
        self.incidents = {i.id: i for i in db.scalars(select(Incident).where(Incident.org_id == org_id, Incident.created_at <= t))}
        self.incident_indicators: dict[uuid.UUID, set] = defaultdict(set)
        self.indicator_incidents: dict[uuid.UUID, set] = defaultdict(set)
        if self.incidents:
            for link in db.scalars(select(IncidentIndicator).where(IncidentIndicator.incident_id.in_(self.incidents))):
                self.incident_indicators[link.incident_id].add(link.indicator_id)
                self.indicator_incidents[link.indicator_id].add(link.incident_id)
        self.evidence_codes = {i: c for i, c in db.execute(select(EvidenceRecord.id, EvidenceRecord.code).where(EvidenceRecord.org_id == org_id))}

    def other(self, rel: IndicatorRelationship, me: uuid.UUID) -> uuid.UUID:
        return rel.target_indicator_id if rel.source_indicator_id == me else rel.source_indicator_id

    def known(self, indicator_id) -> bool:
        """Did any record of this indicator exist at `as_of`?"""
        return bool(self.observations.get(indicator_id) or self.adjacent.get(indicator_id))

    def attributes(self, indicator_id) -> dict:
        """Latest value of each attribute group (dns, whois, certificate, network, file) as of the snapshot."""
        merged: dict = {}
        for o in self.observations.get(indicator_id, []):
            for k, v in (o.attributes or {}).items():
                merged[k] = {**merged.get(k, {}), **v} if isinstance(v, dict) else v
        return merged

    def codes(self, ids) -> list[str]:
        out = []
        for i in ids:
            code = self.evidence_codes.get(uuid.UUID(i) if isinstance(i, str) else i)
            if code and code not in out:
                out.append(code)
        return out

    def confirmed_critical(self, indicator_id) -> bool:
        """Red in the interface: at least two independent sources whose latest verdict is malicious."""
        latest = {}
        for o in self.observations.get(indicator_id, []):
            if o.classification != "unknown":
                latest[o.source_id] = o.classification
        return sum(v == "malicious" for v in latest.values()) >= 2
