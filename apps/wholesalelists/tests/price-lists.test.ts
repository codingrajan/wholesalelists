// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { toPriceList, validateEntry, validateList } from "../app/price-lists.server";
import { resolve } from "../shared/pricing/resolve";

const V = "gid://shopify/ProductVariant/42";
const entry = (over: Partial<Parameters<typeof validateEntry>[0]> = {}) => ({
  variantId: V,
  sku: "WL-BED-0001",
  kind: "pct",
  value: "35",
  minQty: "10",
  increment: "6",
  ...over,
});

describe("validateList", () => {
  it("trims the name and treats an empty date as live now", () => {
    expect(validateList({ name: "  Distributor A ", effectiveFrom: "" })).toEqual({
      ok: true,
      value: { name: "Distributor A", effectiveFrom: null },
    });
  });

  it("names what is wrong", () => {
    const r = validateList({ name: " ", effectiveFrom: "1 Oct" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["effectiveFrom", "name"]);
  });
});

describe("validateEntry", () => {
  it("accepts a % rule with MOQ and pack size", () => {
    expect(validateEntry(entry())).toEqual({
      ok: true,
      value: {
        variantId: V,
        sku: "WL-BED-0001",
        kind: "pct",
        value: "35",
        minQty: 10,
        increment: 6,
      },
    });
  });

  it("defaults empty MOQ and pack size to 1", () => {
    const r = validateEntry(entry({ kind: "fixed", value: "507.00", minQty: "", increment: " " }));
    expect(r).toMatchObject({ ok: true, value: { minQty: 1, increment: 1 } });
  });

  it("rejects sub-paisa prices, >100%, zero or fractional quantities, and a non-variant id", () => {
    const bad = [
      [{ kind: "fixed", value: "507.001" }, "value"],
      [{ kind: "pct", value: "101" }, "value"],
      [{ minQty: "0" }, "minQty"],
      [{ increment: "1.5" }, "increment"],
      [{ variantId: "gid://shopify/Product/1" }, "variantId"],
      [{ kind: "free" }, "kind"],
    ] as const;
    for (const [over, field] of bad) {
      const r = validateEntry(entry(over));
      expect(r.ok, field).toBe(false);
      if (!r.ok) expect(Object.keys(r.errors), JSON.stringify(over)).toContain(field);
    }
  });
});

describe("toPriceList — stored rows are what resolve() reads", () => {
  it("780 −35% through the storage shape is 507.00", () => {
    const list = toPriceList(null, [
      { variantId: V, sku: null, kind: "pct", value: "35", minQty: 1, increment: 1 },
    ]);
    const snapshot = { lists: { L: list }, companies: { C: { listId: "L", minOrderValue: null } } };
    expect(resolve(snapshot, "C", V, 78000, "2026-09-26").unitPrice).toBe(50700);
  });
});
