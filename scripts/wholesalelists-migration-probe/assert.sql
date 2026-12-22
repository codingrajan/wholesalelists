-- SPDX-License-Identifier: Apache-2.0
-- Copyright 2026 Rajan Agarwal
-- wholesalelists migration-probe assertions.
--
-- The expected sets below are spec, not derived from the migration: the table list is
-- 04-architecture.md §4, the tenancy shape is 05-security-privacy.md §2 / D-040, and
-- the rulings are docs/wholesalelists/packets/S0.md. Each assertion prints exactly one row
--   NAME | PASS|FAIL | expected=[…] actual=[…]
-- with both lists enumerated in full (law 5). No assertion may raise: every object lookup
-- goes through the catalogs or to_regprocedure/to_regclass, so a missing object is a FAIL
-- row, never an error (run.sh treats any error as RED as well).
--
-- The assertion names are read by run.sh from the lines that start with two spaces and a
-- quoted upper-case name; keep that shape.

\set all_tables 'approval_rules,approver_tokens,audit_events,companies,held_orders,import_jobs,price_entries,price_lists,registration_requests,shops,volume_breaks'
\set shop_scoped 'approval_rules,companies,held_orders,import_jobs,price_entries,price_lists,registration_requests,volume_breaks'

-- TABLES: exactly the 04 §4 set exists in public.
with e as (select unnest(string_to_array(:'all_tables', ',')) n),
a as (select c.relname n from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'public' and c.relkind = 'r')
select
  'TABLES',
  case when (select string_agg(n, ',' order by n) from e) = (select string_agg(n, ',' order by n) from a)
       then 'PASS' else 'FAIL' end,
  'expected=[' || (select string_agg(n, ',' order by n) from e) || '] actual=[' ||
  coalesce((select string_agg(n, ',' order by n) from a), '') || ']';

-- SHOPS_UUID: shops.id is the uuid primary key (D-040 surrogate); shop_domain unique not null.
select
  'SHOPS_UUID',
  case when
    (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
      where a.attrelid = to_regclass('public.shops') and a.attname = 'id') = 'uuid'
    and exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = to_regclass('public.shops') and i.indisprimary and a.attname = 'id')
    and exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = to_regclass('public.shops') and i.indisunique and a.attname = 'shop_domain' and i.indnatts = 1)
    and coalesce((select a.attnotnull from pg_attribute a
      where a.attrelid = to_regclass('public.shops') and a.attname = 'shop_domain'), false)
  then 'PASS' else 'FAIL' end,
  'expected=[id uuid pk, shop_domain unique not null] actual=[id ' ||
  coalesce((select format_type(a.atttypid, a.atttypmod) from pg_attribute a
    where a.attrelid = to_regclass('public.shops') and a.attname = 'id'), 'absent') || ']';

-- SHOP_ID_UUID: every shop-scoped table has shop_id uuid not null referencing shops(id).
with e as (select unnest(string_to_array(:'shop_scoped', ',')) n),
a as (
  select c.relname n from pg_class c
  join pg_namespace s on s.oid = c.relnamespace and s.nspname = 'public'
  join pg_attribute at on at.attrelid = c.oid and at.attname = 'shop_id'
  where format_type(at.atttypid, at.atttypmod) = 'uuid' and at.attnotnull
    and exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'f'
                and k.confrelid = to_regclass('public.shops') and k.conkey = array[at.attnum])
)
select
  'SHOP_ID_UUID',
  case when (select string_agg(n, ',' order by n) from e) = coalesce((select string_agg(n, ',' order by n) from a where n in (select n from e)), '')
       then 'PASS' else 'FAIL' end,
  'expected=[' || (select string_agg(n, ',' order by n) from e) || '] actual=[' ||
  coalesce((select string_agg(n, ',' order by n) from a), '') || ']';

