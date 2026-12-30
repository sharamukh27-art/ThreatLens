"""Relational schema. Every tenant-owned row carries `org_id`; repositories always filter on it."""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, IdMixin, JSONType, UTCDateTime, utcnow


def fk(target: str, nullable: bool = False, ondelete: str = "CASCADE"):
    return mapped_column(Uuid, ForeignKey(target, ondelete=ondelete), nullable=nullable, index=True)


class Organization(IdMixin, Base):
    __tablename__ = "organizations"
    name: Mapped[str] = mapped_column(String(120))
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)
    # Anchor that synthetic dataset day-offsets resolve against, fixed when the org is seeded.
    demo_anchor: Mapped[datetime | None] = mapped_column(UTCDateTime)


class User(IdMixin, Base):
    __tablename__ = "users"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    email: Mapped[str] = mapped_column(String(254), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(16), default="analyst")  # admin | analyst | viewer
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class RefreshSession(IdMixin, Base):
    __tablename__ = "refresh_sessions"
    user_id: Mapped[uuid.UUID] = fk("users.id")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Asset(IdMixin, Base):
    __tablename__ = "assets"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(32))
    criticality: Mapped[int] = mapped_column(Integer, default=3)  # 1..5


class IntelligenceSource(IdMixin, Base):
    __tablename__ = "intelligence_sources"
    key: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(16))  # synthetic | live | internal
    reliability: Mapped[float] = mapped_column(Float)
    description: Mapped[str] = mapped_column(Text, default="")
    last_status: Mapped[str] = mapped_column(String(24), default="never_queried")
    last_checked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_latency_ms: Mapped[int | None] = mapped_column(Integer)
    success_count: Mapped[int] = mapped_column(Integer, default=0)
    failure_count: Mapped[int] = mapped_column(Integer, default=0)


class Indicator(IdMixin, Base):
    __tablename__ = "indicators"
    __table_args__ = (UniqueConstraint("org_id", "type", "value"),)
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    type: Mapped[str] = mapped_column(String(16), index=True)  # domain ipv4 ipv6 url hash email certificate
    value: Mapped[str] = mapped_column(String(2048))
    # "discovered": surfaced by enrichment of something else. "analysed": an analyst submitted it.
    state: Mapped[str] = mapped_column(String(16), default="discovered", index=True)
    first_seen: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_seen: Mapped[datetime | None] = mapped_column(UTCDateTime)
    classification: Mapped[str] = mapped_column(String(16), default="unknown", index=True)
    risk_score: Mapped[float | None] = mapped_column(Float, index=True)
    confidence: Mapped[float | None] = mapped_column(Float)
    critical_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    attributes: Mapped[dict] = mapped_column(JSONType, default=dict)
    synthetic: Mapped[bool] = mapped_column(Boolean, default=False)


class EvidenceRecord(IdMixin, Base):
    __tablename__ = "evidence_records"
    __table_args__ = (UniqueConstraint("org_id", "code"),)
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    code: Mapped[str] = mapped_column(String(20))  # human-quotable id, e.g. EV-9F3A21C0
    type: Mapped[str] = mapped_column(String(32), index=True)
    source_id: Mapped[uuid.UUID | None] = fk("intelligence_sources.id", True, "SET NULL")
    source_name: Mapped[str] = mapped_column(String(120))
    observed_at: Mapped[datetime] = mapped_column(UTCDateTime, index=True)
    collected_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    reference: Mapped[str] = mapped_column(String(255), default="")
    summary: Mapped[str] = mapped_column(Text)
    payload: Mapped[dict] = mapped_column(JSONType)
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    reliability: Mapped[float] = mapped_column(Float)
    confidence: Mapped[float] = mapped_column(Float)
    indicator_id: Mapped[uuid.UUID | None] = fk("indicators.id", True)
    incident_id: Mapped[uuid.UUID | None] = fk("incidents.id", True, "SET NULL")
    synthetic: Mapped[bool] = mapped_column(Boolean, default=False)


