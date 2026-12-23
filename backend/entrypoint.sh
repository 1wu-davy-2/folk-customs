#!/bin/sh
set -eu

echo "[entrypoint] bootstrapping database schema and seed data..."
python -m app.bootstrap

WORKERS="${UVICORN_WORKERS:-2}"
echo "[entrypoint] starting uvicorn with ${WORKERS} worker(s)..."
exec uvicorn app.main:app \
  --host 0.0.0.0 \
  --port 8000 \
  --workers "${WORKERS}" \
  --proxy-headers \
  --forwarded-allow-ips='*'