-- RLS: row level security enabled on every table.
with e as (select unnest(string_to_array(:'all_tables', ',')) n),
a as (select c.relname n from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity)
select
  'RLS',
  case when (select string_agg(n, ',' order by n) from e) = coalesce((select string_agg(n, ',' order by n) from a), '')
       then 'PASS' else 'FAIL' end,
  'expected=[' || (select string_agg(n, ',' order by n) from e) || '] actual=[' ||
  coalesce((select string_agg(n, ',' order by n) from a), '') || ']';

-- POLICY_SHAPE: every table except approver_tokens has at least one policy; every policy on
-- any table is for app_server only and its USING / WITH CHECK both read app.current_shop_id().
-- approver_tokens has none (05 §2: RPC-only).
with p as (
  select pol.polname, c.relname,
         array(select r.rolname from pg_roles r where r.oid = any(pol.polroles)) roles,
         coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') q,
         coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') w,
         pol.polcmd
  from pg_policy pol join pg_class c on c.oid = pol.polrelid
  join pg_namespace s on s.oid = c.relnamespace and s.nspname = 'public'
),
bad as (
  select relname || '.' || polname n from p
  where roles <> array['app_server']::name[]
     or (polcmd in ('r', 'd', '*', 'w') and q not like '%app.current_shop_id()%')
     or (polcmd in ('a', 'w', '*') and w not like '%app.current_shop_id()%' and q not like '%app.current_shop_id()%')
     or relname = 'approver_tokens'
),
uncovered as (
  select n from unnest(string_to_array(:'all_tables', ',')) n
  where n <> 'approver_tokens' and not exists (select 1 from p where p.relname = n)
)
select
  'POLICY_SHAPE',
  case when not exists (select 1 from bad) and not exists (select 1 from uncovered) then 'PASS' else 'FAIL' end,
  'expected=[no bad policies, no uncovered tables] actual=[bad:' ||
  coalesce((select string_agg(n, ',' order by n) from bad), '') || '; uncovered:' ||
  coalesce((select string_agg(n, ',' order by n) from uncovered), '') || ']';

-- APP_SERVER_ROLE: the role exists, is not a superuser and does not bypass RLS.
select
  'APP_SERVER_ROLE',
  case when exists (select 1 from pg_roles where rolname = 'app_server' and not rolsuper and not rolbypassrls)
       then 'PASS' else 'FAIL' end,
  'expected=[app_server, nosuperuser, nobypassrls] actual=[' ||
  coalesce((select 'super=' || rolsuper || ' bypassrls=' || rolbypassrls from pg_roles where rolname = 'app_server'), 'absent') || ']';

-- GUC_HELPER: app.current_shop_id() exists, returns uuid, is security definer with a pinned
-- search_path, and only app_server (not PUBLIC/anon/authenticated) may execute it.
select
  'GUC_HELPER',
  case when to_regprocedure('app.current_shop_id()') is not null
    and (select prosecdef and prorettype = 'uuid'::regtype
           and exists (select 1 from unnest(coalesce(proconfig, '{}')) x where x like 'search_path=%')
         from pg_proc where oid = to_regprocedure('app.current_shop_id()'))
    and (case when exists (select 1 from pg_roles where rolname = 'app_server')
              then has_function_privilege('app_server', 'app.current_shop_id()', 'execute')
                   and not has_function_privilege('anon', 'app.current_shop_id()', 'execute')
                   and not has_function_privilege('authenticated', 'app.current_shop_id()', 'execute')
              else false end)
  then 'PASS' else 'FAIL' end,
  'expected=[uuid, security definer, search_path pinned, execute=app_server only] actual=[' ||
  coalesce((select 'secdef=' || prosecdef || ' config=' || coalesce(array_to_string(proconfig, ';'), '')
            from pg_proc where oid = to_regprocedure('app.current_shop_id()')), 'absent') || ']';

