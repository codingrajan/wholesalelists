#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Rajan Agarwal
# scripts/wholesalelists-migration-probe/run.sh <tree> [migrations-dir]
#
# The wholesalelists counterpart of scripts/migration-probe (which is ims-desk-bound and
# integration-owned). Applies every *.sql in <migrations-dir> (default
# <tree>/apps/wholesalelists/supabase/migrations) in lexical order to a throwaway PostgreSQL
# cluster reached only over its own unix socket, runs assert.sql, checks the audit_events DDL
# against the frozen kernel block, then runs <tree>/apps/wholesalelists/supabase/tests/*.sql
# against the same cluster. Never touches a host server. Prints one line per assertion and
# ends with RESULT: GREEN|RED|PARK (exit 0|1|4).
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

tree="${1:-}"
if [ -z "$tree" ]; then
  echo "usage: run.sh <tree> [migrations-dir]" >&2
  exit 2
fi
mig_dir="${2:-$tree/apps/wholesalelists/supabase/migrations}"
if [ ! -d "$mig_dir" ]; then
  echo "REFUSED migrations dir not found: $mig_dir" >&2
  exit 2
fi

migration_files=()
while IFS= read -r f; do migration_files+=("$f"); done < <(find "$mig_dir" -maxdepth 1 -type f -name '*.sql' | sort)
if [ "${#migration_files[@]}" -eq 0 ]; then
  echo "REFUSED no *.sql files in $mig_dir" >&2
  exit 2
fi
echo "MIGRATIONS $(printf '%s\n' "${migration_files[@]}" | xargs -n1 basename | paste -sd, -)"

if ! command -v initdb >/dev/null 2>&1; then
  echo "PARK: initdb absent"
  echo "RESULT: PARK"
  exit 4
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/wl-probe.XXXXXX")"
migration="$work/concat.sql"
for f in "${migration_files[@]}"; do cat "$f" >> "$migration"; echo "" >> "$migration"; done

# initdb refuses to run as root (the cloud session host runs as root; CI and the Mac do not). As
# root, the server binaries run as the unprivileged `postgres` user and psql connects as that
# superuser; otherwise everything runs as the caller, as scripts/migration-probe does. Socket
# paths must stay under 103 bytes, so the cluster never lives in a deep TMPDIR.
if [ "$(id -u)" -eq 0 ]; then
  as_pg=(runuser -u postgres --)
  pg_user=(-U postgres)
  D="/tmp/wlpg-$$"
  PREFIX="/tmp/wlpg-"
  echo "HOST root: server runs as postgres"
else
  as_pg=()
  pg_user=()
  D="$HOME/.cache/newideas/wlpg-$$"
  PREFIX="$HOME/.cache/newideas/wlpg-"
  mkdir -p "$HOME/.cache/newideas"
fi
cluster_started=0
cleanup() {
  case "$D" in "$PREFIX"*) ;; *) echo "REFUSED unsafe cluster dir" >&2; exit 5 ;; esac
  if [ "$cluster_started" -eq 1 ]; then ${as_pg[@]+"${as_pg[@]}"} pg_ctl -D "$D" stop -m fast >/dev/null 2>&1 || true; fi
  rm -rf "$D" "$work"
}
trap cleanup EXIT

if ! LC_ALL=C ${as_pg[@]+"${as_pg[@]}"} initdb -D "$D" >/dev/null 2>&1; then echo "PARK: initdb failed"; echo "RESULT: PARK"; exit 4; fi
if ! LC_ALL=C ${as_pg[@]+"${as_pg[@]}"} pg_ctl -D "$D" -o "-c listen_addresses='' -k $D" -w start >/dev/null 2>&1; then
  echo "PARK: pg_ctl start failed"; echo "RESULT: PARK"; exit 4
fi
cluster_started=1
psql_c=(psql -h "$D" ${pg_user[@]+"${pg_user[@]}"} -d postgres -X)

