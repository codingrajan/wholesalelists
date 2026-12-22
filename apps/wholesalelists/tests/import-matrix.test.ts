// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { guessCompanyColumns, planMatrix } from "../app/import/matrix";
import type { EntryRow } from "../app/price-lists.server";

const v = (n: number) => `gid://shopify/ProductVariant/${n}`;
const e = (n: number, value: string): EntryRow => ({
  variantId: v(n),
  sku: `S${n}`,
  kind: "fixed",
  value,
  minQty: 1,
  increment: 1,
});
const skuIndex = new Map<string, string[]>([
  ["S1", [v(1)]],
  ["S2", [v(2)]],
  ["S3", [v(3)]],
]);

const companies = [
  { id: "own", name: "Laxmi Decor & Sons", listId: "L-own" }, // sole user of its list
  { id: "none", name: "Sagar Linen House", listId: null }, // no list yet
  { id: "shared", name: "Om Textiles", listId: "L-shared" }, // shares with "other"
  { id: "other", name: "Jai Fabrics", listId: "L-shared" },
];
const lists = [
  { id: "L-own", name: "Laxmi list", entries: [e(1, "100"), e(3, "300")] },
  { id: "L-shared", name: "Distributor A", entries: [e(1, "110"), e(2, "210")] },
];
const rows = [
  ["sku", "Laxmi Decor & Sons", "Sagar Linen House", "Om Textiles"],
  ["S1", "90", "95", ""], // Om: blank → untouched
  ["S2", "", "abc", "200"], // Sagar: invalid cell
  ["NOPE", "1", "1", "1"], // unknown SKU: one skip, not three
];

describe("guessCompanyColumns", () => {
  it("maps headers that equal a company name (case and spacing ignored)", () => {
    expect(guessCompanyColumns(["sku", " laxmi decor & sons", "Unknown Co"], companies)).toEqual(
      new Map([[1, "own"]]),
    );
  });
});

describe("planMatrix — one list per mapped company (WL-D-011)", () => {
  const columns = new Map([
    [1, "own"],
    [2, "none"],
    [3, "shared"],
  ]);
  const m = planMatrix({ rows, columns, companies, lists, skuIndex });

  it("targets: use its own list, create one, split off a shared one", () => {
    expect(m.targets.map((t) => [t.companyId, t.action, t.listName, t.otherCompanies])).toEqual([
      ["own", "use-own", "Laxmi list", 0],
      ["none", "create", "Sagar Linen House — trade prices", 0],
      ["shared", "split", "Om Textiles — trade prices", 1],
    ]);
  });

  it("merges each column into its target; a split starts from the shared list's prices", () => {
    const own = m.targets[0]!.plan;
    expect(own.changes.map((c) => [c.sku, c.value])).toEqual([["S1", "90"]]);
    expect(own.counts).toMatchObject({ before: 2, after: 2, absent: 1 }); // S3 kept

    const created = m.targets[1]!.plan;
    expect(created.changes.map((c) => [c.sku, c.value])).toEqual([["S1", "95"]]);
    expect(created.counts).toMatchObject({ before: 0, after: 1 });

    const split = m.targets[2]!;
    expect(split.startFrom.map((r) => [r.sku, r.value])).toEqual([
      ["S1", "110"],
      ["S2", "210"],
    ]);
    expect(split.plan.changes.map((c) => [c.sku, c.value])).toEqual([["S2", "200"]]);
    expect(split.plan.counts).toMatchObject({
      before: 2,
      after: 2,
      unchanged: 0,
      changed: 1,
      absent: 1,
    });
  });

  it("skips an unknown SKU once, and an invalid cell with its company named", () => {
    expect(m.skipped.map((s) => [s.line, s.reason])).toEqual([
      [3, "Sagar Linen House: Enter a price in rupees, at most two decimals (e.g. 507.00)."],
      [4, "SKU not found in your store."],
    ]);
  });

  it("a column mapped to a company twice is refused", () => {
    expect(() =>
      planMatrix({
        rows,
        columns: new Map([
          [1, "own"],
          [2, "own"],
        ]),
        companies,
        lists,
        skuIndex,
      }),
    ).toThrow(/more than one column/);
  });
});
