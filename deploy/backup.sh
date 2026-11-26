#!/usr/bin/env bash
# Daily database backup (users, projects, comments, attached files: everything is in MongoDB).
# Keeps the last 14 days in deploy/backups/. Set up once with:   crontab -e
#   30 2 * * * /home/YOUR_USER/pm-ready/deploy/backup.sh >> /home/YOUR_USER/pm-ready/deploy/backups/backup.log 2>&1
# Copy backups OFF the server now and then (see deploy/README.md → Backups).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p backups
FILE="backups/pm_ready-$(date +%F-%H%M).archive.gz"
docker compose exec -T mongo mongodump --db pm_ready --archive --gzip > "$FILE"
find backups -name 'pm_ready-*.archive.gz' -mtime +14 -delete
echo "$(date '+%F %T') backup ok: $FILE ($(du -h "$FILE" | cut -f1))"
