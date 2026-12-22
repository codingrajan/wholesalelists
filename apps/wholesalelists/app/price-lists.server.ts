// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Price lists and their entries (01 F1, 02 A2). Every function takes a Query from withShop(), so
// RLS scopes it to the session's shop and the 0002 trigger audits every write. Input is validated
// with the same money rules resolve() uses, so a stored price is always one resolve() can read.
import type { Query } from "./db.server";
import { type EntryRow, type Result, validateEntry, validateList } from "./price-list-rules";

export * from "./price-list-rules";

export type ListSummary = {
  id: string;
  name: string;
  effectiveFrom: string | null;
  variants: number;
  companies: number;
  lastChange: string | null;
};

// numeric comes back from pg as a string; normalise to the canonical form validation accepts.
function numericText(v: unknown): string {
  const s = String(v);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

export async function listPriceLists(q: Query): Promise<ListSummary[]> {
  const { rows } = await q(
    `select l.id, l.name, l.effective_from::text as effective_from,
            (select count(*) from price_entries e where e.list_id = l.id)::int as variants,
            (select count(*) from companies c where c.list_id = l.id)::int as companies,
            (select max(a.created_at) from audit_events a where a.subject_id = l.id)::text as last_change
       from price_lists l
      order by lower(l.name)`,
  );
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    effectiveFrom: (r.effective_from as string | null) ?? null,
    variants: Number(r.variants),
    companies: Number(r.companies),
    lastChange: (r.last_change as string | null) ?? null,
  }));
}

export async function createPriceList(
  q: Query,
  shopId: string,
  input: { name: string; effectiveFrom: string },
): Promise<Result<string>> {
  const v = validateList(input);
  if (!v.ok) return v;
  const { rows } = await q(
    "insert into price_lists (shop_id, name, effective_from) values ($1, $2, $3) returning id",
    [shopId, v.value.name, v.value.effectiveFrom],
  );
  return { ok: true, value: String(rows[0]!.id) };
}

export async function updatePriceList(
  q: Query,
  id: string,
  input: { name: string; effectiveFrom: string },
): Promise<Result<null>> {
  const v = validateList(input);
  if (!v.ok) return v;
  await q(
    "update price_lists set name = $2, effective_from = $3, updated_at = now() where id = $1",
    [id, v.value.name, v.value.effectiveFrom],
  );
  return { ok: true, value: null };
}

/** Refuses while companies are assigned — reassigning them is the merchant's explicit act. */
export async function deletePriceList(q: Query, id: string): Promise<Result<null>> {
  const { rows } = await q("select count(*)::int as n from companies where list_id = $1", [id]);
  const n = Number(rows[0]!.n);
  if (n > 0) {
    return {
      ok: false,
      errors: {
        list: `${n} ${n === 1 ? "company uses" : "companies use"} this list. Assign them another list first.`,
      },
    };
  }
  await q("delete from price_lists where id = $1", [id]);
  return { ok: true, value: null };
}

export async function getPriceList(
  q: Query,
  id: string,
): Promise<{ id: string; name: string; effectiveFrom: string | null; entries: EntryRow[] } | null> {
  const list = await q(
    "select id, name, effective_from::text as effective_from from price_lists where id = $1",
    [id],
  );
  const head = list.rows[0];
  if (!head) return null;
  const { rows } = await q(
    `select variant_id, sku, kind, value, min_qty, qty_increment
       from price_entries where list_id = $1 order by sku nulls last, variant_id`,
    [id],
  );
  return {
    id: String(head.id),
    name: String(head.name),
    effectiveFrom: (head.effective_from as string | null) ?? null,
    entries: rows.map((r) => ({
      variantId: String(r.variant_id),
      sku: (r.sku as string | null) ?? null,
      kind: r.kind as "fixed" | "pct",
      value: numericText(r.value),
      minQty: Number(r.min_qty),
      increment: Number(r.qty_increment),
    })),
  };
}

export async function setEntry(
  q: Query,
  shopId: string,
  listId: string,
  input: Parameters<typeof validateEntry>[0],
): Promise<Result<EntryRow>> {
  const v = validateEntry(input);
  if (!v.ok) return v;
  const e = v.value;
  await q(
    `insert into price_entries (shop_id, list_id, variant_id, sku, kind, value, min_qty, qty_increment)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (list_id, variant_id) do update
       set sku = excluded.sku, kind = excluded.kind, value = excluded.value,
           min_qty = excluded.min_qty, qty_increment = excluded.qty_increment`,
    [shopId, listId, e.variantId, e.sku, e.kind, e.value, e.minQty, e.increment],
  );
  return { ok: true, value: e };
}

export async function deleteEntry(q: Query, listId: string, variantId: string): Promise<void> {
  await q("delete from price_entries where list_id = $1 and variant_id = $2", [listId, variantId]);
}
