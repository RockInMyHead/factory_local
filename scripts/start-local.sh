#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
set -a
. ./.env.local
set +a
: "${SCLAD_POSTGRES_PASSWORD:?}" "${JWT_SECRET:?}"
export DATABASE_URL="postgresql://sclad:${SCLAD_POSTGRES_PASSWORD}@127.0.0.1:${SCLAD_POSTGRES_PORT:-5433}/sclad"
export PORT="${PORT:-3101}" HOST="${HOST:-127.0.0.1}" SCLAD_LOCAL=1 STATIC_DIR="$PWD/dist"
export PUBLIC_APP_URL="${PUBLIC_APP_URL:-http://127.0.0.1:$PORT}"
if [ ! -f "$STATIC_DIR/local-warehouse.json" ] || [ ! -f "$STATIC_DIR/index.html" ]; then
  npm run build
fi
docker compose -f docker-compose.postgres.yml up -d --wait
cd server
exec node src/index.js
