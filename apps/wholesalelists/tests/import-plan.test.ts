// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { guessMapping, planImport } from "../app/import/plan";
import type { EntryRow } from "../app/price-lists.server";

const v = (n: number) => `gid://shopify/ProductVariant/${n}`;
const entry = (n: number, over: Partial<EntryRow> = {}): EntryRow => ({
  variantId: v(n),
  sku: `S${n}`,
  kind: "fixed",
  value: "100",
  minQty: 1,
  increment: 1,
  ...over,
});
// Store catalogue: S1..S5 map to one variant each; DUP maps to two.
const skuIndex = new Map<string, string[]>([
  ["S1", [v(1)]],
  ["S2", [v(2)]],
  ["S3", [v(3)]],
  ["S4", [v(4)]],
  ["S5", [v(5)]],
  ["S6", [v(6)]],
  ["DUP", [v(8), v(9)]],
]);
// The list today holds S1 (100), S2 (100), S3 (100).
const current = [entry(1), entry(2), entry(3)];

const file = [
  ["Item Code", "Rate", "Disc %", "MOQ", "Pack"],
  ["S1", "100", "", "", ""], // unchanged
  ["S2", "90", "", "12", "6"], // changed
  ["S4", "", "35", "", ""], // new, % rule
  ["NOPE", "50", "", "", ""], // unknown SKU
  ["DUP", "50", "", "", ""], // ambiguous SKU
  ["S5", "12.345", "", "", ""], // bad price
  ["S6", "", "", "", ""], // no price at all
];

describe("guessMapping", () => {
  it("maps common headers without a click: Item Code/SKU, Rate/Price, Disc %, MOQ, Pack", () => {
    expect(guessMapping(file[0]!)).toEqual({ sku: 0, price: 1, pct: 2, minQty: 3, increment: 4 });
    expect(guessMapping(["sku", "price"])).toEqual({ sku: 0, price: 1 });
  });
});

describe("planImport — column mapping", () => {
  const mapping = { sku: 0, price: 1, pct: 2, minQty: 3, increment: 4 };

  it("classifies every row and names why a row is skipped, by file line", () => {
    const p = planImport({ rows: file, mapping, skuIndex, current, mode: "merge" });
    expect(p.changes.map((c) => c.sku)).toEqual(["S2", "S4"]);
    expect(p.counts).toMatchObject({ new: 1, changed: 1, unchanged: 1, skipped: 4, absent: 1 });
    expect(p.skipped.map((s) => [s.line, s.reason])).toEqual([
      [5, "SKU not found in your store."],
      [6, "SKU matches 2 variants in your store; give each variant its own SKU."],
      [7, "Enter a price in rupees, at most two decimals (e.g. 507.00)."],
      [8, "No price or % given."],
    ]);
    expect(p.changes.find((c) => c.sku === "S2")).toMatchObject({
      value: "90",
      minQty: 12,
      increment: 6,
    });
    expect(p.changes.find((c) => c.sku === "S4")).toMatchObject({ kind: "pct", value: "35" });
  });

  it("merge leaves absent rows in the list; the counts reconcile with the list size", () => {
    const p = planImport({ rows: file, mapping, skuIndex, current, mode: "merge" });
    expect(p.absent.map((a) => a.sku)).toEqual(["S3"]);
    expect(p.removed).toEqual([]);
    expect(p.counts.before).toBe(3);
    expect(p.counts.after).toBe(4); // S1, S2, S3 kept + S4 new
    expect(p.counts.before).toBe(p.counts.unchanged + p.counts.changed + p.counts.absent);
  });

  it("replace removes absent rows, and the counts still reconcile", () => {
    const p = planImport({ rows: file, mapping, skuIndex, current, mode: "replace" });
    expect(p.removed.map((a) => a.sku)).toEqual(["S3"]);
    expect(p.counts.after).toBe(3); // S1, S2, S4
    expect(p.counts.after).toBe(p.counts.unchanged + p.counts.changed + p.counts.new);
  });

  it("a SKU listed twice in the file is skipped both times — neither price is guessed", () => {
    const p = planImport({
      rows: [
        ["sku", "price"],
        ["S4", "10"],
        ["S4", "11"],
      ],
      mapping: { sku: 0, price: 1 },
      skuIndex,
      current: [],
      mode: "merge",
    });
    expect(p.changes).toEqual([]);
    expect(p.skipped.map((s) => s.line)).toEqual([2, 3]);
    expect(p.skipped[0]!.reason).toBe("SKU appears more than once in the file (lines 2, 3).");
  });

  it("a row giving both a price and a % is skipped", () => {
    const p = planImport({
      rows: [
        ["sku", "price", "pct"],
        ["S4", "10", "5"],
      ],
      mapping: { sku: 0, price: 1, pct: 2 },
      skuIndex,
      current: [],
      mode: "merge",
    });
    expect(p.skipped[0]!.reason).toBe("Give a price or a %, not both.");
  });

  it("unmapped quantity columns keep an existing row's MOQ and pack size", () => {
    const p = planImport({
      rows: [
        ["sku", "price"],
        ["S2", "80"],
      ],
      mapping: { sku: 0, price: 1 },
      skuIndex,
      current: [entry(2, { minQty: 12, increment: 6 })],
      mode: "merge",
    });
    expect(p.changes[0]).toMatchObject({ value: "80", minQty: 12, increment: 6 });
  });

  it("the error CSV lists every skipped row with its line and reason", () => {
    const p = planImport({ rows: file, mapping, skuIndex, current, mode: "merge" });
    expect(p.errorCsv.split("\n")[0]).toBe("line,Item Code,Rate,Disc %,MOQ,Pack,reason");
    expect(p.errorCsv.split("\n")[1]).toBe("5,NOPE,50,,,,SKU not found in your store.");
  });

  it("requires a SKU column and a price or % column", () => {
    expect(() =>
      planImport({ rows: file, mapping: { price: 1 }, skuIndex, current, mode: "merge" }),
    ).toThrow(/SKU/);
    expect(() =>
      planImport({ rows: file, mapping: { sku: 0 }, skuIndex, current, mode: "merge" }),
    ).toThrow(/price/);
  });
});
