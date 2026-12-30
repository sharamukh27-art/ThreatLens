"""Runs providers in parallel with per-provider timeout, retry with backoff, and caching."""
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import httpx

from app.core.config import get_settings
from app.integrations.base import Provider, ProviderError, ProviderResult
from app.security.netguard import BlockedRequest

_cache: dict[tuple, tuple[float, ProviderResult]] = {}


def _call(p: Provider, type_: str, value: str) -> ProviderResult:
    if type_ not in p.supports:
        return ProviderResult(p.key, "unsupported", message=f"{p.name} does not cover {type_} indicators.")
    s, start = get_settings(), time.perf_counter()
    cache_key = (p.key, getattr(p, "cache_tag", None), type_, value)
    hit = _cache.get(cache_key)
    if hit and time.monotonic() - hit[0] < s.provider_cache_minutes * 60:
        return hit[1]
    result = ProviderResult(p.key, "error")
    for attempt in range(1, s.provider_retries + 2):
        try:
            result = p.lookup(type_, value)
        except httpx.TimeoutException:
            result = ProviderResult(p.key, "timeout", message=f"{p.name} did not answer in time.")
        except ProviderError as e:
            result = ProviderResult(p.key, "error", message=f"{p.name} is unavailable ({e}).")
        except BlockedRequest as e:
            result = ProviderResult(p.key, "error", message=str(e))
            break
        except Exception as e:  # A broken adapter must not stop the investigation.
            result = ProviderResult(p.key, "error", message=f"{p.name} returned data that could not be read ({type(e).__name__}).")
            break
        result.attempts = attempt
        if result.status not in ("timeout", "error"):
            break
        if attempt <= s.provider_retries:
            time.sleep(0.25 * 2 ** (attempt - 1))
    result.latency_ms = round((time.perf_counter() - start) * 1000)
    if result.status in ("ok", "no_record"):
        if len(_cache) > 5000:
            _cache.clear()
        _cache[cache_key] = (time.monotonic(), result)
    return result


def collect(providers: list[Provider], type_: str, value: str) -> list[ProviderResult]:
    if not providers:
        return []
    with ThreadPoolExecutor(max_workers=min(8, len(providers))) as pool:
        futures = {pool.submit(_call, p, type_, value): i for i, p in enumerate(providers)}
        out: list = [None] * len(providers)
        for f in as_completed(futures):
            out[futures[f]] = f.result()
        return out
