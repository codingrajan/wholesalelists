// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { rowView } from "../app/price-list-view";

const row = {
  variantId: "gid://shopify/ProductVariant/1",
  sku: "WL-BED-0001",
  kind: "pct" as const,
  value: "35",
  minQty: 10,
  increment: 6,
};

describe("rowView", () => {
  it("shows the % and today's value side by side: 35% off, ₹780.00 → ₹507.00", () => {
    expect(
      rowView(row, { title: "Percale bedsheet — Single / White", price: "780.00" }),
    ).toMatchObject({
      rule: "35% off",
      base: "₹780.00",
      today: "₹507.00",
      clamped: false,
      quantity: "Min 10, packs of 6",
    });
  });

  it("flags a fixed price above base; today's value is base (WL-D-007)", () => {
    const v = rowView(
      { ...row, kind: "fixed", value: "1250", minQty: 1, increment: 1 },
      {
        title: "x",
        price: "1200.00",
      },
    );
    expect(v).toMatchObject({
      rule: "₹1250.00",
      today: "₹1200.00",
      clamped: true,
      quantity: "Any",
    });
  });

  it("a variant Shopify no longer returns shows the rule with no computed value", () => {
    expect(rowView(row, null)).toMatchObject({ title: "WL-BED-0001", base: null, today: null });
  });
});
