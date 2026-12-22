// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MoneyError,
  formatPaise,
  percentOff,
  toBasisPoints,
  toPaise,
} from "../shared/pricing/money";
import { type Snapshot, checkCart, checkLine, resolve } from "../shared/pricing/resolve";

const here = dirname(fileURLToPath(import.meta.url));
const d028 = JSON.parse(
  readFileSync(resolvePath(here, "../../../fixtures/wholesalelists/d028-cases.json"), "utf8"),
) as { cases: { name: string; base: string; pct: string; expected: string }[] };

describe("money", () => {
  it("parses rupee strings to integer paise", () => {
    expect(toPaise("780")).toBe(78000);
    expect(toPaise("780.5")).toBe(78050);
    expect(toPaise("780.00")).toBe(78000);
    expect(toPaise("0.07")).toBe(7);
  });

  it("refuses what is not a price: sub-paisa, negative, junk, empty", () => {
    for (const bad of ["780.001", "-1", "abc", "", "1e3", "1,200.00", " 10"]) {
      expect(() => toPaise(bad), bad).toThrow(MoneyError);
    }
  });

  it("formats paise back to two decimals", () => {
    expect(formatPaise(50700)).toBe("507.00");
    expect(formatPaise(7)).toBe("0.07");
    expect(formatPaise(8999)).toBe("89.99");
  });

  it("parses percentages to basis points, 0–100 with at most two decimals", () => {
    expect(toBasisPoints("35")).toBe(3500);
    expect(toBasisPoints("12.5")).toBe(1250);
    expect(toBasisPoints("0.25")).toBe(25);
    for (const bad of ["100.01", "-5", "12.345", "x"]) {
      expect(() => toBasisPoints(bad), bad).toThrow(MoneyError);
    }
  });
});

describe("percentOff — D-028 paisa-exact, WL-D-007 half-up", () => {
  it("780 −35% = 507.00, never 510", () => {
    expect(formatPaise(percentOff(toPaise("780.00"), toBasisPoints("35")))).toBe("507.00");
  });

  it.each(d028.cases)("fixture: $name", ({ base, pct, expected }) => {
    expect(formatPaise(percentOff(toPaise(base), toBasisPoints(pct)))).toBe(expected);
  });

  it("rounds a sub-paisa result half-up to the paisa", () => {
    // 99.99 −10% = 89.991 → 89.99; 333.33 −12.5% = 291.66375 → 291.66; 0.15 −50% = 0.075 → 0.08
    expect(formatPaise(percentOff(toPaise("99.99"), 1000))).toBe("89.99");
    expect(formatPaise(percentOff(toPaise("333.33"), 1250))).toBe("291.66");
    expect(formatPaise(percentOff(toPaise("0.15"), 5000))).toBe("0.08");
    // exactly half a paisa rounds up: 0.01 −50% = 0.005 → 0.01
    expect(formatPaise(percentOff(1, 5000))).toBe("0.01");
  });

  it("stays exact on large prices (no floating point)", () => {
    // 9999999.99 × 0.6667 = 6666999.993333 → 6666999.99
    expect(formatPaise(percentOff(toPaise("9999999.99"), 3333))).toBe("6666999.99");
  });
});

const V1 = "gid://shopify/ProductVariant/1";
const V2 = "gid://shopify/ProductVariant/2";
const snapshot: Snapshot = {
  lists: {
    L1: {
      effectiveFrom: null,
      entries: {
        [V1]: { rule: { kind: "pct", bp: 3500 }, minQty: 10, increment: 6 },
        [V2]: { rule: { kind: "fixed", price: 125000 }, minQty: 1, increment: 1 },
      },
    },
    FUTURE: {
      effectiveFrom: "2026-10-01",
      entries: { [V1]: { rule: { kind: "fixed", price: 100 }, minQty: 1, increment: 1 } },
    },
  },
  companies: {
    C1: { listId: "L1", minOrderValue: 5000000 },
    C2: { listId: null, minOrderValue: null },
    C3: { listId: "FUTURE", minOrderValue: null },
  },
};
const TODAY = "2026-09-26";

