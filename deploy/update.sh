#!/usr/bin/env bash
# Update the live site to the latest code: back up, pull, rebuild, restart.
#   ~/pm-ready/deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")"
./backup.sh
git -C .. pull --ff-only
docker compose up -d --build
docker image prune -f >/dev/null
sleep 5
docker compose ps
curl -fsS "http://127.0.0.1:${HTTP_PORT:-80}" -o /dev/null -H "Host: $(grep -E '^DOMAIN=' .env | cut -d= -f2)" && echo "Site is answering." || echo "Check: docker compose logs app"
