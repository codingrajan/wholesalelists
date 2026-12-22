-- SPDX-License-Identifier: Apache-2.0
-- Copyright 2026 Rajan Agarwal
-- wholesalelists 0001 — schema (04-architecture.md §4), tenancy (05-security-privacy.md §2, D-040),
-- kernel audit log (docs/shared/kernel-approvals.md §4, frozen). Probe:
-- scripts/wholesalelists-migration-probe (red on the tables-only state at 4c750dc,
-- docs/agents/runs/wholesalelists-migration-probe/2026-09-26-4c750dc-wholesalelists-s0-red.md).
--
-- Tenancy is server-mediated (D-040): browsers never hold a Supabase credential. The app server
-- connects as `app_server` (RLS enforced, never the service role), sets the shop once per
-- transaction with set_config('app.shop_id', <shops.id>, true), and every policy reads it back
-- through app.current_shop_id(). Unset → null → every policy fails closed.
--
-- `app_server` is created NOLOGIN here. The deploy grants LOGIN and a password out of band
-- (06-ops-runbook keys: never in the repo); until then nothing can connect as it.

-- ============================================================================
-- 0. Extensions and default privileges
-- ============================================================================

-- pgcrypto lives in `extensions` on every Supabase project; on a bare cluster this creates it
-- there. The audit seal names it `extensions.digest` so its search_path can be pinned empty.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Supabase ships default privileges granting every new object in `public` to anon and
-- authenticated. Take them back before anything is created (the ims-desk D-043 pattern), so
-- neither this file nor a later migration creates an object the browser roles can reach.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public;

-- ============================================================================
-- 1. The app_server role and the shop GUC helper (05 §2)
-- ============================================================================

do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'app_server') then
    create role app_server nologin nosuperuser nobypassrls;
  end if;
end
$$;

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to app_server;
grant usage on schema public to app_server;

create function app.current_shop_id() returns uuid
language sql security definer stable
set search_path = ''
as $$
  select nullif(pg_catalog.current_setting('app.shop_id', true), '')::uuid
$$;
revoke all on function app.current_shop_id() from public;
grant execute on function app.current_shop_id() to app_server;

-- ============================================================================
-- 2. Tables (04 §4). Children carry shop_id and reference their parent by (id, shop_id), so a
--    row can never point across shops even through a guessed uuid.
-- ============================================================================

create table shops (
  id               uuid primary key default gen_random_uuid(),
  shop_domain      text not null unique,
  access_token_ref text,
  plan             text,
  settings         jsonb not null default '{}',
  installed_at     timestamptz not null default now(),
  uninstalled_at   timestamptz
);

create table price_lists (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references shops (id) on delete cascade,
  name           text not null,
  effective_from date,
  updated_at     timestamptz not null default now(),
  unique (id, shop_id)
);

create table price_entries (
  id            uuid primary key default gen_random_uuid(),
  shop_id       uuid not null references shops (id) on delete cascade,
  list_id       uuid not null,
  variant_id    text not null,
  sku           text,
  kind          text not null check (kind in ('fixed', 'pct')),
  value         numeric not null,
  min_qty       int not null default 1 check (min_qty >= 1),
  qty_increment int not null default 1 check (qty_increment >= 1),
  foreign key (list_id, shop_id) references price_lists (id, shop_id) on delete cascade,
  unique (list_id, variant_id)
);

create table companies (
  id                 uuid primary key default gen_random_uuid(),
  shop_id            uuid not null references shops (id) on delete cascade,
  shopify_company_id text,
  name               text not null,
  list_id            uuid,
  min_order_value    numeric,
  approval_hold      boolean not null default false,
  registration_state text not null default 'active'
                     check (registration_state in ('pending', 'active', 'rejected')),
  foreign key (list_id, shop_id) references price_lists (id, shop_id),
  unique (id, shop_id),
  unique (shop_id, shopify_company_id)
);

create table volume_breaks (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references shops (id) on delete cascade,
  scope      jsonb not null,
  rows       jsonb not null,
  assignment jsonb not null default '{}'
);