class ThreatObservation(IdMixin, Base):
    __tablename__ = "threat_observations"
    __table_args__ = (
        UniqueConstraint("org_id", "indicator_id", "source_id", "fingerprint"),
        Index("ix_obs_indicator_time", "indicator_id", "observed_at"),
    )
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    indicator_id: Mapped[uuid.UUID] = fk("indicators.id")
    source_id: Mapped[uuid.UUID] = fk("intelligence_sources.id")
    evidence_id: Mapped[uuid.UUID] = fk("evidence_records.id")
    observed_at: Mapped[datetime] = mapped_column(UTCDateTime, index=True)
    classification: Mapped[str] = mapped_column(String(16))  # malicious suspicious benign unknown
    score: Mapped[float | None] = mapped_column(Float)
    category: Mapped[str] = mapped_column(String(48), default="")
    summary: Mapped[str] = mapped_column(Text, default="")
    attributes: Mapped[dict] = mapped_column(JSONType, default=dict)
    tags: Mapped[list] = mapped_column(JSONType, default=list)
    report_ref: Mapped[str] = mapped_column(String(64), default="", index=True)
    fingerprint: Mapped[str] = mapped_column(String(64))


class IndicatorRelationship(IdMixin, Base):
    __tablename__ = "indicator_relationships"
    __table_args__ = (UniqueConstraint("org_id", "source_indicator_id", "target_indicator_id", "type"),)
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    source_indicator_id: Mapped[uuid.UUID] = fk("indicators.id")
    target_indicator_id: Mapped[uuid.UUID] = fk("indicators.id")
    type: Mapped[str] = mapped_column(String(40), index=True)
    # observed: stated by a source. correlated: derived from shared evidence. inferred: heuristic only.
    status: Mapped[str] = mapped_column(String(16), index=True)
    confidence: Mapped[float] = mapped_column(Float)
    explanation: Mapped[str] = mapped_column(Text, default="")
    origin: Mapped[str] = mapped_column(String(120))
    evidence_ids: Mapped[list] = mapped_column(JSONType, default=list)
    factors: Mapped[list] = mapped_column(JSONType, default=list)
    first_seen: Mapped[datetime] = mapped_column(UTCDateTime, index=True)
    last_seen: Mapped[datetime] = mapped_column(UTCDateTime)


class ThreatEvent(IdMixin, Base):
    __tablename__ = "threat_events"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime, index=True)
    type: Mapped[str] = mapped_column(String(48), index=True)
    title: Mapped[str] = mapped_column(String(255))
    severity: Mapped[int] = mapped_column(Integer, default=2)  # 1..5
    status: Mapped[str] = mapped_column(String(16), default="observed")  # observed | unconfirmed
    indicator_id: Mapped[uuid.UUID | None] = fk("indicators.id", True, "SET NULL")
    asset_id: Mapped[uuid.UUID | None] = fk("assets.id", True, "SET NULL")
    incident_id: Mapped[uuid.UUID | None] = fk("incidents.id", True, "SET NULL")
    evidence_id: Mapped[uuid.UUID | None] = fk("evidence_records.id", True, "SET NULL")
    attributes: Mapped[dict] = mapped_column(JSONType, default=dict)


class Incident(IdMixin, Base):
    __tablename__ = "incidents"
    __table_args__ = (UniqueConstraint("org_id", "number"),)
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    number: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    severity: Mapped[str] = mapped_column(String(12), default="medium", index=True)
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)
    assignee_id: Mapped[uuid.UUID | None] = fk("users.id", True, "SET NULL")
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    closed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class IncidentIndicator(IdMixin, Base):
    __tablename__ = "incident_indicators"
    __table_args__ = (UniqueConstraint("incident_id", "indicator_id"),)
    incident_id: Mapped[uuid.UUID] = fk("incidents.id")
    indicator_id: Mapped[uuid.UUID] = fk("indicators.id")


class IncidentNote(IdMixin, Base):
    __tablename__ = "incident_notes"
    incident_id: Mapped[uuid.UUID] = fk("incidents.id")
    author_id: Mapped[uuid.UUID | None] = fk("users.id", True, "SET NULL")
    body: Mapped[str] = mapped_column(Text)


