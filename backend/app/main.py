import logging
import time
import uuid
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest

from app.api import analytics, auth, cases, intel
from app.core import errors
from app.core.config import get_settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("threatlens")
settings = get_settings()
settings.assert_safe()

REQUESTS = Counter("threatlens_requests_total", "Requests", ["method", "route", "status"])
LATENCY = Histogram("threatlens_request_seconds", "Request latency", ["route"])

app = FastAPI(title="ThreatLensByShar API", version="1.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None,
              description="AI-assisted cyber threat intelligence and investigation. Defensive use only: the platform never contacts submitted indicators.")
errors.install(app)
app.add_middleware(CORSMiddleware, allow_origins=settings.origins, allow_credentials=True, allow_methods=["GET", "POST", "PATCH"], allow_headers=["Authorization", "Content-Type"])


@app.middleware("http")
async def envelope(request: Request, call_next):
    rid, t = uuid.uuid4().hex[:12], time.perf_counter()
    if int(request.headers.get("content-length") or 0) > 5_000_000:
        return JSONResponse({"error": {"code": "too_large", "message": "Requests can be at most 5 MB.", "details": None}}, 413)
    try:
        response = await call_next(request)
    except Exception:
        log.exception("request %s failed", rid)
        response = JSONResponse({"error": {"code": "internal_error", "message": f"Something went wrong on the server. Reference: {rid}.", "details": None}}, 500)
    route = getattr(request.scope.get("route"), "path", "unmatched")
    REQUESTS.labels(request.method, route, response.status_code).inc()
    LATENCY.labels(route).observe(time.perf_counter() - t)
    response.headers.update({"X-Request-ID": rid, "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer"})
    if "cache-control" not in response.headers:
        response.headers["Cache-Control"] = "no-store"
    return response


if not settings.static_dir:  # With one public address there is no private network to scrape from.
    app.add_api_route("/metrics", lambda: Response(generate_latest(), media_type=CONTENT_TYPE_LATEST), include_in_schema=False)


for module in (auth, intel, cases, analytics):
    app.include_router(module.router, prefix="/api/v1")


if settings.static_dir:
    SITE = Path(settings.static_dir).resolve()
    CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
           "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")

    @app.get("/{path:path}", include_in_schema=False)
    def site(path: str):
        """Built files by name; any other address opens the app, which does its own routing."""
        if path == "api" or path.startswith("api/"):
            raise errors.AppError(404, "not_found", "There is no such endpoint.")
        file = (SITE / path).resolve()
        if path and file.is_file() and file.is_relative_to(SITE):
            return FileResponse(file, headers={"Cache-Control": "public, max-age=31536000, immutable" if path.startswith("assets/") else "no-cache"})
        if path.startswith("assets/"):
            raise errors.AppError(404, "not_found", "That file does not exist.")
        return FileResponse(SITE / "index.html", headers={"Cache-Control": "no-cache", "Content-Security-Policy": CSP})
