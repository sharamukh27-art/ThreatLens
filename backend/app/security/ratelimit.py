import time
from collections import defaultdict, deque
from threading import Lock

from app.core.config import get_settings
from app.core.errors import AppError

_hits: dict[str, deque] = defaultdict(deque)
_lock = Lock()
_redis = None


def _client():
    global _redis
    if _redis is None and get_settings().redis_url:
        import redis
        _redis = redis.Redis.from_url(get_settings().redis_url, socket_timeout=0.5)
    return _redis


def check(key: str, limit: int) -> None:
    """Redis fixed window when configured (shared by all workers), otherwise in-process sliding window."""
    blocked = False
    client = _client()
    if client is not None:
        try:
            bucket = f"rl:{key}:{int(time.time() // 60)}"
            count = client.incr(bucket)
            if count == 1:
                client.expire(bucket, 70)
            blocked = count > limit
        except Exception:
            client = None  # Redis trouble must not take the API down; fall back to local counting.
    if client is None:
        now = time.monotonic()
        with _lock:
            q = _hits[key]
            while q and now - q[0] > 60:
                q.popleft()
            blocked = len(q) >= limit
            if not blocked:
                q.append(now)
            if len(_hits) > 20_000:
                for k in [k for k, v in _hits.items() if not v or now - v[-1] > 60]:
                    del _hits[k]
    if blocked:
        raise AppError(429, "rate_limited", "Too many requests. Wait a minute and try again.")