describe("resolve", () => {
  it("a % rule recomputes from the current base: 780 → 507.00, then base 800 → 520.00", () => {
    expect(resolve(snapshot, "C1", V1, 78000, TODAY)).toMatchObject({
      unitPrice: 50700,
      source: "list",
      rule: { kind: "pct", bp: 3500 },
      moq: 10,
      increment: 6,
      minOrderValue: 5000000,
      clamped: false,
    });
    expect(resolve(snapshot, "C1", V1, 80000, TODAY).unitPrice).toBe(52000);
  });

  it("a fixed price above the current base is clamped to base and flagged (WL-D-007)", () => {
    expect(resolve(snapshot, "C1", V2, 120000, TODAY)).toMatchObject({
      unitPrice: 120000,
      source: "list",
      clamped: true,
    });
    expect(resolve(snapshot, "C1", V2, 130000, TODAY)).toMatchObject({
      unitPrice: 125000,
      clamped: false,
    });
  });

  it("falls back to base, with the reason, when nothing applies", () => {
    expect(resolve(snapshot, null, V1, 78000, TODAY)).toMatchObject({
      unitPrice: 78000,
      source: "base",
      reason: "guest",
      moq: 1,
      increment: 1,
    });
    expect(resolve(snapshot, "C2", V1, 78000, TODAY)).toMatchObject({
      source: "base",
      reason: "no_list",
    });
    expect(resolve(snapshot, "C1", "gid://shopify/ProductVariant/404", 78000, TODAY)).toMatchObject(
      {
        source: "base",
        reason: "no_entry",
        minOrderValue: 5000000,
      },
    );
    expect(resolve(snapshot, "C3", V1, 78000, TODAY)).toMatchObject({
      source: "base",
      reason: "list_not_live",
    });
    expect(resolve(snapshot, "C3", V1, 78000, "2026-10-01")).toMatchObject({
      source: "list",
      unitPrice: 100,
    });
    expect(resolve(snapshot, "C-unknown", V1, 78000, TODAY)).toMatchObject({
      source: "base",
      reason: "guest",
    });
  });

  it("the company's minimum order applies even where the variant has no list price", () => {
    expect(
      resolve(snapshot, "C1", "gid://shopify/ProductVariant/404", 100, TODAY).minOrderValue,
    ).toBe(5000000);
  });
});

describe("checkLine — block with reason, increments count from the MOQ (WL-D-007)", () => {
  const r = resolve(snapshot, "C1", V1, 78000, TODAY); // MOQ 10, pack 6 → 10, 16, 22…

  it("accepts the MOQ and each pack step above it", () => {
    for (const q of [10, 16, 22, 100]) expect(checkLine(r, q), String(q)).toBeNull();
  });

  it("blocks below the MOQ and says how many more", () => {
    expect(checkLine(r, 4)).toEqual({ code: "below_moq", moq: 10, shortBy: 6 });
    expect(checkLine(r, 0)).toEqual({ code: "below_moq", moq: 10, shortBy: 10 });
  });

  it("blocks an off-pack quantity and names the nearest valid quantities", () => {
    expect(checkLine(r, 12)).toEqual({ code: "off_increment", increment: 6, lower: 10, upper: 16 });
    expect(checkLine(r, 21)).toEqual({ code: "off_increment", increment: 6, lower: 16, upper: 22 });
  });

  it("a base-price line has no quantity rule", () => {
    expect(checkLine(resolve(snapshot, null, V1, 78000, TODAY), 1)).toBeNull();
  });
});

describe("checkCart — company minimum order value", () => {
  it("blocks under the minimum and says by how much; passes at or above it", () => {
    expect(checkCart(5000000, 4999999)).toEqual({
      code: "below_min_order",
      minOrderValue: 5000000,
      shortBy: 1,
    });
    expect(checkCart(5000000, 5000000)).toBeNull();
    expect(checkCart(null, 1)).toBeNull();
  });
});
