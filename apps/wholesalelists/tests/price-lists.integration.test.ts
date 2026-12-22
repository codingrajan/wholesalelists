// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Runs only under scripts/wholesalelists-db-test/run.sh, which provides a real cluster with the
// migrations applied and a login in role app_server. Without it the suite is reported as skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { type DbPool, installShop, shopIdFor, withShop } from "../app/db.server";
import {
  createPriceList,
  deleteEntry,
  deletePriceList,
  getPriceList,
  listPriceLists,
  setEntry,
  updatePriceList,
} from "../app/price-lists.server";

const url = process.env.WL_TEST_DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : undefined;
const p = pool as unknown as DbPool;
const meera = { name: "Meera Shah", email: "meera@a-store.example" };
const V = "gid://shopify/ProductVariant/1";

afterAll(async () => {
  await pool?.end();
});

describe.skipIf(!url)("price lists against Postgres as app_server", () => {
  it("installs shops and resolves their ids", async () => {
    const a = await installShop("a-store.myshopify.com", p);
    expect(await installShop("a-store.myshopify.com", p)).toBe(a);
    expect(await shopIdFor("a-store.myshopify.com", p)).toBe(a);
    expect(await shopIdFor("b-store.myshopify.com", p)).toBeNull();
  });

  it("create → entry → rename → list summary → delete entry, all audited", async () => {
    const shop = (await shopIdFor("a-store.myshopify.com", p))!;
    const id = await withShop(
      shop,
      meera,
      async (q) => {
        const created = await createPriceList(q, shop, {
          name: "Distributor A",
          effectiveFrom: "",
        });
        if (!created.ok) throw new Error(JSON.stringify(created.errors));
        const set = await setEntry(q, shop, created.value, {
          variantId: V,
          sku: "WL-BED-0001",
          kind: "pct",
          value: "35",
          minQty: "10",
          increment: "6",
        });
        expect(set.ok).toBe(true);
        await updatePriceList(q, created.value, {
          name: "Distributor A (2026)",
          effectiveFrom: "2026-10-01",
        });
        return created.value;
      },
      p,
    );

    await withShop(
      shop,
      meera,
      async (q) => {
        const list = await getPriceList(q, id);
        expect(list).toMatchObject({ name: "Distributor A (2026)", effectiveFrom: "2026-10-01" });
        expect(list!.entries).toEqual([
          { variantId: V, sku: "WL-BED-0001", kind: "pct", value: "35", minQty: 10, increment: 6 },
        ]);
        const [summary] = await listPriceLists(q);
        expect(summary).toMatchObject({ id, variants: 1, companies: 0 });
        expect(summary!.lastChange).not.toBeNull();
        await deleteEntry(q, id, V);
        const { rows } = await q(
          "select action, actor_name from audit_events where subject_id = $1 order by seq",
          [id],
        );
        expect(rows.map((r) => r.action)).toEqual([
          "wl:price_list.create",
          "wl:price_entry.set",
          "wl:price_list.update",
          "wl:price_entry.delete",
        ]);
        expect(new Set(rows.map((r) => r.actor_name))).toEqual(new Set(["Meera Shah"]));
      },
      p,
    );
  });

  it("a list in use by a company cannot be deleted; another shop cannot see it at all", async () => {
    const shop = (await shopIdFor("a-store.myshopify.com", p))!;
    const other = await installShop("b-store.myshopify.com", p);
    const id = await withShop(
      shop,
      meera,
      async (q) => {
        const c = await createPriceList(q, shop, { name: "Hotel chains", effectiveFrom: "" });
        if (!c.ok) throw new Error("create failed");
        await q("insert into companies (shop_id, name, list_id) values ($1, 'Co A', $2)", [
          shop,
          c.value,
        ]);
        const refused = await deletePriceList(q, c.value);
        expect(refused).toEqual({
          ok: false,
          errors: { list: "1 company uses this list. Assign them another list first." },
        });
        return c.value;
      },
      p,
    );

    await withShop(
      other,
      { name: "B staff", email: null },
      async (q) => {
        expect(await getPriceList(q, id)).toBeNull();
        expect(await listPriceLists(q)).toEqual([]);
      },
      p,
    );
  });

  it("a write without an actor name is refused by the database", async () => {
    const shop = (await shopIdFor("a-store.myshopify.com", p))!;
    await expect(
      withShop(
        shop,
        { name: "", email: null },
        (q) => createPriceList(q, shop, { name: "No actor", effectiveFrom: "" }),
        p,
      ),
    ).rejects.toThrow(/needs an actor/);
  });
});
