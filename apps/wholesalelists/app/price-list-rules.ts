// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Price-list rules shared by the server and the import planner (which also runs in route
// components): validation with the same money rules resolve() uses, and the stored-row → resolve()
// shape. No I/O, so it can be bundled for the client.
import { MoneyError, toBasisPoints, toPaise } from "../shared/pricing/money";
import type { Entry, PriceList, Rule } from "../shared/pricing/resolve";

export type EntryRow = {
  variantId: string;
  sku: string | null;
  kind: "fixed" | "pct";
  value: string;
  minQty: number;
  increment: number;
};

export type Errors = Record<string, string>;
export type Result<T> = { ok: true; value: T } | { ok: false; errors: Errors };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const VARIANT_GID = /^gid:\/\/shopify\/ProductVariant\/\d+$/;

export function validateList(input: { name: string; effectiveFrom: string }): Result<{
  name: string;
  effectiveFrom: string | null;
}> {
  const errors: Errors = {};
  const name = input.name.trim();
  if (!name) errors.name = "Give the list a name.";
  else if (name.length > 120) errors.name = "Keep the name under 120 characters.";
  const effectiveFrom = input.effectiveFrom.trim() || null;
  if (effectiveFrom !== null && !ISO_DATE.test(effectiveFrom)) {
    errors.effectiveFrom = "Use a date like 2026-10-01, or leave it empty for now.";
  }
  return Object.keys(errors).length
    ? { ok: false, errors }
    : { ok: true, value: { name, effectiveFrom } };
}

function positiveInt(raw: string, fallback: number): number | null {
  const s = raw.trim();
  if (s === "") return fallback;
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= 100000 ? n : null;
}

export function validateEntry(input: {
  variantId: string;
  sku: string;
  kind: string;
  value: string;
  minQty: string;
  increment: string;
}): Result<EntryRow> {
  const errors: Errors = {};
  if (!VARIANT_GID.test(input.variantId)) errors.variantId = "Pick a product variant.";
  if (input.kind !== "fixed" && input.kind !== "pct")
    errors.kind = "Choose a fixed price or % off.";
  const value = input.value.trim();
  try {
    if (input.kind === "pct") toBasisPoints(value);
    else toPaise(value);
  } catch (e) {
    if (!(e instanceof MoneyError)) throw e;
    errors.value =
      input.kind === "pct"
        ? "Enter a percentage from 0 to 100, at most two decimals."
        : "Enter a price in rupees, at most two decimals (e.g. 507.00).";
  }
  const minQty = positiveInt(input.minQty, 1);
  if (minQty === null) errors.minQty = "Minimum quantity is a whole number, 1 or more.";
  const increment = positiveInt(input.increment, 1);
  if (increment === null) errors.increment = "Pack size is a whole number, 1 or more.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      variantId: input.variantId,
      sku: input.sku.trim() || null,
      kind: input.kind as "fixed" | "pct",
      value,
      minQty: minQty!,
      increment: increment!,
    },
  };
}

/** A stored entry as resolve() sees it. */
export function toEntry(row: EntryRow): Entry {
  const rule: Rule =
    row.kind === "pct"
      ? { kind: "pct", bp: toBasisPoints(row.value) }
      : { kind: "fixed", price: toPaise(row.value) };
  return { rule, minQty: row.minQty, increment: row.increment };
}

export function toPriceList(effectiveFrom: string | null, rows: EntryRow[]): PriceList {
  return {
    effectiveFrom,
    entries: Object.fromEntries(rows.map((r) => [r.variantId, toEntry(r)])),
  };
}
