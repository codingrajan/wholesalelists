// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// The dry-run summary (02 A2, D-028 import contract): the destination list named first, and a final
// line whose arithmetic is computed from the counts — never typed — so it always reconciles.
import type { Plan } from "./plan";

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function describePlan(plan: Plan, listName: string): string[] {
  const c = plan.counts;
  const lines = [
    `Importing into ${listName} (${n(c.before, "variant", "variants")} now).`,
    plan.mode === "merge"
      ? "Merge: updates matching rows, adds new ones, leaves everything else untouched."
      : "Replace: this file becomes the whole list; anything not in it is removed.",
    `${c.changed} updated · ${c.new} added · ${c.unchanged} unchanged.`,
  ];

  if (c.skipped === 0) {
    lines.push("Nothing skipped.");
  } else {
    const at = plan.skipped.map((s) => s.line);
    lines.push(
      `${c.skipped} skipped (${at.length === 1 ? "line" : "lines"} ${at.join(", ")}) — download the error file for the reasons.`,
    );
  }

  if (c.absent > 0) {
    lines.push(
      plan.mode === "merge"
        ? `${c.absent} already in the list but not in this file — kept at ${c.absent === 1 ? "its current price" : "their current prices"}.`
        : `${c.absent} in the list but not in this file — will be removed.`,
    );
  }

  const removed = plan.mode === "replace" ? c.absent : 0;
  const sum = `${c.before} + ${c.new} added${removed ? ` − ${removed} removed` : ""}`;
  lines.push(`After import: ${n(c.after, "variant", "variants")} (${sum}).`);
  return lines;
}