create table approval_rules (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references shops (id) on delete cascade,
  company_id uuid not null,
  currency   text not null,
  thresholds jsonb not null default '[]',
  steps      jsonb not null default '[]',
  foreign key (company_id, shop_id) references companies (id, shop_id) on delete cascade
);

create table held_orders (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references shops (id) on delete cascade,
  draft_order_id  text not null,
  company_id      uuid not null,
  po_number       text,
  chain_state     jsonb not null default '{}',
  totals_snapshot jsonb not null default '{}',
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  foreign key (company_id, shop_id) references companies (id, shop_id) on delete cascade,
  unique (shop_id, draft_order_id)
);

create table approver_tokens (
  id            uuid primary key default gen_random_uuid(),
  held_order_id uuid not null references held_orders (id) on delete cascade,
  step          int not null,
  email         text not null,
  token_hash    text not null unique,
  used_at       timestamptz,
  expires_at    timestamptz not null
);

create table registration_requests (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references shops (id) on delete cascade,
  payload    jsonb not null,
  state      text not null default 'pending' check (state in ('pending', 'approved', 'rejected')),
  decided_by text,
  note       text
);

create table import_jobs (
  id            uuid primary key default gen_random_uuid(),
  shop_id       uuid not null references shops (id) on delete cascade,
  list_id       uuid not null,
  mode          text not null check (mode in ('merge', 'replace')),
  counts        jsonb not null default '{}',
  error_csv_ref text,
  foreign key (list_id, shop_id) references price_lists (id, shop_id) on delete cascade
);

-- ============================================================================
-- 3. audit_events — kernel doc §4 VERBATIM (frozen; probe KERNEL diffs it). tenant_id = shops.id,
--    subject_id = the price list / company / held order (D-040). No FK on tenant_id: the block is
--    frozen; the uninstall cascade deletes by tenant_id explicitly (05 §4, S14).
-- ============================================================================

create table audit_events (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  subject_id    uuid not null,
  version_id    uuid,                    -- null for subject-level events (e.g. released flag)
  seq           bigint not null,         -- per-subject monotonic, assigned in trigger
  action        text not null,           -- 'submit' | 'approve' | 'reject' | 'return' | 'delegate' | 'deem' | 'release' | 'export' | product-namespaced extras
  from_state    text,
  to_state      text,
  actor_kind    text not null,           -- 'authenticated' | 'named_external' | 'system'
  actor_id      uuid,                    -- auth user id when authenticated
  actor_name    text not null,           -- snapshot at event time, never joined
  actor_email   text,
  actor_ip      inet,
  actor_ua      text,
  reason        text,                    -- required for reject/return (product validates)
  content_hash  text,                    -- sha256 of the version content being decided, when applicable
  meta          jsonb not null default '{}',
  prev_hash     text not null,           -- hash of previous event for this subject ('genesis' for seq 1)
  this_hash     text not null,           -- sha256(prev_hash || canonical_json(event fields))
  created_at    timestamptz not null default now()
);
create unique index on audit_events (subject_id, seq);
create index audit_events_tenant_id_idx on audit_events (tenant_id);

-- Belt-and-braces per kernel doc §4: append-only by RLS (no update/delete policy) AND by grant.
-- Supabase's default privileges grant every new table to service_role explicitly, which a revoke
-- from PUBLIC does not reach, so the service role is named too (the probe's AUDIT_APPEND_ONLY
-- caught this). The 05 §4 uninstall/redact cascade deletes audit rows through an owner-run
-- security-definer RPC (S14), never through a table grant.
revoke update, delete on audit_events from public;
revoke update, delete, truncate on audit_events from anon, authenticated, service_role;

-- Hash-chain seal, byte-for-byte the ims-desk function (WL-D-004): one canonical form across
-- products until packages/kernel-approvals' store layer owns it. Whatever seq/prev_hash/
-- this_hash the caller sends is discarded. search_path pinned empty, every reference qualified.
create function audit_events_seal() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  last_seq  bigint;
  last_hash text;
  canonical text;
