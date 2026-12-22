// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// The import dry-run (01 F1 CSV contract, 02 A2, D-028): every file row is classified as new,
// changed, unchanged or skipped (with a reason and its file line); every row already in the list
// and absent from the file is named; the counts reconcile with the list's size before and after.
// Pure: the caller supplies the store's SKU index and the list's current entries.
import type { EntryRow } from "../price-list-rules";
import { validateEntry } from "../price-list-rules";
import { toCsv } from "./csv";

export type Target = "sku" | "price" | "pct" | "minQty" | "increment";
export const TARGETS: Target[] = ["sku", "price", "pct", "minQty", "increment"];
export type Mapping = Partial<Record<Target, number>>;
export type Mode = "merge" | "replace";

export type Skipped = { line: number; sku: string; reason: string };

export type Plan = {
  mode: Mode;
  changes: EntryRow[];
  absent: EntryRow[];
  removed: EntryRow[];
  skipped: Skipped[];
  errorCsv: string;
  counts: {
    before: number;
    after: number;
    new: number;
    changed: number;
    unchanged: number;
    skipped: number;
    absent: number;
  };
};

const HEADER_GUESSES: [Target, RegExp][] = [
  ["sku", /^(sku|item ?code|item ?no\.?|code|variant sku)$/i],
  ["pct", /(%|percent|disc)/i],
  ["price", /^(price|rate|trade ?price|list ?price|net ?rate|amount)$/i],
  ["minQty", /^(moq|min(imum)? ?(order)? ?qty|min(imum)? ?quantity)$/i],
  ["increment", /^(pack|pack ?size|case ?pack|increment|multiple)$/i],
];

/** A first guess at the mapping chips from the header row; the merchant confirms or changes it. */
export function guessMapping(header: string[]): Mapping {
  const mapping: Mapping = {};
  header.forEach((raw, i) => {
    const h = raw.trim();
    for (const [target, re] of HEADER_GUESSES) {
      if (mapping[target] === undefined && re.test(h)) {
        mapping[target] = i;
        return;
      }
    }
  });
  return mapping;
}

const same = (a: EntryRow, b: EntryRow) =>
  a.kind === b.kind &&
  Number(a.value) === Number(b.value) &&
  a.minQty === b.minQty &&
  a.increment === b.increment;

export function planImport(input: {
  rows: string[][];
  mapping: Mapping;
  skuIndex: Map<string, string[]>;
  current: EntryRow[];
  mode: Mode;
  /** File line of each body row when `rows` is a slice of a larger file (matrix mode). */
  lines?: number[];
}): Plan {
  const { rows, mapping, skuIndex, current, mode } = input;
  const lineOf = (i: number) => input.lines?.[i] ?? i + 2;
  if (mapping.sku === undefined) throw new Error("Map a column to SKU.");
  if (mapping.price === undefined && mapping.pct === undefined) {
    throw new Error("Map a column to price or to % off.");
  }
  const [header = [], ...body] = rows;
  const cell = (r: string[], t: Target) =>
    mapping[t] === undefined ? "" : (r[mapping[t]!] ?? "").trim();
  const byVariant = new Map(current.map((e) => [e.variantId, e]));

  // File line of each SKU, to refuse duplicates rather than guess which price was meant.
  const linesBySku = new Map<string, number[]>();
  body.forEach((r, i) => {
    const sku = cell(r, "sku");
    if (sku) linesBySku.set(sku, [...(linesBySku.get(sku) ?? []), lineOf(i)]);
  });

  const skipped: (Skipped & { raw: string[] })[] = [];
  const changes: EntryRow[] = [];
  const seen = new Set<string>();
  let fresh = 0;
  let changed = 0;
  let unchanged = 0;

  body.forEach((r, i) => {
    const line = lineOf(i);
    const sku = cell(r, "sku");
    const skip = (reason: string) => skipped.push({ line, sku, reason, raw: r });
    if (!sku) return skip("No SKU.");
    const dupLines = linesBySku.get(sku)!;
    if (dupLines.length > 1) {
      return skip(`SKU appears more than once in the file (lines ${dupLines.join(", ")}).`);
    }
    const variants = skuIndex.get(sku) ?? [];
    if (variants.length === 0) return skip("SKU not found in your store.");
    if (variants.length > 1) {
      return skip(
        `SKU matches ${variants.length} variants in your store; give each variant its own SKU.`,
      );
    }
    const variantId = variants[0]!;
    const price = cell(r, "price");
    const pct = cell(r, "pct");
    if (price && pct) return skip("Give a price or a %, not both.");
    if (!price && !pct) return skip("No price or % given.");

    const existing = byVariant.get(variantId);
    const v = validateEntry({
      variantId,
      sku,
      kind: pct ? "pct" : "fixed",
      value: pct || price,
      minQty: cell(r, "minQty") || String(existing?.minQty ?? 1),
      increment: cell(r, "increment") || String(existing?.increment ?? 1),
    });
    if (!v.ok) return skip(Object.values(v.errors)[0]!);

    seen.add(variantId);
    if (!existing) {
      fresh++;
      changes.push(v.value);
    } else if (same(existing, v.value)) {
      unchanged++;
    } else {
      changed++;
      changes.push(v.value);
    }
  });

  const absent = current.filter((e) => !seen.has(e.variantId));
  const removed = mode === "replace" ? absent : [];
  const before = current.length;
  const after = before + fresh - removed.length;

  const errorCsv = toCsv([
    ["line", ...header, "reason"],
    ...skipped.map((s) => [String(s.line), ...header.map((_, i) => s.raw[i] ?? ""), s.reason]),
  ]);

  return {
    mode,
    changes,
    absent,
    removed,
    skipped: skipped.map(({ raw: _raw, ...s }) => s),
    errorCsv,
    counts: {
      before,
      after,
      new: fresh,
      changed,
      unchanged,
      skipped: skipped.length,
      absent: absent.length,
    },
  };
}
