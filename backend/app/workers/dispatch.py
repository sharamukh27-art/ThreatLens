"""Hands an investigation to a worker: Celery in deployment, a small thread pool for local use."""
from concurrent.futures import ThreadPoolExecutor

from app.core.config import get_settings

_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="investigation")


def investigation(investigation_id) -> None:
    if get_settings().task_mode == "celery":
        from app.workers.celery_app import investigation_run
        investigation_run.delay(str(investigation_id))
    else:
        from app.services.investigation import run_investigation
        _pool.submit(run_investigation, str(investigation_id))
