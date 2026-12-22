// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// resolve(): one resolution, two consumers — the app-proxy display path and the discount
// Function (04 §3). Pure and synchronous; no I/O, no dates from the clock (the caller passes
// `today`), no dependency beyond ./money. Rules: D-028 and WL-D-007.
//
// Price does not depend on quantity yet: volume breaks, and their precedence against a company
// list, are S6's to rule (WL-D-007 item 5). Quantity enters only checkLine().

import { type Paise, percentOff } from "./money";

export type Rule = { kind: "fixed"; price: Paise } | { kind: "pct"; bp: number };

export type Entry = { rule: Rule; minQty: number; increment: number };

export type PriceList = {
  /** ISO date (YYYY-MM-DD) the list goes live, or null for live now. */
  effectiveFrom: string | null;
  /** Keyed by Shopify variant GID. */
  entries: Record<string, Entry>;
};

export type CompanyTerms = { listId: string | null; minOrderValue: Paise | null };

/** What the app publishes for one shop: every list, and each company's list and minimum. */
export type Snapshot = {
  lists: Record<string, PriceList>;
  companies: Record<string, CompanyTerms>;
};

export type BaseReason = "guest" | "no_list" | "list_not_live" | "no_entry";

export type Resolution = {
  unitPrice: Paise;
  basePrice: Paise;
  moq: number;
  increment: number;
  minOrderValue: Paise | null;
} & (
  | { source: "base"; reason: BaseReason; rule: null; clamped: false }
  | { source: "list"; rule: Rule; clamped: boolean }
);

/**
 * @param basePrice the variant's live `price` in paise — never compare-at (WL-D-007).
 * @param today ISO date in the shop's timezone.
 */
export function resolve(
  snapshot: Snapshot,
  companyId: string | null,
  variantId: string,
  basePrice: Paise,
  today: string,
): Resolution {
  const company = companyId === null ? undefined : snapshot.companies[companyId];
  const base = (reason: BaseReason): Resolution => ({
    unitPrice: basePrice,
    basePrice,
    moq: 1,
    increment: 1,
    minOrderValue: company?.minOrderValue ?? null,
    source: "base",
    reason,
    rule: null,
    clamped: false,
  });

  if (!company) return base("guest");
  if (company.listId === null) return base("no_list");
  const list = snapshot.lists[company.listId];
  if (!list) return base("no_list");
  if (list.effectiveFrom !== null && list.effectiveFrom > today) return base("list_not_live");
  const entry = list.entries[variantId];
  if (!entry) return base("no_entry");

  const listed =
    entry.rule.kind === "fixed" ? entry.rule.price : percentOff(basePrice, entry.rule.bp);
  // A discount Function cannot raise a price, so a list price above base is clamped to base and
  // flagged for the merchant rather than displayed as a price checkout would not charge.
  const clamped = listed > basePrice;
  return {
    unitPrice: clamped ? basePrice : listed,
    basePrice,
    moq: entry.minQty,
    increment: entry.increment,
    minOrderValue: company.minOrderValue,
    source: "list",
    rule: entry.rule,
    clamped,
  };
}

export type LineProblem =
  | { code: "below_moq"; moq: number; shortBy: number }
  | { code: "off_increment"; increment: number; lower: number; upper: number };

/** Quantity rules for one cart line: at least the MOQ, then MOQ + n × increment (WL-D-007). */
export function checkLine(r: Resolution, qty: number): LineProblem | null {
  if (qty < r.moq) return { code: "below_moq", moq: r.moq, shortBy: r.moq - qty };
  const over = (qty - r.moq) % r.increment;
  if (over === 0) return null;
  const lower = qty - over;
  return { code: "off_increment", increment: r.increment, lower, upper: lower + r.increment };
}

export type CartProblem = { code: "below_min_order"; minOrderValue: Paise; shortBy: Paise };

/** The company's minimum order value against the cart subtotal at resolved prices. */
export function checkCart(minOrderValue: Paise | null, subtotal: Paise): CartProblem | null {
  if (minOrderValue === null || subtotal >= minOrderValue) return null;
  return { code: "below_min_order", minOrderValue, shortBy: minOrderValue - subtotal };
}
