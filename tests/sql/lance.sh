#!/usr/bin/env bash
# Rejoue supabase/schema.sql deux fois sur un PostgreSQL nu (variables PGHOST, PGPORT,
# PGUSER, PGDATABASE), puis lance les vérifications de tests/sql/fusion.sql.
set -euo pipefail
cd "$(dirname "$0")/../.."
P="psql -X -q -v ON_ERROR_STOP=1"
$P -f tests/sql/bouchons.sql 2>&1 | grep -v -e NOTICE -e WARNING -e HINT || true
for n in 1 2; do $P -f supabase/schema.sql > /dev/null 2>/tmp/schema.err || { cat /tmp/schema.err; exit 1; }; echo "OK  schema.sql rejoué ($n)"; done
$P -f tests/sql/fusion.sql 2>&1 | sed -n 's/.*NOTICE:  //p; /ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
