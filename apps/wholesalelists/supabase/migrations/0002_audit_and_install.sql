-- SPDX-License-Identifier: Apache-2.0
-- Copyright 2026 Rajan Agarwal
-- wholesalelists 0002 — price changes are audited in the database (WL-D-008); shop registration and
-- lookup RPCs for the app_server login (WL-D-009). Probe: scripts/wholesalelists-migration-probe
-- (red at 82d2f4e: docs/agents/runs/wholesalelists-migration-probe/2026-09-26-82d2f4e-wholesalelists-s3-red.md).

-- ============================================================================
-- 1. Audit trigger (01 F1: "price changes are kernel-audited events"; 05 §3)
--
-- An AFTER row trigger, so no code path — admin route, CSV import, a future RPC — can change a price
-- without a row in audit_events. The actor is a snapshot taken from the request: the server sets
-- app.actor_name / app.actor_email per transaction (app/db.server.ts withShop). A change with no actor
-- is refused, never recorded as "unknown". Security definer because app_server holds no INSERT on
-- audit_events (0001 §5); search_path pinned empty, every reference qualified. The seal (0001)
-- assigns seq and the hash chain.
--
-- subject_id: the list for list and entry events (one chain per price list — what a merchant asks
-- "who changed this list"), the company for assignment events.
-- ============================================================================

create function app.audit_price_change() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor   text := nullif(pg_catalog.current_setting('app.actor_name', true), '');
  v_email   text := nullif(pg_catalog.current_setting('app.actor_email', true), '');
  v_kind    text := coalesce(nullif(pg_catalog.current_setting('app.actor_kind', true), ''), 'authenticated');
  v_tenant  uuid;
  v_subject uuid;
  v_action  text;
  v_meta    jsonb;
begin
  if tg_op = 'UPDATE' and new is not distinct from old then
    return null;
  end if;

  if tg_table_name = 'price_lists' then
    v_tenant  := coalesce(new.shop_id, old.shop_id);
    v_subject := coalesce(new.id, old.id);
    v_action  := case tg_op when 'INSERT' then 'wl:price_list.create'
                            when 'UPDATE' then 'wl:price_list.update'
                            else 'wl:price_list.delete' end;
    v_meta := pg_catalog.jsonb_build_object(
      'old', case when tg_op = 'INSERT' then null
                  else pg_catalog.jsonb_build_object('name', old.name, 'effective_from', old.effective_from) end,
      'new', case when tg_op = 'DELETE' then null
                  else pg_catalog.jsonb_build_object('name', new.name, 'effective_from', new.effective_from) end);

  elsif tg_table_name = 'price_entries' then
    v_tenant  := coalesce(new.shop_id, old.shop_id);
    v_subject := coalesce(new.list_id, old.list_id);
    v_action  := case when tg_op = 'DELETE' then 'wl:price_entry.delete' else 'wl:price_entry.set' end;
    v_meta := pg_catalog.jsonb_build_object(
      'variant_id', coalesce(new.variant_id, old.variant_id),
      'sku', coalesce(new.sku, old.sku),
      'old', case when tg_op = 'INSERT' then null
                  else pg_catalog.jsonb_build_object('kind', old.kind, 'value', old.value,
                         'min_qty', old.min_qty, 'qty_increment', old.qty_increment) end,
      'new', case when tg_op = 'DELETE' then null
                  else pg_catalog.jsonb_build_object('kind', new.kind, 'value', new.value,
                         'min_qty', new.min_qty, 'qty_increment', new.qty_increment) end);

  elsif tg_table_name = 'companies' then
    -- Only a list assignment is a price event; the trigger is declared `update of list_id`.
    if new.list_id is not distinct from old.list_id then
      return null;
    end if;
    v_tenant  := new.shop_id;
    v_subject := new.id;
    v_action  := 'wl:company.assign_list';
    v_meta := pg_catalog.jsonb_build_object('from_list', old.list_id, 'to_list', new.list_id);

  else
    raise exception 'audit_price_change attached to unexpected table %', tg_table_name;
  end if;

  if v_actor is null then
    raise exception 'wholesalelists: % on % needs an actor (app.actor_name unset)', v_action, tg_table_name;
  end if;
  -- Merchant staff are 'authenticated' (Shopify session; actor_id stays null — there are no Supabase
  -- Auth users in this product, 05 §5). The S14 retention/redact routine sets 'system'.
  if v_kind not in ('authenticated', 'system') then
    raise exception 'wholesalelists: unknown app.actor_kind %', v_kind;
  end if;

  insert into public.audit_events
    (tenant_id, subject_id, action, actor_kind, actor_name, actor_email, meta, prev_hash, this_hash)
  values
    (v_tenant, v_subject, v_action, v_kind, v_actor, v_email, v_meta, '', '');

  return null;
end;
$$;
revoke all on function app.audit_price_change() from public;

create trigger price_lists_audit
  after insert or update or delete on price_lists
  for each row execute function app.audit_price_change();

create trigger price_entries_audit
  after insert or update or delete on price_entries
  for each row execute function app.audit_price_change();

create trigger companies_list_audit
  after update of list_id on companies
  for each row execute function app.audit_price_change();

-- TRUNCATE skips row triggers. 0001 never granted it to app_server; revoked by name so no later
-- grant can reopen an unaudited path silently (roles 5+6 consult).
revoke truncate on price_lists, price_entries, companies from app_server;

-- FOR S14 (uninstall hard delete / shop/redact, 05 §4) — two hazards this trigger creates:
--  1. the shops cascade fires these triggers on every cascaded list and entry, and they refuse to run
--     without an actor: the routine must set app.actor_kind = 'system' and app.actor_name first;
--  2. those cascade events are new audit_events rows for the tenant being erased, so the explicit
--     `delete from audit_events where tenant_id = …` must run AFTER the shops cascade, and the probe
--     must assert zero rows for that tenant afterwards.

-- ============================================================================
-- 2. Shop RPCs (WL-D-009). The server's only database login is app_server (WL-D-005), and RLS on
--    shops needs the shop's id before it can see the row — so resolving a Shopify domain to shops.id,
--    and registering a shop at OAuth, go through these two definer functions. The domain comes from a
--    Shopify-verified session, never from a browser.
-- ============================================================================

create function app.install_shop(p_domain text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_domain is null or p_domain !~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$' then
    raise exception 'not a myshopify.com domain: %', p_domain using errcode = 'invalid_parameter_value';
  end if;
  insert into public.shops (shop_domain) values (p_domain)
  on conflict (shop_domain) do update set uninstalled_at = null
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function app.install_shop(text) from public;
grant execute on function app.install_shop(text) to app_server;

create function app.shop_id_for(p_domain text) returns uuid
language sql
security definer
stable
set search_path = ''
as $$
  select id from public.shops
   where p_domain ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$' and shop_domain = p_domain
$$;
revoke all on function app.shop_id_for(text) from public;
grant execute on function app.shop_id_for(text) to app_server;
