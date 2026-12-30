from celery import Celery

from app.core.config import get_settings

url = get_settings().redis_url or "redis://localhost:6379/0"
celery = Celery("threatlens", broker=url, backend=url)
celery.conf.update(task_acks_late=True, task_reject_on_worker_lost=True, worker_prefetch_multiplier=1, task_time_limit=300, task_soft_time_limit=240, result_expires=3600, broker_connection_retry_on_startup=True)


@celery.task(name="investigation.run", autoretry_for=(ConnectionError,), retry_backoff=True, max_retries=3)
def investigation_run(investigation_id: str):
    from app.services.investigation import run_investigation
    run_investigation(investigation_id)
