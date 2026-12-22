-- SPDX-License-Identifier: Apache-2.0
-- Copyright 2026 Rajan Agarwal
-- Audit of price changes (S3, WL-D-008) and the shop RPCs (WL-D-009). One transaction, rolled back.
-- Every check prints `NOTICE:  PASS <name>` or raises.

begin;

insert into shops (id, shop_domain) values
  ('00000000-0000-0000-0000-00000000000a', 'a-store.myshopify.com');
insert into companies (id, shop_id, name) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000000a', 'Co A');

set local role app_server;
select set_config('app.shop_id', '00000000-0000-0000-0000-00000000000a', true);

-- 1. No actor, no change: an audited write without app.actor_name is refused.
do $$
begin
  begin
    insert into public.price_lists (shop_id, name) values ('00000000-0000-0000-0000-00000000000a', 'Nameless');
    raise exception 'FAIL actor_required: insert without actor succeeded';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
    raise notice 'PASS actor_required';
  end;
end $$;

select set_config('app.actor_name', 'Meera Shah', true);
select set_config('app.actor_email', 'meera@a-store.example', true);

-- 2. Create, rename, set entry, change entry, no-op update, delete entry, assign, delete list.
do $$
declare l uuid; n int; r record; ev text[];
begin
  insert into public.price_lists (shop_id, name) values ('00000000-0000-0000-0000-00000000000a', 'Distributor A')
    returning id into l;
  update public.price_lists set name = 'Distributor A (2026)' where id = l;
  insert into public.price_entries (shop_id, list_id, variant_id, sku, kind, value, min_qty, qty_increment)
    values ('00000000-0000-0000-0000-00000000000a', l, 'gid://shopify/ProductVariant/1', 'WL-BED-0001', 'pct', 35, 10, 6);
  update public.price_entries set value = 30 where list_id = l;
  update public.price_entries set value = 30 where list_id = l;          -- no-op: no event
  update public.companies set list_id = l where id = '00000000-0000-0000-0000-0000000000c1';
  update public.companies set name = 'Co A renamed' where id = '00000000-0000-0000-0000-0000000000c1'; -- not audited
  delete from public.price_entries where list_id = l;

  select array_agg(action order by seq) into ev from public.audit_events where subject_id = l;
  if ev is distinct from array['wl:price_list.create', 'wl:price_list.update', 'wl:price_entry.set',
                               'wl:price_entry.set', 'wl:price_entry.delete'] then
    raise exception 'FAIL list_events: %', ev;
  end if;
  raise notice 'PASS list_events';

  select * into r from public.audit_events where subject_id = l and seq = 4;
  if r.meta -> 'old' ->> 'value' <> '35' or r.meta -> 'new' ->> 'value' <> '30'
     or r.meta ->> 'variant_id' <> 'gid://shopify/ProductVariant/1' then
    raise exception 'FAIL entry_old_new: %', r.meta;
  end if;
  raise notice 'PASS entry_old_new';

  select * into r from public.audit_events where subject_id = l and seq = 1;
  if r.actor_name <> 'Meera Shah' or r.actor_email <> 'meera@a-store.example' or r.actor_kind <> 'authenticated'
     or r.tenant_id <> '00000000-0000-0000-0000-00000000000a' or r.prev_hash <> 'genesis' or length(r.this_hash) <> 64 then
    raise exception 'FAIL actor_snapshot_and_seal: %', row_to_json(r);
  end if;
  raise notice 'PASS actor_snapshot_and_seal';

  select count(*) into n from public.audit_events a join public.audit_events b
    on b.subject_id = a.subject_id and b.seq = a.seq + 1 and b.prev_hash = a.this_hash
    where a.subject_id = l;
  if n <> 4 then raise exception 'FAIL chain_links: % of 4 links', n; end if;
  raise notice 'PASS chain_links';

  select array_agg(action order by seq) into ev from public.audit_events
    where subject_id = '00000000-0000-0000-0000-0000000000c1';
  if ev is distinct from array['wl:company.assign_list'] then
    raise exception 'FAIL assign_event: %', ev;
  end if;
  raise notice 'PASS assign_event';

  update public.companies set list_id = null where id = '00000000-0000-0000-0000-0000000000c1';
  delete from public.price_lists where id = l;
  select action into r from public.audit_events where subject_id = l order by seq desc limit 1;
  if r.action <> 'wl:price_list.delete' then raise exception 'FAIL delete_event: %', r.action; end if;
  raise notice 'PASS delete_event';