# Supabase stub: the API roles and the default privileges Supabase ships for the migration role
# in `public` (every new object arrives granted to anon/authenticated/service_role), so
# DEFAULT_PRIVS and NO_BROWSER_GRANTS are tested against the real starting state. service_role
# bypasses RLS on Supabase; the stub reproduces that.
"${psql_c[@]}" -v ON_ERROR_STOP=1 -q >/dev/null 2>&1 <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text);
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
SQL

fail=0
"${psql_c[@]}" -v ON_ERROR_STOP=1 -q -f "$migration" >"$work/apply.log" 2>&1
apply_rc=$?
echo "APPLY rc=$apply_rc"
sed 's/^/  /' "$work/apply.log"
[ "$apply_rc" -ne 0 ] && fail=1

"${psql_c[@]}" -A -t -F' | ' -f "$SCRIPT_DIR/assert.sql" >"$work/assert.log" 2>&1
assert_rc=$?
cat "$work/assert.log"
[ "$assert_rc" -ne 0 ] && fail=1
grep -qE '^[A-Z_]+ \| FAIL \|' "$work/assert.log" && fail=1
# An assertion that errors prints no FAIL row; psql -f still exits 0. Treat any error as RED, and
# require every assertion assert.sql names to have printed a row.
grep -qE '(^psql:|ERROR)' "$work/assert.log" && { echo "ASSERT_ERRORS | FAIL | assert.sql raised an error (above)"; fail=1; }
for a in $(grep -oE "^  '[A-Z_]+'" "$SCRIPT_DIR/assert.sql" | tr -d "' "); do
  grep -qE "^$a \| (PASS|FAIL) \|" "$work/assert.log" || { echo "$a | FAIL | printed no row"; fail=1; }
done

# KERNEL: audit_events DDL, whitespace-normalised, vs the frozen block in the kernel doc.
extract_block() {
  awk '/^create table audit_events \(/ { on=1 } on==1 { print } on==1 && /^create unique index on audit_events \(subject_id, seq\);/ { on=0 }' "$1"
}
normalise() { sed -E 's/[[:space:]]+/ /g; s/^ +//; s/ +$//' | sed '/^$/d'; }
extract_block "$migration" | normalise > "$work/mig.kernel"
extract_block "$tree/docs/shared/kernel-approvals.md" | normalise > "$work/doc.kernel"
: > "$work/kernel.diff"
if [ -s "$work/mig.kernel" ] && diff -u "$work/doc.kernel" "$work/mig.kernel" >"$work/kernel.diff"; then
  echo "KERNEL | PASS | audit_events block matches docs/shared/kernel-approvals.md §4"
else
  echo "KERNEL | FAIL | audit_events block differs from or is absent against the frozen kernel doc"
  sed 's/^/  /' "$work/kernel.diff"
  fail=1
fi

# SQL tests: each file runs in its own transaction and raises on the first broken expectation.
tests_dir="$tree/apps/wholesalelists/supabase/tests"
if [ "$apply_rc" -eq 0 ] && [ -d "$tests_dir" ]; then
  while IFS= read -r f; do
    "${psql_c[@]}" -q -t -A -v ON_ERROR_STOP=1 -f "$f" >"$work/t.log" 2>&1
    t_rc=$?
    n="$(grep -c 'NOTICE:  PASS ' "$work/t.log" || true)"
    if [ "$t_rc" -eq 0 ]; then
      echo "SQLTEST $(basename "$f") PASS rc=$t_rc checks=$n"
    else
      echo "SQLTEST $(basename "$f") FAIL rc=$t_rc checks_passed_before_failure=$n"
      grep -E 'ERROR' "$work/t.log" | head -n 5 | sed 's/^/  /'
      fail=1
    fi
  done < <(find "$tests_dir" -maxdepth 1 -type f -name '*.sql' | sort)
else
  echo "SQLTEST not run (apply_rc=$apply_rc, tests_dir present: $([ -d "$tests_dir" ] && echo yes || echo no))"
  fail=1
fi

echo ""
bash "$SCRIPT_DIR/../lib/conditions.sh" "$tree"
if [ "$fail" -ne 0 ]; then echo "RESULT: RED"; exit 1; fi
echo "RESULT: GREEN"
exit 0
