// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Writing a dry-run plan. Runs inside the caller's withShop() transaction, so the whole import lands
// or none of it does, and every entry write passes the 0002 audit trigger (WL-D-008). One import_jobs
// row per list written, carrying the counts the merchant confirmed.
import type { Query } from "../db.server";
import { type EntryRow, createPriceList, deleteEntry, setEntry } from "../price-lists.server";
import type { MatrixTarget } from "./matrix";
import type { Plan } from "./plan";

const asInput = (e: EntryRow) => ({
  variantId: e.variantId,
  sku: e.sku ?? "",
  kind: e.kind,
  value: e.value,
  minQty: String(e.minQty),
  increment: String(e.increment),
});

async function write(q: Query, shopId: string, listId: string, rows: EntryRow[]) {
  for (const row of rows) {
    const r = await setEntry(q, shopId, listId, asInput(row));
    if (!r.ok) throw new Error(`plan row failed validation: ${JSON.stringify(r.errors)}`);
  }
}

async function recordJob(q: Query, shopId: string, listId: string, plan: Plan, source: string) {
  await q("insert into import_jobs (shop_id, list_id, mode, counts) values ($1, $2, $3, $4)", [
    shopId,
    listId,
    plan.mode,
    JSON.stringify({ ...plan.counts, source }),
  ]);
}

export async function applyPlan(
  q: Query,
  shopId: string,
  listId: string,
  plan: Plan,
): Promise<void> {
  await write(q, shopId, listId, plan.changes);
  for (const row of plan.removed) await deleteEntry(q, listId, row.variantId);
  await recordJob(q, shopId, listId, plan, "columns");
}

/** Returns the list id each company ended on. */
export async function applyMatrix(
  q: Query,
  shopId: string,
  targets: MatrixTarget[],
  effectiveFrom: string,
): Promise<Map<string, string>> {
  const landed = new Map<string, string>();
  for (const t of targets) {
    let listId = t.listId;
    if (t.action !== "use-own") {
      const created = await createPriceList(q, shopId, { name: t.listName, effectiveFrom });
      if (!created.ok)
        throw new Error(`could not create ${t.listName}: ${JSON.stringify(created.errors)}`);
      listId = created.value;
      await write(q, shopId, listId, t.startFrom);
      await q("update companies set list_id = $2 where id = $1", [t.companyId, listId]);
    }
    await write(q, shopId, listId!, t.plan.changes);
    await recordJob(q, shopId, listId!, t.plan, "matrix");
    landed.set(t.companyId, listId!);
  }
  return landed;
}
