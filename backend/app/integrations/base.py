from dataclasses import dataclass, field
from datetime import datetime


@dataclass
class Finding:
    observed_at: datetime
    classification: str  # malicious | suspicious | benign | unknown
    summary: str
    score: float | None = None
    category: str = ""
    attributes: dict = field(default_factory=dict)
    tags: list[str] = field(default_factory=list)
    report_ref: str = ""


@dataclass
class Link:
    src_type: str
    src: str
    rel: str
    dst_type: str
    dst: str
    first_seen: datetime
    last_seen: datetime
    confidence: float


@dataclass
class ProviderResult:
    source: str
    status: str  # ok | no_record | unsupported | error | timeout
    findings: list[Finding] = field(default_factory=list)
    links: list[Link] = field(default_factory=list)
    message: str = ""
    latency_ms: int = 0
    attempts: int = 1


class ProviderError(Exception):
    """Transient failure: worth retrying."""


class Provider:
    key: str
    name: str
    kind = "live"
    reliability = 0.7
    description = ""
    supports: frozenset[str] = frozenset()

    def lookup(self, type_: str, value: str) -> ProviderResult:  # pragma: no cover - interface
        raise NotImplementedError
