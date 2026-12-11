#!/usr/bin/env bash
set -euo pipefail

DATABASE_URL="${DATABASE_URL:-postgres://postgres:postgres@localhost:5433/pipette_gtm}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"

OUT_FILE="$BACKUP_DIR/pipette_gtm_$(date -u +%Y%m%d_%H%M%S).sql"
pg_dump "$DATABASE_URL" --no-owner --no-acl -f "$OUT_FILE"
echo "Backup complete: $OUT_FILE"