class RiskAssessment(IdMixin, Base):
    __tablename__ = "risk_assessments"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    indicator_id: Mapped[uuid.UUID] = fk("indicators.id")
    score: Mapped[float] = mapped_column(Float)
    category: Mapped[str] = mapped_column(String(16))
    confidence: Mapped[float] = mapped_column(Float)
    model_version: Mapped[str] = mapped_column(String(24))
    result: Mapped[dict] = mapped_column(JSONType)


class Investigation(IdMixin, Base):
    __tablename__ = "investigations"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    indicator_id: Mapped[uuid.UUID] = fk("indicators.id")
    created_by: Mapped[uuid.UUID | None] = fk("users.id", True, "SET NULL")
    status: Mapped[str] = mapped_column(String(16), default="queued", index=True)
    stages: Mapped[list] = mapped_column(JSONType, default=list)
    result: Mapped[dict] = mapped_column(JSONType, default=dict)
    error: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class InvestigationReport(IdMixin, Base):
    __tablename__ = "investigation_reports"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    investigation_id: Mapped[uuid.UUID] = fk("investigations.id")
    content: Mapped[dict] = mapped_column(JSONType)
    sha256: Mapped[str] = mapped_column(String(64))


class AnalystFeedback(IdMixin, Base):
    __tablename__ = "analyst_feedback"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    indicator_id: Mapped[uuid.UUID] = fk("indicators.id")
    user_id: Mapped[uuid.UUID | None] = fk("users.id", True, "SET NULL")
    verdict: Mapped[str] = mapped_column(String(20))
    comment: Mapped[str] = mapped_column(Text, default="")


class Anomaly(IdMixin, Base):
    __tablename__ = "anomalies"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    model_version_id: Mapped[uuid.UUID] = fk("ml_model_versions.id")
    subject: Mapped[str] = mapped_column(String(160), index=True)
    window_start: Mapped[datetime] = mapped_column(UTCDateTime, index=True)
    score: Mapped[float] = mapped_column(Float, index=True)
    detectors: Mapped[dict] = mapped_column(JSONType)
    features: Mapped[dict] = mapped_column(JSONType)
    deviations: Mapped[list] = mapped_column(JSONType)
    explanation: Mapped[str] = mapped_column(Text)


class MLModelVersion(IdMixin, Base):
    __tablename__ = "ml_model_versions"
    name: Mapped[str] = mapped_column(String(64), index=True)
    version: Mapped[str] = mapped_column(String(32))
    dataset: Mapped[str] = mapped_column(String(120))
    parameters: Mapped[dict] = mapped_column(JSONType)
    metrics: Mapped[dict] = mapped_column(JSONType)


class Simulation(IdMixin, Base):
    __tablename__ = "simulations"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    created_by: Mapped[uuid.UUID | None] = fk("users.id", True, "SET NULL")
    name: Mapped[str] = mapped_column(String(160))
    focus_indicator_id: Mapped[uuid.UUID] = fk("indicators.id")
    actions: Mapped[list] = mapped_column(JSONType)
    status: Mapped[str] = mapped_column(String(16), default="created")
    result: Mapped[dict] = mapped_column(JSONType, default=dict)


class AuditLog(IdMixin, Base):
    """Append-only and hash-chained: each row commits to the previous row's hash."""

    __tablename__ = "audit_logs"
    __table_args__ = (UniqueConstraint("org_id", "seq"),)
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    seq: Mapped[int] = mapped_column(Integer)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    action: Mapped[str] = mapped_column(String(64), index=True)
    target: Mapped[str] = mapped_column(String(255), default="")
    detail: Mapped[dict] = mapped_column(JSONType, default=dict)
    prev_hash: Mapped[str] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64))


class ActivityEvent(IdMixin, Base):
    __tablename__ = "activity_events"
    org_id: Mapped[uuid.UUID] = fk("organizations.id")
    kind: Mapped[str] = mapped_column(String(40), index=True)
    message: Mapped[str] = mapped_column(String(400))
    level: Mapped[str] = mapped_column(String(12), default="info")
    indicator_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    incident_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