-- NO_BROWSER_GRANTS: anon and authenticated hold no privilege on any table and no EXECUTE on any
-- function in public or app, and no USAGE on schema app.
with t as (
  select r.rolname || ':' || s.nspname || '.' || c.relname || ':' || p.priv n
  from pg_class c join pg_namespace s on s.oid = c.relnamespace and s.nspname in ('public', 'app')
  cross join (values ('anon'), ('authenticated')) r(rolname)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) p(priv)
  where c.relkind in ('r', 'v', 'm')
    and has_table_privilege(r.rolname, c.oid, p.priv)
),
f as (
  select r.rolname || ':' || pr.oid::regprocedure::text || ':execute' n
  from pg_proc pr join pg_namespace s on s.oid = pr.pronamespace and s.nspname in ('public', 'app')
  cross join (values ('anon'), ('authenticated')) r(rolname)
  where has_function_privilege(r.rolname, pr.oid, 'execute')
),
sch as (
  select r.rolname || ':schema app:usage' n from (values ('anon'), ('authenticated')) r(rolname)
  where to_regnamespace('app') is not null and has_schema_privilege(r.rolname, 'app', 'usage')
)
select
  'NO_BROWSER_GRANTS',
  case when not exists (select 1 from t) and not exists (select 1 from f) and not exists (select 1 from sch)
       then 'PASS' else 'FAIL' end,
  'expected=[] actual=[' || coalesce((select string_agg(n, ',' order by n) from (select n from t union all select n from f union all select n from sch) u), '') || ']';

-- DEFAULT_PRIVS: pg_default_acl grants nothing to anon or authenticated in public, so objects a
-- later migration creates do not arrive open.
with d as (
  select s.nspname || ':' || d.defaclobjtype::text || ':' || x n
  from pg_default_acl d join pg_namespace s on s.oid = d.defaclnamespace and s.nspname = 'public'
  cross join lateral unnest(d.defaclacl::text[]) x
  where x like 'anon=%' or x like 'authenticated=%'
)
select
  'DEFAULT_PRIVS',
  case when not exists (select 1 from d) then 'PASS' else 'FAIL' end,
  'expected=[] actual=[' || coalesce((select string_agg(n, ',' order by n) from d), '') || ']';

-- TOKENS_SEALED: app_server holds no table privilege on approver_tokens (RPC-only, 05 §2).
with t as (
  select p.priv n from (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
  where case when to_regclass('public.approver_tokens') is not null
                   and exists (select 1 from pg_roles where rolname = 'app_server')
              then has_table_privilege('app_server', 'public.approver_tokens', p.priv)
              else false end
)
select
  'TOKENS_SEALED',
  case when to_regclass('public.approver_tokens') is not null
         and exists (select 1 from pg_roles where rolname = 'app_server')
         and not exists (select 1 from t) then 'PASS' else 'FAIL' end,
  'expected=[] actual=[' || coalesce((select string_agg(n, ',' order by n) from t), '') ||
  case when exists (select 1 from pg_roles where rolname = 'app_server') then '' else ' (app_server absent)' end || ']';

-- AUDIT_APPEND_ONLY: nobody but the owner can update or delete audit_events (PUBLIC, anon,
-- authenticated, app_server, service_role all lack both), and no update/delete policy exists.
with r as (
  select x.rolname || ':' || p.priv n
  from (values ('anon'), ('authenticated'), ('app_server'), ('service_role')) x(rolname)
  cross join (values ('update'), ('delete')) p(priv)
  where case when to_regclass('public.audit_events') is not null
                   and exists (select 1 from pg_roles where rolname = x.rolname)
              then has_table_privilege(x.rolname, 'public.audit_events', p.priv)
              else false end
),
pol as (
  select polname n from pg_policy where polrelid = to_regclass('public.audit_events') and polcmd in ('w', 'd', '*')
)
select
  'AUDIT_APPEND_ONLY',
  case when to_regclass('public.audit_events') is not null
         and not exists (select 1 from r) and not exists (select 1 from pol) then 'PASS' else 'FAIL' end,
  'expected=[] actual=[' || coalesce((select string_agg(n, ',' order by n) from (select n from r union all select n from pol) u), '') || ']';

-- SEAL_PINNED: the audit hash-chain trigger exists on audit_events and its function pins
-- search_path to empty (the ims-desk D-043 hardening, WL-D-004).
select
  'SEAL_PINNED',
  case when exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                    where t.tgrelid = to_regclass('public.audit_events') and not t.tgisinternal
                      and p.proname = 'audit_events_seal'
                      and 'search_path=""' = any(coalesce(p.proconfig, '{}')))
       then 'PASS' else 'FAIL' end,
  'expected=[audit_events_seal trigger, search_path=""] actual=[' ||
  coalesce((select string_agg(p.proname || ' config=' || coalesce(array_to_string(p.proconfig, ';'), ''), ',')
            from pg_trigger t join pg_proc p on p.oid = t.tgfoid
            where t.tgrelid = to_regclass('public.audit_events') and not t.tgisinternal), '') || ']';

