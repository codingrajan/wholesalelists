// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Matrix import (01 F1 / 02 A2): first column SKU, every other column a company, each cell that
// company's price. A company has exactly one list, so each mapped column lands on a list of its
// own (WL-D-011): the company's own list, a new one, or a split off a list it shares.
// Merge-only: a blank cell leaves that company's price as it was.
import type { EntryRow } from "../price-list-rules";
import { toCsv } from "./csv";
import { type Plan, type Skipped, planImport } from "./plan";

export type MatrixCompany = { id: string; name: string; listId: string | null };
export type MatrixList = { id: string; name: string; entries: EntryRow[] };

export type MatrixTarget = {
  companyId: string;
  companyName: string;
  action: "use-own" | "create" | "split";
  /** The list written to: the company's own list, or the name the new list will get. */
  listId: string | null;
  listName: string;
  /** For a split: the shared list, and how many other companies stay on it. */
  fromListId: string | null;
  otherCompanies: number;
  /** The entries the new list starts with (a split copies the shared list); [] otherwise. */
  startFrom: EntryRow[];
  plan: Plan;
};

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export function guessCompanyColumns(
  header: string[],
  companies: MatrixCompany[],
): Map<number, string> {
  const byName = new Map(companies.map((c) => [norm(c.name), c.id]));
  const out = new Map<number, string>();
  header.forEach((h, i) => {
    const id = i > 0 ? byName.get(norm(h)) : undefined;
    if (id) out.set(i, id);
  });
  return out;
}

export function planMatrix(input: {
  rows: string[][];
  columns: Map<number, string>;
  companies: MatrixCompany[];
  lists: MatrixList[];
  skuIndex: Map<string, string[]>;
}): { targets: MatrixTarget[]; skipped: Skipped[]; errorCsv: string } {
  const { rows, columns, companies, lists, skuIndex } = input;
  const ids = [...columns.values()];
  if (new Set(ids).size !== ids.length)
    throw new Error("A company is mapped to more than one column.");
  const [header = [], ...body] = rows;
  const company = new Map(companies.map((c) => [c.id, c]));
  const list = new Map(lists.map((l) => [l.id, l]));
  const usersOf = (listId: string) => companies.filter((c) => c.listId === listId).length;

  // SKU-level problems are the file's, not a company's: find them once with a price-less pass.
  const skuCheck = planImport({
    rows: [["sku", "price"], ...body.map((r) => [r[0] ?? "", "0"])],
    mapping: { sku: 0, price: 1 },
    skuIndex,
    current: [],
    mode: "merge",
  });
  const badLines = new Set(skuCheck.skipped.map((s) => s.line));
  const skipped: (Skipped & { raw: string[] })[] = skuCheck.skipped.map((s) => ({
    ...s,
    raw: body[s.line - 2] ?? [],
  }));

  const targets: MatrixTarget[] = [];
  for (const [col, companyId] of [...columns.entries()].sort((a, b) => a[0] - b[0])) {
    const c = company.get(companyId);
    if (!c) throw new Error(`Unknown company ${companyId}`);
    const own = c.listId ? list.get(c.listId) : undefined;
    const action: MatrixTarget["action"] = !own
      ? "create"
      : usersOf(own.id) > 1
        ? "split"
        : "use-own";
    const startFrom = action === "split" ? own!.entries : [];
    const current = action === "use-own" ? own!.entries : startFrom;

    const kept: string[][] = [];
    const lines: number[] = [];
    body.forEach((r, i) => {
      const cell = (r[col] ?? "").trim();
      if (!badLines.has(i + 2) && cell !== "") {
        kept.push([r[0] ?? "", cell]);
        lines.push(i + 2);
      }
    });
    const plan = planImport({
      rows: [["sku", "price"], ...kept],
      mapping: { sku: 0, price: 1 },
      skuIndex,
      current,
      mode: "merge",
      lines,
    });
    for (const s of plan.skipped) {
      skipped.push({ ...s, reason: `${c.name}: ${s.reason}`, raw: body[s.line - 2] ?? [] });
    }
    targets.push({
      companyId,
      companyName: c.name,
      action,
      listId: action === "use-own" ? own!.id : null,
      listName: action === "use-own" ? own!.name : `${c.name} — trade prices`,
      fromListId: action === "split" ? own!.id : null,
      otherCompanies: action === "split" ? usersOf(own!.id) - 1 : 0,
      startFrom,
      plan,
    });
  }

  skipped.sort((a, b) => a.line - b.line);
  const errorCsv = toCsv([
    ["line", ...header, "reason"],
    ...skipped.map((s) => [String(s.line), ...header.map((_, i) => s.raw[i] ?? ""), s.reason]),
  ]);
  return { targets, skipped: skipped.map(({ raw: _raw, ...s }) => s), errorCsv };
}
