#!/usr/bin/env bash
#
# MSM Accounting — automatic database backup (engine) — VERSION-CONTROLLED COPY
# ----------------------------------------------------------------------------
# Historical macOS script. Do not schedule this against production: it writes
# plaintext and doesn't have an independent failure monitor. Use the protected
# backup service in docs/BACKUP-OPERATIONS.md. Only an explicitly authorized,
# isolated test database may use the legacy helper.
set -uo pipefail   # NOT -e: one failed copy must not abort the whole backup

HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck disable=SC1091
source "$HERE/config"

if [ "${ALLOW_ISOLATED_PLAINTEXT_BACKUP:-}" != "yes" ] ||
   [[ ! "${DATABASE_URL%%\?*}" =~ /[A-Za-z0-9_]+_test$ ]]; then
  echo "Legacy plaintext backup refused. Use docs/BACKUP-OPERATIONS.md." >&2
  exit 1
fi
# Never copy isolated plaintext fixtures to external/synced folders.
CLOUD_BACKUP_DIR=
EXTERNAL_BACKUP_DIR=
umask 077

DB_URL="${DATABASE_URL%%\?*}"          # strip Prisma's "?schema=public"
STAMP="$(date '+%Y-%m-%d_%H%M')"
FILE="msm_accounting_${STAMP}.dump"

LOCAL_DIR="$HERE/backups"
LOG="$LOCAL_DIR/backup.log"
mkdir -p "$LOCAL_DIR"
log() { echo "$(date '+%Y-%m-%d %H:%M:%S')  $*" >> "$LOG"; }

# --- 1) LOCAL backup (always works, no permissions needed) ---------------
if "$PG_BIN/pg_dump" --dbname="$DB_URL" --format=custom --file="$LOCAL_DIR/$FILE" 2>>"$LOG"; then
  log "OK    local backup  -> $FILE ($(du -h "$LOCAL_DIR/$FILE" | cut -f1))"
else
  log "ERROR pg_dump failed — NO backup made (is the database running?)"
  exit 1
fi

# --- 2) Tidy old LOCAL backups ------------------------------------------
find "$LOCAL_DIR" -name 'msm_accounting_*.dump' -type f -mtime "+$KEEP_DAYS" -delete 2>>"$LOG" || true
log "done  (keeping last $KEEP_DAYS days)"