-- APP_FUNCTIONS_PINNED (S3): every function in schema app is security definer, pins search_path,
-- and is executable by app_server but not by PUBLIC, anon or authenticated. The expected set is
-- spec (packet S3): the GUC helper, the audit trigger function, and the two shop RPCs.
\set app_functions 'audit_price_change,current_shop_id,install_shop,shop_id_for'
with e as (select unnest(string_to_array(:'app_functions', ',')) n),
f as (
  select p.proname n, p.oid, p.prosecdef, p.proconfig, p.prorettype
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace and s.nspname = 'app'
),
bad as (
  select f.n from f
  where not f.prosecdef
     or not exists (select 1 from unnest(coalesce(f.proconfig, '{}')) x where x like 'search_path=%')
     or (case when exists (select 1 from pg_roles where rolname = 'app_server')
              then (f.prorettype <> 'trigger'::regtype and not has_function_privilege('app_server', f.oid, 'execute'))
              else true end)
     or exists (select 1 from pg_proc p2 where p2.oid = f.oid
                and array_to_string(coalesce(p2.proacl::text[], '{}'), ',') ~ '(^|,)=X')
)
select
  'APP_FUNCTIONS_PINNED',
  case when (select string_agg(n, ',' order by n) from e) = coalesce((select string_agg(n, ',' order by n) from f), '')
         and not exists (select 1 from bad) then 'PASS' else 'FAIL' end,
  'expected=[' || (select string_agg(n, ',' order by n) from e) || '] actual=[' ||
  coalesce((select string_agg(n, ',' order by n) from f), '') || '; bad:' ||
  coalesce((select string_agg(n, ',' order by n) from bad), '') || ']';

-- AUDIT_TRIGGERS (S3, WL-D-008): price_lists and price_entries (insert/update/delete) and
-- companies (update) carry an AFTER row trigger calling app.audit_price_change().
with e as (select unnest(array['companies:U', 'price_entries:IUD', 'price_lists:IUD']) n),
a as (
  select c.relname || ':' ||
         (case when t.tgtype & 4 > 0 then 'I' else '' end) ||
         (case when t.tgtype & 16 > 0 then 'U' else '' end) ||
         (case when t.tgtype & 8 > 0 then 'D' else '' end) n
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_proc p on p.oid = t.tgfoid
  join pg_namespace s on s.oid = p.pronamespace
  where not t.tgisinternal and s.nspname = 'app' and p.proname = 'audit_price_change'
    and t.tgtype & 1 = 1          -- FOR EACH ROW
    and t.tgtype & 2 = 0          -- AFTER
)
select
  'AUDIT_TRIGGERS',
  case when (select string_agg(n, ',' order by n) from e) = coalesce((select string_agg(n, ',' order by n) from a), '')
       then 'PASS' else 'FAIL' end,
  'expected=[' || (select string_agg(n, ',' order by n) from e) || '] actual=[' ||
  coalesce((select string_agg(n, ',' order by n) from a), '') || ']';
