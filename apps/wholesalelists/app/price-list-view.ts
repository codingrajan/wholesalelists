// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// What the price-list detail shows per row (02 A2, D-028): the rule as the merchant set it, and
// today's computed price from the variant's current base, side by side — computed by the same
// resolve() the storefront and the Function use, so the admin never shows a third number.
import { formatPaise, toPaise } from "../shared/pricing/money";
import { resolve } from "../shared/pricing/resolve";
import { type EntryRow, toEntry } from "./price-list-rules";

export type VariantInfo = { title: string; price: string } | null;

export type RowView = EntryRow & {
  title: string;
  rule: string;
  base: string | null;
  today: string | null;
  clamped: boolean;
  quantity: string;
};

const inr = (rupees: string) => `₹${rupees}`;

export function rowView(row: EntryRow, variant: VariantInfo): RowView {
  const rule = row.kind === "pct" ? `${row.value}% off` : inr(formatPaise(toPaise(row.value)));
  const quantity =
    row.minQty === 1 && row.increment === 1
      ? "Any"
      : row.increment === 1
        ? `Min ${row.minQty}`
        : `Min ${row.minQty}, packs of ${row.increment}`;
  if (!variant) {
    return {
      ...row,
      title: row.sku ?? row.variantId,
      rule,
      base: null,
      today: null,
      clamped: false,
      quantity,
    };
  }
  const snapshot = {
    lists: { L: { effectiveFrom: null, entries: { [row.variantId]: toEntry(row) } } },
    companies: { C: { listId: "L", minOrderValue: null } },
  };
  // The list's own effective-from does not change what the row computes to; pass a fixed date.
  const r = resolve(snapshot, "C", row.variantId, toPaise(variant.price), "0000-01-01");
  return {
    ...row,
    title: variant.title,
    rule,
    base: inr(variant.price),
    today: inr(formatPaise(r.unitPrice)),
    clamped: r.clamped,
    quantity,
  };
}
