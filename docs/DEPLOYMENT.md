# Deployment

## Netlify: the recorded demo

Netlify hosts files only, so it serves the interface with answers saved from the real backend. `netlify.toml` holds the settings and each push to the connected branch redeploys the site.

To refresh the recording, start a freshly seeded API and run:

```bash
cd backend && .venv/bin/python scripts/record.py http://localhost:8000 ../frontend/public-recorded
```

## Render: the full site

The root `Dockerfile` puts the interface, API and demo data in one container, and `render.yaml` describes it.

1. On render.com choose **New > Blueprint** and select this repository.
2. Open the address Render assigns.

On the free plan the site sleeps after 15 idle minutes and its files reset, so accounts and changes are lost. To keep data, create a PostgreSQL database and set `DATABASE_URL`.

## Docker Compose: every service

`docker compose up --build` starts nginx, the API, a Celery worker, PostgreSQL and Redis. The database and Redis sit on a private network. The worker has a read-only file system and no extra privileges.

## Production settings

| Variable | Value |
|---|---|
| `ENVIRONMENT` | `production` |
| `JWT_SECRET` | 32 or more random characters |
| `COOKIE_SECURE` | `true`, with HTTPS |
| `DEMO_MODE` | `false` for real use |
| `DATABASE_URL` | PostgreSQL address |
| `REDIS_URL`, `TASK_MODE=celery` | When running a separate worker |
| `POSTGRES_PASSWORD` | Your own, when using Compose |

The API refuses to start in production with the development secret or insecure cookies. All settings are listed in `backend/.env.example`.
