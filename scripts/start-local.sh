#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
set -a
. ./.env.local
set +a
: "${SCLAD_POSTGRES_PASSWORD:?}" "${JWT_SECRET:?}"
export DATABASE_URL="postgresql://sclad:${SCLAD_POSTGRES_PASSWORD}@127.0.0.1:${SCLAD_POSTGRES_PORT:-5433}/sclad"
export PORT=3101 HOST=127.0.0.1 PUBLIC_APP_URL=http://127.0.0.1:3101 STATIC_DIR="$PWD/dist"
docker compose -f docker-compose.postgres.yml up -d --wait
cd server
exec node src/index.js
