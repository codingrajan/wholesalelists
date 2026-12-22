// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Runs under scripts/wholesalelists-db-test/run.sh (real Postgres as app_server); skipped otherwise.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { type DbPool, installShop, withShop } from "../app/db.server";
import { applyMatrix, applyPlan } from "../app/import/apply.server";
import { planMatrix } from "../app/import/matrix";
import { planImport } from "../app/import/plan";
import { createPriceList, getPriceList, setEntry } from "../app/price-lists.server";

const url = process.env.WL_TEST_DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : undefined;
const p = pool as unknown as DbPool;
const actor = { name: "Import Tester", email: null };
const v = (n: number) => `gid://shopify/ProductVariant/${n}`;
const skuIndex = new Map([1, 2, 3, 4, 5].map((n) => [`S${n}`, [v(n)]]));

afterAll(async () => {
  await pool?.end();
});

async function seededList(shop: string, name: string) {
  return withShop(
    shop,
    actor,
    async (q) => {
      const c = await createPriceList(q, shop, { name, effectiveFrom: "" });
      if (!c.ok) throw new Error("create");
      for (const n of [1, 2, 3]) {
        await setEntry(q, shop, c.value, {
          variantId: v(n),
          sku: `S${n}`,
          kind: "fixed",
          value: "100",
          minQty: "",
          increment: "",
        });
      }
      return c.value;
    },
    p,
  );
}

const file = [
  ["sku", "price"],
  ["S1", "100"],
  ["S2", "90"],
  ["S4", "40"],
  ["NOPE", "1"],
];

describe.skipIf(!url)("import apply against Postgres", () => {
  it("merge: the list holds exactly `after` rows, absent rows untouched", async () => {
    const shop = await installShop("import-a.myshopify.com", p);
    const listId = await seededList(shop, "Distributor A");
    await withShop(
      shop,
      actor,
      async (q) => {
        const current = (await getPriceList(q, listId))!.entries;
        const plan = planImport({
          rows: file,
          mapping: { sku: 0, price: 1 },
          skuIndex,
          current,
          mode: "merge",
        });
        expect(plan.counts).toMatchObject({
          before: 3,
          new: 1,
          changed: 1,
          unchanged: 1,
          absent: 1,
          after: 4,
        });
        await applyPlan(q, shop, listId, plan);
        const after = (await getPriceList(q, listId))!.entries;
        expect(after).toHaveLength(plan.counts.after);
        expect(Object.fromEntries(after.map((e) => [e.sku, e.value]))).toEqual({
          S1: "100",
          S2: "90",
          S3: "100",
          S4: "40",
        });
        const jobs = await q("select mode, counts from import_jobs where list_id = $1", [listId]);
        expect(jobs.rows).toHaveLength(1);
        expect(jobs.rows[0]).toMatchObject({
          mode: "merge",
          counts: expect.objectContaining({ after: 4, skipped: 1 }),
        });
      },
      p,
    );
  });

  it("replace: absent rows are removed and the count still reconciles; each change is audited", async () => {
    const shop = await installShop("import-b.myshopify.com", p);
    const listId = await seededList(shop, "Hotel chains");
    await withShop(
      shop,
      actor,
      async (q) => {
        const current = (await getPriceList(q, listId))!.entries;
        const plan = planImport({
          rows: file,
          mapping: { sku: 0, price: 1 },
          skuIndex,
          current,
          mode: "replace",
        });
        await applyPlan(q, shop, listId, plan);
        const after = (await getPriceList(q, listId))!.entries;
        expect(after.map((e) => e.sku).sort()).toEqual(["S1", "S2", "S4"]);
        expect(after).toHaveLength(plan.counts.after);
        const audit = await q(
          "select action from audit_events where subject_id = $1 and actor_name = 'Import Tester' order by seq",
          [listId],
        );
        // create + 3 seeds, then this import: S2 changed, S4 added, S3 removed.
        expect(audit.rows.slice(4).map((r) => r.action)).toEqual([
          "wl:price_entry.set",
          "wl:price_entry.set",
          "wl:price_entry.delete",
        ]);
      },
      p,
    );
  });

  it("matrix: a company on a shared list is split off with a copy; the other company stays", async () => {
    const shop = await installShop("import-c.myshopify.com", p);
    const shared = await seededList(shop, "Distributor A");
    await withShop(
      shop,
      actor,
      async (q) => {
        const ids = await q(
          "insert into companies (shop_id, name, list_id) values ($1, 'Om Textiles', $2), ($1, 'Jai Fabrics', $2) returning id, name",
          [shop, shared],
        );
        const om = ids.rows.find((r) => r.name === "Om Textiles")!.id as string;
        const jai = ids.rows.find((r) => r.name === "Jai Fabrics")!.id as string;
        const m = planMatrix({
          rows: [
            ["sku", "Om Textiles"],
            ["S2", "85"],
          ],
          columns: new Map([[1, om]]),
          companies: [
            { id: om, name: "Om Textiles", listId: shared },
            { id: jai, name: "Jai Fabrics", listId: shared },
          ],
          lists: [
            {
              id: shared,
              name: "Distributor A",
              entries: (await getPriceList(q, shared))!.entries,
            },
          ],
          skuIndex,
        });
        const landed = await applyMatrix(q, shop, m.targets, "");
        const omList = (await getPriceList(q, landed.get(om)!))!;
        expect(omList.name).toBe("Om Textiles — trade prices");
        expect(Object.fromEntries(omList.entries.map((e) => [e.sku, e.value]))).toEqual({
          S1: "100",
          S2: "85",
          S3: "100",
        });
        const jaiNow = await q("select list_id from companies where id = $1", [jai]);
        expect(jaiNow.rows[0]!.list_id).toBe(shared);
        expect(
          Object.fromEntries((await getPriceList(q, shared))!.entries.map((e) => [e.sku, e.value])),
        ).toEqual({
          S1: "100",
          S2: "100",
          S3: "100",
        });
      },
      p,
    );
  });
});
