// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
/**
 * fixtures/wholesalelists/generate.ts — deterministic generator for the wholesalelists fixture set
 * (S0 packet item 8). SYNTHETIC DATA: every company, email and SKU is made up.
 *
 * Emits:
 *   - companies.csv     60 trade companies (ref, name, contact email, city, state, list, min order, hold)
 *   - matrix.csv        200 variants × one price column per company (01 F1 / 02 A2 matrix mode);
 *                       an empty cell means "no list price — base price applies"
 *   - d028-cases.json   the D-028 percentage-rule arithmetic, exact to the paisa (780 −35% = 507.00)
 *
 * Run: `node --experimental-strip-types generate.ts` from this directory, or
 * `pnpm --filter wholesalelists run fixtures`. apps/wholesalelists/tests/fixtures.test.ts
 * re-renders in memory and fails on any drift from the checked-in files.
 */

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const COMPANY_COUNT = 60;
export const VARIANT_COUNT = 200;

// mulberry32: small, seeded, stable across Node versions.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

const PREFIXES = [
  "Shree",
  "Ganesh",
  "Laxmi",
  "Om",
  "Sai",
  "Balaji",
  "Krishna",
  "Mahalaxmi",
  "Jai",
  "Annapurna",
  "Navkar",
  "Sagar",
] as const;
const TRADES = [
  "Textiles",
  "Linen House",
  "Home Furnishings",
  "Traders",
  "Fabrics",
  "Hospitality Supplies",
  "Handloom",
  "Decor",
] as const;
const SUFFIXES = ["", " Pvt Ltd", " & Sons", " LLP", " Enterprises"] as const;
const CITIES = [
  ["Surat", "Gujarat"],
  ["Ahmedabad", "Gujarat"],
  ["Jaipur", "Rajasthan"],
  ["Ludhiana", "Punjab"],
  ["Coimbatore", "Tamil Nadu"],
  ["Pune", "Maharashtra"],
  ["Indore", "Madhya Pradesh"],
  ["Kolkata", "West Bengal"],
  ["Panipat", "Haryana"],
  ["Kochi", "Kerala"],
  ["Lucknow", "Uttar Pradesh"],
  ["Bengaluru", "Karnataka"],
] as const;
export const LISTS = [
  "Distributor A",
  "Distributor B",
  "Hotel chains",
  "Retail partners",
  "Institutional",
  "Export desk",
] as const;

export type Company = {
  ref: string;
  name: string;
  email: string;
  city: string;
  state: string;
  list: string;
  minOrderValue: string;
  approvalHold: boolean;
};

export function companies(): Company[] {
  const r = rng(20260926);
  const seen = new Set<string>();
  const out: Company[] = [];
  for (let i = 1; out.length < COMPANY_COUNT; i++) {
    const name = `${pick(r, PREFIXES)} ${pick(r, TRADES)}${pick(r, SUFFIXES)}`;
    if (seen.has(name)) continue;
    seen.add(name);
    const [city, state] = pick(r, CITIES);
    const ref = `C${String(out.length + 1).padStart(3, "0")}`;
    const slug = name
      .toLowerCase()
      .replace(/[^a-z]+/g, "-")
      .replace(/^-|-$/g, "");
    out.push({
      ref,
      name,
      email: `purchase@${slug}.example`,
      city,
      state,
      list: LISTS[out.length % LISTS.length]!,
      minOrderValue: r() < 0.4 ? String(Math.round(r() * 40 + 10) * 1000) : "",
      approvalHold: r() < 0.08,
    });
  }
  return out;
}

const PRODUCTS = [
  ["BED", "Percale bedsheet", ["Single", "Double", "King"]],
  ["TWL", "Cotton bath towel", ["Hand", "Bath", "Bath sheet"]],
  ["PIL", "Pillow cover pair", ["Standard", "King"]],
  ["DUV", "Duvet cover", ["Single", "Double", "King"]],
  ["CUR", "Blackout curtain", ["5 ft", "7 ft", "9 ft"]],
  ["TBL", "Table runner", ["150 cm", "180 cm"]],
] as const;
const COLOURS = ["White", "Ivory", "Grey", "Navy", "Sage", "Rust", "Teal", "Sand"] as const;

