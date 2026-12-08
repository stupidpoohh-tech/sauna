#!/usr/bin/env bash
# Recreate a local database that emulates Supabase and apply all migrations.
# Requires a local PostgreSQL (15+) the current OS user can connect to as superuser.
set -euo pipefail
DB="${TEST_DB_NAME:-sauna_atlas_test}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
dropdb --if-exists "$DB" >/dev/null
createdb "$DB"
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$ROOT/tests/db/supabase_stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$f"
done
echo "database $DB ready"