end $$;

-- 3. app_server still cannot write audit_events directly.
do $$
begin
  begin
    insert into public.audit_events (tenant_id, subject_id, action, actor_kind, actor_name, prev_hash, this_hash)
      values ('00000000-0000-0000-0000-00000000000a', gen_random_uuid(), 'forged', 'system', 'x', '', '');
    raise exception 'FAIL audit_direct_insert succeeded';
  exception when insufficient_privilege then
    raise notice 'PASS audit_direct_insert_denied';
  end;
end $$;

-- 3b. TRUNCATE would skip the row triggers; app_server must not hold it (roles 5+6 consult).
do $$
begin
  begin
    truncate public.price_entries;
    raise exception 'FAIL truncate_denied: truncate succeeded';
  exception when insufficient_privilege then
    raise notice 'PASS truncate_denied';
  end;
end $$;

-- 3c. A system actor is recorded as such (the S14 retention path), and an unknown kind is refused.
do $$
declare l uuid; k text;
begin
  perform set_config('app.actor_kind', 'system', true);
  perform set_config('app.actor_name', 'system:retention', true);
  insert into public.price_lists (shop_id, name) values ('00000000-0000-0000-0000-00000000000a', 'Sys')
    returning id into l;
  select actor_kind into k from public.audit_events where subject_id = l;
  if k <> 'system' then raise exception 'FAIL system_actor_kind: %', k; end if;
  raise notice 'PASS system_actor_kind';
  perform set_config('app.actor_kind', 'root', true);
  begin
    update public.price_lists set name = 'Sys2' where id = l;
    raise exception 'FAIL unknown_actor_kind accepted';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
    raise notice 'PASS unknown_actor_kind_refused';
  end;
  perform set_config('app.actor_kind', '', true);
  perform set_config('app.actor_name', 'Meera Shah', true);
end $$;

-- 4. Shop RPCs: install is idempotent and reopens an uninstalled shop; lookup by domain; bad domains refused.
do $$
declare a uuid; b uuid;
begin
  a := app.install_shop('new-store.myshopify.com');
  b := app.install_shop('new-store.myshopify.com');
  if a is null or a <> b then raise exception 'FAIL install_idempotent: % %', a, b; end if;
  raise notice 'PASS install_idempotent';
  if app.shop_id_for('new-store.myshopify.com') <> a then raise exception 'FAIL shop_id_for'; end if;
  if app.shop_id_for('nobody.myshopify.com') is not null then raise exception 'FAIL shop_id_for unknown'; end if;
  if app.shop_id_for('new-store.myshopify.com.evil.example') is not null then raise exception 'FAIL shop_id_for format'; end if;
  raise notice 'PASS shop_id_for';
  begin
    perform app.install_shop('evil.example.com');
    raise exception 'FAIL install_rejects_bad_domain';
  exception when invalid_parameter_value then
    raise notice 'PASS install_rejects_bad_domain';
  end;
end $$;

reset role;
do $$
declare a uuid;
begin
  update public.shops set uninstalled_at = now() where shop_domain = 'new-store.myshopify.com' returning id into a;
  perform app.install_shop('new-store.myshopify.com');
  if (select uninstalled_at from public.shops where id = a) is not null then
    raise exception 'FAIL reinstall_clears_uninstalled_at';
  end if;
  raise notice 'PASS reinstall_clears_uninstalled_at';
end $$;

rollback;
