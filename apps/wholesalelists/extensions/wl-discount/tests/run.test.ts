// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { cartLinesDiscountsGenerateRun } from "../src/cart_lines_discounts_generate_run";

// The scaffold must not discount anything: until the snapshot exists, base price stands
// (02-ux "degrade to base silently"). A Function that invented a price here would be the
// parity failure D-012 exists to prevent.
describe("wl-discount scaffold", () => {
  it("returns no operations for a cart with lines", () => {
    const result = cartLinesDiscountsGenerateRun({
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 12,
            cost: { amountPerQuantity: { amount: "780.00" } },
          },
        ],
      },
      discount: { discountClasses: ["PRODUCT"] },
    });
    expect(result.operations).toEqual([]);
  });

  it("returns no operations for an empty cart", () => {
    const result = cartLinesDiscountsGenerateRun({
      cart: { lines: [] },
      discount: { discountClasses: ["PRODUCT"] },
    });
    expect(result.operations).toEqual([]);
  });
});
