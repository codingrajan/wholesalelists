// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { skuIndex } from "../app/import/sku-index.server";

describe("skuIndex", () => {
  it("batches, follows pages, keeps exact matches only, and reports duplicates", async () => {
    const calls: { query: string; after: unknown }[] = [];
    const graphql = async (_q: string, vars: Record<string, unknown>) => {
      calls.push({ query: String(vars.query), after: vars.after });
      const first = vars.after == null;
      return {
        data: {
          productVariants: {
            nodes: first
              ? [
                  { id: "v1", sku: "A-1" },
                  { id: "v9", sku: "A-10" }, // looser search hit: not asked for
                ]
              : [
                  { id: "v2", sku: "A-1" }, // duplicate SKU in the store
                  { id: "v3", sku: 'B"2' },
                ],
            pageInfo: { hasNextPage: first, endCursor: first ? "c1" : null },
          },
        },
      };
    };
    const index = await skuIndex(graphql, ["A-1", 'B"2', "A-1", " "], 40);
    expect(Object.fromEntries(index)).toEqual({ "A-1": ["v1", "v2"], 'B"2': ["v3"] });
    expect(calls).toEqual([
      { query: 'sku:"A-1" OR sku:"B\\"2"', after: null },
      { query: 'sku:"A-1" OR sku:"B\\"2"', after: "c1" },
    ]);
  });

  it("splits large lookups into batches", async () => {
    const queries: string[] = [];
    const graphql = async (_q: string, vars: Record<string, unknown>) => {
      queries.push(String(vars.query));
      return {
        data: { productVariants: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } },
      };
    };
    await skuIndex(graphql, ["a", "b", "c", "d", "e"], 2);
    expect(queries).toHaveLength(3);
  });

  it("fails loudly when Shopify returns no data (never an empty index that skips every row)", async () => {
    await expect(
      skuIndex(async () => ({ errors: [{ message: "Throttled" }] }), ["a"]),
    ).rejects.toThrow(/did not return/);
  });
});
