from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.integrations.base import Provider, ProviderResult
from app.integrations.live import live_providers
from app.integrations.synthetic import synthetic_providers
from app.core.db import utcnow
from app.models import IntelligenceSource, Organization


def providers_for(org: Organization, seeding: bool = False) -> list[Provider]:
    """Synthetic sources only ever serve workspaces that were seeded with the demo dataset."""
    s, out = get_settings(), []
    if s.synthetic_providers and org.is_demo and org.demo_anchor:
        out += synthetic_providers(org.demo_anchor, include_new=not seeding)
    if s.live_providers and not org.is_demo:
        out += live_providers()
    return out


def sync_sources(db: Session, providers: list[Provider]) -> dict[str, IntelligenceSource]:
    rows = {s.key: s for s in db.scalars(select(IntelligenceSource))}
    for p in providers:
        if p.key not in rows:
            rows[p.key] = IntelligenceSource(key=p.key, name=p.name, kind=p.kind, reliability=p.reliability, description=p.description)
            db.add(rows[p.key])
    db.flush()
    return rows


def note_results(sources: dict[str, IntelligenceSource], results: list[ProviderResult]) -> None:
    for r in results:
        if r.status == "unsupported":
            continue
        s = sources[r.source]
        s.last_status, s.last_checked_at, s.last_latency_ms = r.status, utcnow(), r.latency_ms
        if r.status in ("ok", "no_record"):
            s.success_count = (s.success_count or 0) + 1
        else:
            s.failure_count = (s.failure_count or 0) + 1
