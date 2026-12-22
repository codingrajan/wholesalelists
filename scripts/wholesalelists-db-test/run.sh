#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Rajan Agarwal
# scripts/wholesalelists-db-test/run.sh <tree>
#
# Runs apps/wholesalelists/tests/*.integration.test.ts against a throwaway PostgreSQL cluster with
# the wholesalelists migrations applied, connecting as a login role that is a member of app_server —
# exactly how the deployed server connects (WL-D-005). Cluster setup mirrors
# scripts/wholesalelists-migration-probe/run.sh (unix socket only; as root, the server runs as
# `postgres`). Prints the vitest output and RESULT: GREEN|RED|PARK.
set -uo pipefail

tree="${1:-}"
[ -z "$tree" ] && { echo "usage: run.sh <tree>" >&2; exit 2; }
tree="$(cd "$tree" && pwd)"
command -v initdb >/dev/null 2>&1 || { echo "PARK: initdb absent"; echo "RESULT: PARK"; exit 4; }

if [ "$(id -u)" -eq 0 ]; then
  as_pg=(runuser -u postgres --); pg_user=(-U postgres); D="/tmp/wldb-$$"
else
  as_pg=(); pg_user=(); D="$HOME/.cache/newideas/wldb-$$"; mkdir -p "$HOME/.cache/newideas"
fi
started=0
cleanup() {
  [ "$started" -eq 1 ] && ${as_pg[@]+"${as_pg[@]}"} pg_ctl -D "$D" stop -m fast >/dev/null 2>&1
  case "$D" in */wldb-*) rm -rf "$D" ;; esac
}
trap cleanup EXIT

LC_ALL=C ${as_pg[@]+"${as_pg[@]}"} initdb -D "$D" >/dev/null 2>&1 || { echo "PARK: initdb failed"; echo "RESULT: PARK"; exit 4; }
LC_ALL=C ${as_pg[@]+"${as_pg[@]}"} pg_ctl -D "$D" -o "-c listen_addresses='' -k $D" -w start >/dev/null 2>&1 \
  || { echo "PARK: pg_ctl start failed"; echo "RESULT: PARK"; exit 4; }
started=1
psql_c=(psql -h "$D" ${pg_user[@]+"${pg_user[@]}"} -d postgres -X -q -v ON_ERROR_STOP=1)

"${psql_c[@]}" >/dev/null <<'SQL' || { echo "RESULT: RED"; exit 1; }
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
SQL
for f in $(find "$tree/apps/wholesalelists/supabase/migrations" -maxdepth 1 -name '*.sql' | sort); do
  "${psql_c[@]}" -f "$f" >/dev/null || { echo "APPLY FAIL $(basename "$f")"; echo "RESULT: RED"; exit 1; }
done
"${psql_c[@]}" -c "create role wl_test login in role app_server" >/dev/null

export WL_TEST_DATABASE_URL="postgresql://wl_test@localhost/postgres?host=$D"
(cd "$tree/apps/wholesalelists" && pnpm exec vitest run integration)
rc=$?
[ "$rc" -eq 0 ] && { echo "RESULT: GREEN"; exit 0; }
echo "RESULT: RED"; exit 1
