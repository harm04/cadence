#!/usr/bin/env bash
# LOCAL TESTING ONLY. Builds a throwaway database and runs the RLS smoke test.
# Usage: DATABASE_URL=postgresql://postgres@localhost:54329 scripts/rls-test.sh
set -euo pipefail
BASE="${DATABASE_URL:-postgresql://postgres@localhost:54329}"
DB=cadence_rls_test
psql "$BASE/postgres" -qc "drop database if exists $DB" -qc "create database $DB"
for f in supabase/tests/local-supabase-stub.sql supabase/schema.sql supabase/policies.sql supabase/tests/local-users.sql supabase/seed.sql; do
  psql "$BASE/$DB" -q -v ON_ERROR_STOP=1 -f "$f" > /dev/null
done
psql "$BASE/$DB" -v ON_ERROR_STOP=1 -f supabase/tests/rls-smoke.sql 2>&1 | grep -E "ok  |FAILED|ERROR" | sed 's/^.*NOTICE:  //'
