"""Request bodies. Responses are built by the engines and serialised as JSON (see docs/API.md)."""
import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def _email(v: str) -> str:
    v = v.lower()
    if not re.fullmatch(r"[^@\s]{1,64}@[^@\s]+\.[^@\s]+", v) or len(v) > 254:
        raise ValueError("Enter a valid email address.")
    return v


class Register(In):
    email: str
    password: str = Field(min_length=12, max_length=128)
    name: str = Field(min_length=1, max_length=120)
    organisation: str = Field(min_length=1, max_length=120)
    _e = field_validator("email")(_email)


class Login(In):
    email: str
    password: str = Field(max_length=128)
    _e = field_validator("email")(_email)


class CreateUser(In):
    email: str
    password: str = Field(min_length=12, max_length=128)
    name: str = Field(min_length=1, max_length=120)
    role: Literal["viewer", "analyst", "admin"] = "analyst"
    _e = field_validator("email")(_email)


class Submit(In):
    indicator: str = Field(min_length=1, max_length=4096)


class BulkSubmit(In):
    indicators: list[str] = Field(min_length=1, max_length=25)


class RiskIn(In):
    indicator_id: uuid.UUID


class Ask(In):
    question: str = Field(min_length=3, max_length=600)


class Feedback(In):
    verdict: Literal["confirm_malicious", "false_positive", "needs_review"]
    comment: str = Field("", max_length=1000)


Severity = Literal["low", "medium", "high", "critical"]
Status = Literal["open", "investigating", "contained", "closed"]


class IncidentIn(In):
    title: str = Field(min_length=3, max_length=200)
    description: str = Field("", max_length=5000)
    severity: Severity = "medium"
    assignee_id: uuid.UUID | None = None
    indicator_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)


class IncidentPatch(In):
    title: str | None = Field(None, min_length=3, max_length=200)
    description: str | None = Field(None, max_length=5000)
    severity: Severity | None = None
    status: Status | None = None
    assignee_id: uuid.UUID | None = None
    add_indicator_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)
    remove_indicator_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)


class NoteIn(In):
    body: str = Field(min_length=1, max_length=4000)


class EventIn(In):
    occurred_at: datetime
    type: str = Field(max_length=48)
    title: str = Field(min_length=3, max_length=255)
    severity: int = Field(2, ge=1, le=5)
    status: Literal["observed", "unconfirmed"] = "observed"
    indicator_id: uuid.UUID | None = None
    asset_id: uuid.UUID | None = None


class EvidenceIn(In):
    type: str = Field(pattern=r"^[a-z_]{3,32}$")
    summary: str = Field(min_length=3, max_length=2000)
    source_name: str = Field(min_length=2, max_length=120)
    reference: str = Field("", max_length=255)
    observed_at: datetime
    reliability: float = Field(0.7, ge=0, le=1)
    confidence: float = Field(0.7, ge=0, le=1)
    indicator_id: uuid.UUID | None = None
    incident_id: uuid.UUID | None = None
    payload: dict = Field(default_factory=dict)


class Action(In):
    type: Literal["block_indicator", "isolate_asset", "remove_relationship", "set_condition"]
    target_id: uuid.UUID
    value: Literal["malicious", "suspicious", "benign"] | None = None
    at: datetime | None = None


class SimulationIn(In):
    name: str = Field("Untitled simulation", min_length=1, max_length=160)
    focus_indicator_id: uuid.UUID
    actions: list[Action] = Field(min_length=1, max_length=20)


class TelemetryRow(In):
    subject: str = Field(max_length=160)
    at: datetime
    logins: float = Field(ge=0)
    failed_logins: float = Field(ge=0)
    distinct_ips: float = Field(ge=0)
    requests: float = Field(ge=0)
    bytes_out_mb: float = Field(ge=0)
    off_hours_ratio: float = Field(ge=0, le=1)
    new_device: float = Field(ge=0, le=1)
    label: str = Field("", max_length=64)


class AnomalyIn(In):
    records: list[TelemetryRow] | None = Field(None, max_length=20000)
