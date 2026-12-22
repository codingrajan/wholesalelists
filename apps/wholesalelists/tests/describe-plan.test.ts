// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { describePlan } from "../app/import/describe";
import type { Plan } from "../app/import/plan";

const plan = (
  mode: "merge" | "replace",
  c: Partial<Plan["counts"]>,
  lines: number[] = [],
): Plan => {
  const counts = {
    before: 42,
    after: 0,
    new: 3,
    changed: 35,
    unchanged: 0,
    skipped: lines.length,
    absent: 4,
    ...c,
  };
  counts.after = counts.before + counts.new - (mode === "replace" ? counts.absent : 0);
  return {
    mode,
    changes: [],
    absent: [],
    removed: [],
    skipped: lines.map((line) => ({ line, sku: "x", reason: "r" })),
    errorCsv: "",
    counts,
  };
};

describe("describePlan", () => {
  it("merge: names the list, and the arithmetic adds up — 42 + 3 added = 45 (not 42)", () => {
    expect(describePlan(plan("merge", {}, [12, 19, 27, 40]), "Distributor A")).toEqual([
      "Importing into Distributor A (42 variants now).",
      "Merge: updates matching rows, adds new ones, leaves everything else untouched.",
      "35 updated · 3 added · 0 unchanged.",
      "4 skipped (lines 12, 19, 27, 40) — download the error file for the reasons.",
      "4 already in the list but not in this file — kept at their current prices.",
      "After import: 45 variants (42 + 3 added).",
    ]);
  });

  it("replace: removed rows are counted out — 42 + 3 − 4 = 41", () => {
    expect(describePlan(plan("replace", {}), "Distributor A")).toEqual([
      "Importing into Distributor A (42 variants now).",
      "Replace: this file becomes the whole list; anything not in it is removed.",
      "35 updated · 3 added · 0 unchanged.",
      "Nothing skipped.",
      "4 in the list but not in this file — will be removed.",
      "After import: 41 variants (42 + 3 added − 4 removed).",
    ]);
  });

  it("singular forms read right", () => {
    const lines = describePlan(
      plan("merge", { before: 1, new: 1, changed: 0, absent: 1 }, [2]),
      "L",
    );
    expect(lines[0]).toBe("Importing into L (1 variant now).");
    expect(lines[3]).toBe("1 skipped (line 2) — download the error file for the reasons.");
    expect(lines[4]).toBe(
      "1 already in the list but not in this file — kept at its current price.",
    );
  });
});