begin
  select seq, this_hash into last_seq, last_hash
    from public.audit_events
   where subject_id = new.subject_id
   order by seq desc
   limit 1;

  new.seq := coalesce(last_seq, 0) + 1;
  new.prev_hash := coalesce(last_hash, 'genesis');

  canonical :=
    coalesce(new.tenant_id::text, '') || '|' ||
    coalesce(new.subject_id::text, '') || '|' ||
    coalesce(new.version_id::text, '') || '|' ||
    new.seq::text || '|' ||
    new.action || '|' ||
    coalesce(new.from_state, '') || '|' ||
    coalesce(new.to_state, '') || '|' ||
    new.actor_kind || '|' ||
    coalesce(new.actor_id::text, '') || '|' ||
    new.actor_name || '|' ||
    coalesce(new.actor_email, '') || '|' ||
    coalesce(new.actor_ip::text, '') || '|' ||
    coalesce(new.actor_ua, '') || '|' ||
    coalesce(new.reason, '') || '|' ||
    coalesce(new.content_hash, '') || '|' ||
    coalesce(new.meta::text, '{}') || '|' ||
    new.prev_hash;

  new.this_hash := encode(extensions.digest(canonical, 'sha256'), 'hex');
  new.created_at := now();

  return new;
end;
$$;
revoke all on function audit_events_seal() from public;

create trigger audit_events_seal_trigger
  before insert on audit_events
  for each row execute function audit_events_seal();

-- ============================================================================
-- 4. Row level security — one policy shape, no exceptions (05 §2)
-- ============================================================================

alter table shops                 enable row level security;
alter table price_lists           enable row level security;
alter table price_entries         enable row level security;
alter table companies             enable row level security;
alter table volume_breaks         enable row level security;
alter table approval_rules        enable row level security;
alter table held_orders           enable row level security;
alter table approver_tokens       enable row level security;
alter table registration_requests enable row level security;
alter table import_jobs           enable row level security;
alter table audit_events          enable row level security;

-- shops: the app server reads and updates its own row; the row is created by the OAuth callback
-- (service role), never by app_server.
create policy shops_own_select on shops for select to app_server
  using (id = app.current_shop_id());
create policy shops_own_update on shops for update to app_server
  using (id = app.current_shop_id()) with check (id = app.current_shop_id());

create policy price_lists_shop on price_lists for all to app_server
  using (shop_id = app.current_shop_id()) with check (shop_id = app.current_shop_id());
create policy price_entries_shop on price_entries for all to app_server
  using (shop_id = app.current_shop_id()) with check (shop_id = app.current_shop_id());
create policy companies_shop on companies for all to app_server
  using (shop_id = app.current_shop_id()) with check (shop_id = app.current_shop_id());
create policy volume_breaks_shop on volume_breaks for all to app_server
  using (shop_id = app.current_shop_id()) with check (shop_id = app.current_shop_id());
create policy approval_rules_shop on approval_rules for all to app_server
  using (shop_id = app.current_shop_id()) with check (shop_id = app.current_shop_id());
create policy held_orders_shop on held_orders for all to app_server
  using (shop_id = app.current_shop_id()) with check (shop_id = app.current_shop_id());
create policy registration_requests_shop on registration_requests for all to app_server
  using (shop_id = app.current_shop_id()) with check (shop_id = app.current_shop_id());
create policy import_jobs_shop on import_jobs for all to app_server
  using (shop_id = app.current_shop_id()) with check (shop_id = app.current_shop_id());

-- audit_events: read by tenant only. No insert/update/delete policy: events are written by
-- security-definer RPCs (from S3 on), which the seal chains.
create policy audit_events_tenant_select on audit_events for select to app_server
  using (tenant_id = app.current_shop_id());

-- approver_tokens: RLS on, no policy, no grant — reachable only through the S9 token RPC.

-- ============================================================================
-- 5. Grants. Revoke first (second belt behind section 0), then grant app_server exactly what
--    its policies cover. anon and authenticated get nothing.
-- ============================================================================

revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;

grant select, update on shops to app_server;
grant select, insert, update, delete on
  price_lists, price_entries, companies, volume_breaks, approval_rules, held_orders,
  registration_requests, import_jobs
  to app_server;
grant select on audit_events to app_server;
