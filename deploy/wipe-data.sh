#!/usr/bin/env bash
#
# Hand-over wipe of the Coloplus database: everything goes except one
# administrator account (see wipe-data.sql). Run ON THE SERVER:
#
#     ~/scripts/coloplus-wipe.sh admin@your-domain.example
#
# It takes a backup first, shows what it will do, and asks you to type
# "wipe coloplus" before changing anything. The wipe itself is one transaction.
#
# For a dry run against a local database set PSQL_CMD, e.g.
#   PSQL_CMD="docker exec -i coloplus-monitoring-postgres-1 psql -U coloplus -d coloplus" \
#   SKIP_BACKUP=1 CONFIRM="wipe coloplus" ./wipe-data.sh admin@example.com
set -euo pipefail

ADMIN_EMAIL="${1:?usage: wipe-data.sh <email of the administrator to keep>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SQL="$HERE/wipe-data.sql"

# The shared box: container "postgres", superuser, database "coloplus".
run_sql() {
  if [ -n "${PSQL_CMD:-}" ]; then
    $PSQL_CMD -v ON_ERROR_STOP=1 -v "admin_email=$ADMIN_EMAIL" < "$SQL"
  else
    docker exec -i postgres sh -c \
      'PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -U postgres -d coloplus -v ON_ERROR_STOP=1 -v admin_email="$0"' \
      "$ADMIN_EMAIL" < "$SQL"
  fi
}

echo "This DELETES all Coloplus data except the administrator: $ADMIN_EMAIL"
echo "Files in Cloudflare R2 are not touched."

if [ -z "${SKIP_BACKUP:-}" ]; then
  BACKUP="$HOME/backups/postgres/coloplus-before-wipe-$(date +%Y%m%d-%H%M%S).dump"
  mkdir -p "$(dirname "$BACKUP")"
  docker exec postgres sh -c \
    'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -h 127.0.0.1 -U postgres -d coloplus -Fc' > "$BACKUP"
  if [ "$(stat -c%s "$BACKUP")" -lt 1024 ]; then
    echo "ERROR: the backup is suspiciously small; stopping, nothing was changed" >&2
    exit 1
  fi
  echo "Backup written: $BACKUP ($(du -h "$BACKUP" | cut -f1))"
fi

if [ "${CONFIRM:-}" != "wipe coloplus" ]; then
  read -r -p 'Type "wipe coloplus" to continue: ' ANSWER
  [ "$ANSWER" = "wipe coloplus" ] || { echo "Cancelled, nothing was changed."; exit 1; }
fi

run_sql
echo "Done. Sign in as $ADMIN_EMAIL. If the app was open in a browser, reload it."
