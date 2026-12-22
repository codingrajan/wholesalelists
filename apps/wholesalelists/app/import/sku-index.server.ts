// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// SKU → variant ids for an import (WL-D-011: a SKU matching several variants is reported, never
// picked). Shopify's search syntax can match more than the exact SKU, so results are filtered to
// exact equality here; batches keep each search string short.
export type Graphql = (query: string, variables: Record<string, unknown>) => Promise<unknown>;

const QUERY = `#graphql
  query WlSkuIndex($query: String!, $after: String) {
    productVariants(first: 250, query: $query, after: $after) {
      nodes { id sku }
      pageInfo { hasNextPage endCursor }
    }
  }`;

type Page = {
  data?: {
    productVariants: {
      nodes: { id: string; sku: string | null }[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };
};

const quote = (sku: string) => `sku:"${sku.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export async function skuIndex(
  graphql: Graphql,
  skus: string[],
  batch = 40,
): Promise<Map<string, string[]>> {
  const wanted = [...new Set(skus.map((s) => s.trim()).filter(Boolean))];
  const want = new Set(wanted);
  const index = new Map<string, string[]>();
  for (let i = 0; i < wanted.length; i += batch) {
    const query = wanted
      .slice(i, i + batch)
      .map(quote)
      .join(" OR ");
    let after: string | null = null;
    do {
      const page = (await graphql(QUERY, { query, after })) as Page;
      const pv = page.data?.productVariants;
      if (!pv) throw new Error("Shopify did not return product variants for the SKU lookup.");
      for (const n of pv.nodes) {
        if (n.sku && want.has(n.sku)) index.set(n.sku, [...(index.get(n.sku) ?? []), n.id]);
      }
      after = pv.pageInfo.hasNextPage ? pv.pageInfo.endCursor : null;
    } while (after);
  }
  return index;
}
