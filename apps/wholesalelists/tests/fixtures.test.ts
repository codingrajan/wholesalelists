// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  COMPANY_COUNT,
  D028_CASES,
  FILES,
  VARIANT_COUNT,
} from "../../../fixtures/wholesalelists/generate.ts";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/wholesalelists");
const read = (name: string) => readFileSync(resolve(dir, name), "utf8");
const rows = (name: string) =>
  read(name)
    .trimEnd()
    .split("\n")
    .map((line) => line.split(","));

// Integer paise, so the arithmetic under test is never floating point.
const toPaise = (s: string) => {
  const [r, p = ""] = s.split(".");
  return Number(r) * 100 + Number(p.padEnd(2, "0"));
};

describe("wholesalelists fixtures", () => {
  it("checked-in files match the generator (no drift)", () => {
    for (const [name, render] of Object.entries(FILES)) {
      expect(read(name), name).toBe(render());
    }
  });

  it(`companies.csv has ${COMPANY_COUNT} companies with unique refs`, () => {
    const body = rows("companies.csv").slice(1);
    expect(body).toHaveLength(COMPANY_COUNT);
    expect(new Set(body.map((r) => r[0])).size).toBe(COMPANY_COUNT);
  });

  it(`matrix.csv has ${VARIANT_COUNT} unique SKUs × one column per company`, () => {
    const [header, ...body] = rows("matrix.csv");
    const refs = rows("companies.csv")
      .slice(1)
      .map((r) => r[0]);
    expect(header!.slice(4)).toEqual(refs);
    expect(body).toHaveLength(VARIANT_COUNT);
    expect(new Set(body.map((r) => r[0])).size).toBe(VARIANT_COUNT);
    for (const r of body) {
      for (const cell of r.slice(3)) {
        if (cell !== "") expect(cell).toMatch(/^\d+\.\d{2}$/);
      }
    }
  });

  it("D-028: 780 −35% is exactly 507.00, never 510", () => {
    const named = D028_CASES[0];
    expect(named.base).toBe("780.00");
    expect(named.pct).toBe("35");
    expect(named.expected).toBe("507.00");
  });

  it("D-028: every % case computes exactly to the paisa", () => {
    for (const c of D028_CASES) {
      // pct as basis points: "12.5" → 1250.
      const [whole, frac = ""] = c.pct.split(".");
      const bp = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
      const numerator = toPaise(c.base) * (10000 - bp);
      expect(numerator % 10000, `${c.name} is not paisa-exact`).toBe(0);
      expect(numerator / 10000, c.name).toBe(toPaise(c.expected));
    }
  });
});
