-- SPDX-License-Identifier: Apache-2.0
-- Copyright 2026 Rajan Agarwal
-- Store-isolation proof suite (05-security-privacy.md §2 "store-A-cannot-read-store-B").
-- Run by scripts/wholesalelists-migration-probe/run.sh after the migration; one transaction,
-- rolled back. Every check prints `NOTICE:  PASS <name>` or raises, which fails the file.

begin;

-- Seed two shops and one row per shop in every shop-scoped table, as the owner (the service role
-- path: OAuth callback / webhooks), which is not subject to RLS.
-- Price-list writes are audited and need an actor (0002, WL-D-008).
select set_config('app.actor_name', 'Seed', true);

insert into shops (id, shop_domain) values
  ('00000000-0000-0000-0000-00000000000a', 'a-store.myshopify.com'),
  ('00000000-0000-0000-0000-00000000000b', 'b-store.myshopify.com');

do $$
declare s uuid; tag text; l uuid; c uuid; h uuid;
begin
  foreach tag in array array['a', 'b'] loop
    s := ('00000000-0000-0000-0000-00000000000' || tag)::uuid;
    insert into price_lists (shop_id, name) values (s, 'List ' || tag) returning id into l;
    insert into price_entries (shop_id, list_id, variant_id, kind, value)
      values (s, l, 'gid://shopify/ProductVariant/1', 'pct', 35);
    insert into companies (shop_id, name, list_id) values (s, 'Co ' || tag, l) returning id into c;
    insert into volume_breaks (shop_id, scope, rows) values (s, '{}', '[]');
    insert into approval_rules (shop_id, company_id, currency) values (s, c, 'INR');
    insert into held_orders (shop_id, draft_order_id, company_id)
      values (s, 'gid://shopify/DraftOrder/' || tag, c) returning id into h;
    insert into approver_tokens (held_order_id, step, email, token_hash, expires_at)
      values (h, 1, 'approver@' || tag || '.example', 'hash-' || tag, now() + interval '7 days');
    insert into registration_requests (shop_id, payload) values (s, '{}');
    insert into import_jobs (shop_id, list_id, mode) values (s, l, 'merge');
    insert into audit_events (tenant_id, subject_id, action, actor_kind, actor_name, prev_hash, this_hash)
      values (s, l, 'wl:price_list.create', 'authenticated', 'Seed', '', '');
  end loop;
end $$;

set local role app_server;

-- 1. Shop A sees exactly its own row in every shop-scoped table, shops and audit_events included.
select set_config('app.shop_id', '00000000-0000-0000-0000-00000000000a', true);
do $$
declare t text; n int; mine int;
begin
  foreach t in array array['price_lists', 'price_entries', 'companies', 'volume_breaks',
    'approval_rules', 'held_orders', 'registration_requests', 'import_jobs'] loop
    execute format('select count(*), count(*) filter (where shop_id = %L) from public.%I',
      '00000000-0000-0000-0000-00000000000a', t) into n, mine;
    if n <> 1 or mine <> 1 then
      raise exception 'FAIL read_isolation %: saw % rows, % of them shop A', t, n, mine;
    end if;
    raise notice 'PASS read_isolation %', t;
  end loop;
  select count(*) into n from public.shops;
  if n <> 1 then raise exception 'FAIL read_isolation shops: saw % rows', n; end if;
  raise notice 'PASS read_isolation shops';
  select count(*) into n from public.audit_events
    where tenant_id = '00000000-0000-0000-0000-00000000000a';
  select count(*) into mine from public.audit_events;
  -- Seeding writes audit rows for both shops (0002 triggers); A must see only its own, and some.
  if n = 0 or n <> mine then raise exception 'FAIL read_isolation audit_events: % own of % visible', n, mine; end if;
  raise notice 'PASS read_isolation audit_events';
end $$;

-- 2. Shop A cannot write into shop B: inserts carrying B's shop_id are rejected by WITH CHECK;
--    updates and deletes aimed at B's rows touch nothing.
do $$
declare b constant uuid := '00000000-0000-0000-0000-00000000000b';
declare t text; n int; stmt text;
begin
  foreach stmt in array array[
    format('insert into public.price_lists (shop_id, name) values (%L, %L)', b, 'x'),
    format('insert into public.volume_breaks (shop_id, scope, rows) values (%L, %L, %L)', b, '{}', '[]'),
    format('insert into public.registration_requests (shop_id, payload) values (%L, %L)', b, '{}')
  ] loop
    begin
      execute stmt;
      raise exception 'FAIL write_isolation insert into shop B succeeded: %', stmt;
    exception when insufficient_privilege then
      raise notice 'PASS write_isolation %', split_part(stmt, ' (', 1);
    end;
  end loop;
  foreach t in array array['price_lists', 'price_entries', 'companies', 'volume_breaks',
    'approval_rules', 'held_orders', 'registration_requests', 'import_jobs'] loop
    execute format('update public.%I set shop_id = shop_id where shop_id = %L', t, b);
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL write_isolation update % touched % shop-B rows', t, n; end if;
    execute format('delete from public.%I where shop_id = %L', t, b);
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL write_isolation delete % removed % shop-B rows', t, n; end if;
    raise notice 'PASS write_isolation update/delete %', t;
  end loop;
end $$;

-- 3. A shop-A row cannot point at shop B's list (composite foreign keys).
do $$
declare bl uuid;
begin
  -- B's list id is invisible to app_server under RLS; look it up as the owner, then act as
  -- app_server again (an attacker who guessed the uuid is the case this stands over).
  reset role;
  select id into bl from public.price_lists where shop_id = '00000000-0000-0000-0000-00000000000b';
  set local role app_server;
  begin
    insert into public.price_entries (shop_id, list_id, variant_id, kind, value)
      values ('00000000-0000-0000-0000-00000000000a', bl, 'gid://shopify/ProductVariant/2', 'fixed', 1);
    raise exception 'FAIL cross_shop_reference price_entries accepted shop B list';
  exception when foreign_key_violation then
    raise notice 'PASS cross_shop_reference price_entries';
  end;
end $$;

-- 4. approver_tokens is not reachable by table access at all (RPC-only).
do $$
declare n int;
begin
  begin
    select count(*) into n from public.approver_tokens;
    raise exception 'FAIL tokens_sealed select returned % rows', n;
  exception when insufficient_privilege then
    raise notice 'PASS tokens_sealed select';
  end;
end $$;

-- 5. audit_events is append-only for app_server: no update, no delete.
do $$
begin
  begin
    update public.audit_events set reason = 'x';
    raise exception 'FAIL audit_append_only update succeeded';
  exception when insufficient_privilege then
    raise notice 'PASS audit_append_only update';
  end;
  begin
    delete from public.audit_events;
    raise exception 'FAIL audit_append_only delete succeeded';
  exception when insufficient_privilege then
    raise notice 'PASS audit_append_only delete';
  end;
end $$;

-- 6. Fail closed: with the GUC unset (empty), every table returns zero rows.
select set_config('app.shop_id', '', true);
do $$
declare t text; n int;
begin
  foreach t in array array['shops', 'price_lists', 'price_entries', 'companies', 'volume_breaks',
    'approval_rules', 'held_orders', 'registration_requests', 'import_jobs', 'audit_events'] loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'FAIL fail_closed %: % rows with no shop set', t, n; end if;
    raise notice 'PASS fail_closed %', t;
  end loop;
end $$;

rollback;