export type Variant = { sku: string; product: string; option: string; basePrice: string };

export function variants(): Variant[] {
  const r = rng(7802026);
  const out: Variant[] = [];
  let n = 0;
  outer: for (const colour of COLOURS) {
    for (const [code, product, sizes] of PRODUCTS) {
      for (const size of sizes) {
        if (out.length === VARIANT_COUNT) break outer;
        n++;
        // Base prices in whole rupees plus a fixed paise tail, the way merchants price.
        const rupees = Math.round(r() * 2400 + 180);
        const paise = pick(r, ["00", "00", "00", "50", "99"] as const);
        out.push({
          sku: `WL-${code}-${String(n).padStart(4, "0")}`,
          product,
          option: `${size} / ${colour}`,
          basePrice: `${rupees}.${paise}`,
        });
      }
    }
  }
  // 16 sizes × 8 colours = 128 variants; the rest are case-of-6 packs of the first ones.
  let pack = 0;
  while (out.length < VARIANT_COUNT) {
    const base = out[pack % out.length]!;
    pack++;
    const [rupees] = base.basePrice.split(".");
    out.push({
      sku: `${base.sku}-P6`,
      product: base.product,
      option: `${base.option} / Case of 6`,
      basePrice: `${Number(rupees) * 6}.00`,
    });
  }
  return out;
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const csv = (rows: string[][]) => `${rows.map((r) => r.map(csvCell).join(",")).join("\n")}\n`;

export function companiesCsv(): string {
  return csv([
    [
      "company_ref",
      "name",
      "contact_email",
      "city",
      "state",
      "price_list",
      "min_order_value",
      "approval_hold",
    ],
    ...companies().map((c) => [
      c.ref,
      c.name,
      c.email,
      c.city,
      c.state,
      c.list,
      c.minOrderValue,
      c.approvalHold ? "yes" : "no",
    ]),
  ]);
}

export function matrixCsv(): string {
  const cs = companies();
  const r = rng(5072026);
  const rows = variants().map((v) => {
    const base = Number(v.basePrice);
    const cells = cs.map(() => {
      if (r() < 0.3) return ""; // absent: base price applies
      // Fixed list prices are merchant-typed whole rupees, 10–40% under base.
      return `${Math.round(base * (0.6 + r() * 0.3))}.00`;
    });
    return [v.sku, v.product, v.option, v.basePrice, ...cells];
  });
  return csv([["sku", "product", "option", "base_price", ...cs.map((c) => c.ref)], ...rows]);
}

// D-028: `% off` computes exactly to the paisa. Every case here is exact (no half-paisa result):
// the rounding mode for a non-exact result is not specified by the PRD and is ruled in S3, not
// assumed in a fixture. `pct` is a decimal string; the test computes in integer paise.
export const D028_CASES = [
  {
    name: "780 −35% = 507.00 (D-028 named case; never 510)",
    base: "780.00",
    pct: "35",
    expected: "507.00",
  },
  {
    name: "base moves 780 → 800, same −35% rule recomputes to 520.00",
    base: "800.00",
    pct: "35",
    expected: "520.00",
  },
  { name: "1249 −20% = 999.20", base: "1249.00", pct: "20", expected: "999.20" },
  {
    name: "450 −12.5% = 393.75 (fractional percent)",
    base: "450.00",
    pct: "12.5",
    expected: "393.75",
  },
  { name: "36.40 −25% = 27.30 (paise in the base)", base: "36.40", pct: "25", expected: "27.30" },
  { name: "2000 −0% = 2000.00 (identity)", base: "2000.00", pct: "0", expected: "2000.00" },
] as const;

export function d028Json(): string {
  return `${JSON.stringify({ rule: "D-028 percentage price rule, paisa-exact", cases: D028_CASES }, null, 2)}\n`;
}

export const FILES = {
  "companies.csv": companiesCsv,
  "matrix.csv": matrixCsv,
  "d028-cases.json": d028Json,
} as const;

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  for (const [name, render] of Object.entries(FILES)) {
    writeFileSync(join(__dirname, name), render());
    console.log(`wrote ${name}`);
  }
}
