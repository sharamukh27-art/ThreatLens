#!/usr/bin/env bash
# Runs ThreatLens locally without Docker. Needs Python 3.12+ and Node 20.19+.
set -euo pipefail
cd "$(dirname "$0")"
PY=""
for c in python3.13 python3.12 python3.14 python3; do
  if command -v "$c" >/dev/null && "$c" -c 'import sys; sys.exit(sys.version_info < (3, 12))'; then PY=$c; break; fi
done
[ -n "$PY" ] || { echo "Python 3.12 or newer is needed. On a Mac: brew install python@3.13"; exit 1; }
command -v node >/dev/null || { echo "Node is needed. On a Mac: brew install node"; exit 1; }

cd backend
[ -d .venv ] || "$PY" -m venv .venv
.venv/bin/pip install -q -r requirements.txt
[ -f .env ] || cp .env.example .env
.venv/bin/alembic upgrade head
.venv/bin/python -m app.services.seed
.venv/bin/uvicorn app.main:app --port 8000 & API=$!
trap 'kill $API 2>/dev/null || true' EXIT
cd ../frontend
[ -d node_modules ] || npm ci
echo; echo "  Open http://localhost:5173"; echo
npm run dev
