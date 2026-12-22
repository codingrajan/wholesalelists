// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useActionData, useLoaderData } from "react-router";
import { withShop } from "../db.server";
import { type VariantInfo, rowView } from "../price-list-view";
import {
  deleteEntry,
  deletePriceList,
  getPriceList,
  setEntry,
  updatePriceList,
} from "../price-lists.server";
import { requireShop } from "../session.server";

const VARIANTS = `#graphql
  query WlVariants($ids: [ID!]!) {
    nodes(ids: $ids) { ... on ProductVariant { id price displayName } }
  }`;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin, shopId, actor } = await requireShop(request);
  const list = await withShop(shopId, actor, (q) => getPriceList(q, params.id!));
  if (!list) throw new Response("Price list not found", { status: 404 });

  // Base prices come live from Shopify: the variant's `price`, never compare-at (WL-D-007).
  const variants = new Map<string, VariantInfo>();
  for (let i = 0; i < list.entries.length; i += 250) {
    const ids = list.entries.slice(i, i + 250).map((e) => e.variantId);
    const res = await admin.graphql(VARIANTS, { variables: { ids } });
    const json = (await res.json()) as {
      data?: { nodes: ({ id: string; price: string; displayName: string } | null)[] };
    };
    for (const n of json.data?.nodes ?? []) {
      if (n) variants.set(n.id, { title: n.displayName, price: n.price });
    }
  }
  const rows = list.entries.map((e) => rowView(e, variants.get(e.variantId) ?? null));
  return { list: { id: list.id, name: list.name, effectiveFrom: list.effectiveFrom }, rows };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { shopId, actor } = await requireShop(request);
  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? "");
  const listId = params.id!;

  switch (field("intent")) {
    case "rename": {
      const r = await withShop(shopId, actor, (q) =>
        updatePriceList(q, listId, { name: field("name"), effectiveFrom: field("effectiveFrom") }),
      );
      return r.ok ? { ok: "Saved." } : { errors: r.errors };
    }
    case "delete-list":
      // Two steps: the first submit only asks; nothing is deleted until the merchant confirms.
      return { confirmDelete: true };
    case "delete-list-confirmed": {
      const r = await withShop(shopId, actor, (q) => deletePriceList(q, listId));
      if (!r.ok) return { errors: r.errors };
      throw redirect("/app/price-lists");
    }
    case "set-entry": {
      const r = await withShop(shopId, actor, (q) =>
        setEntry(q, shopId, listId, {
          variantId: field("variantId"),
          sku: field("sku"),
          kind: field("kind"),
          value: field("value"),
          minQty: field("minQty"),
          increment: field("increment"),
        }),
      );
      return r.ok ? { ok: "Price saved." } : { errors: r.errors, variantId: field("variantId") };
    }
    case "delete-entry": {
      await withShop(shopId, actor, (q) => deleteEntry(q, listId, field("variantId")));
      return { ok: "Row removed." };
    }
    default:
      throw new Response("Unknown action", { status: 400 });
  }
};

export default function PriceListDetail() {
  const { list, rows } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const errors = (result && "errors" in result ? result.errors : undefined) ?? {};
  const shopify = useAppBridge();
  const [picked, setPicked] = useState<{ id: string; sku: string; title: string } | null>(null);

  async function pickVariant() {
    const selection = (await shopify.resourcePicker({ type: "variant", multiple: false })) as
      | { id: string; sku?: string; displayName?: string; title?: string }[]
      | undefined;
    const v = selection?.[0];
    if (v) setPicked({ id: v.id, sku: v.sku ?? "", title: v.displayName ?? v.title ?? v.id });
  }

  return (
    <s-page heading={list.name}>
      <s-link slot="breadcrumb-actions" href="/app/price-lists">
        Price lists
      </s-link>
      <s-button slot="primary-action" href={`/app/price-lists/${list.id}/import`}>
        Import CSV
      </s-button>
      {result && "confirmDelete" in result && (
        <s-banner tone="warning" heading={`Delete ${list.name}?`}>
          <s-paragraph>
            Its prices are removed for good. The change history stays in the audit log.
          </s-paragraph>
          <Form method="post">
            <input type="hidden" name="intent" value="delete-list-confirmed" />
            <s-button type="submit" tone="critical">
              Delete permanently
            </s-button>
          </Form>
        </s-banner>
      )}
      {errors.list && (
        <s-banner tone="critical" heading="Not deleted">
          {errors.list}
        </s-banner>
      )}

      <s-section heading="Prices">
        {rows.length === 0 ? (
          <s-paragraph>No prices in this list yet. Add a variant below.</s-paragraph>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Variant</s-table-header>
              <s-table-header>Rule</s-table-header>
              <s-table-header format="numeric">Base price</s-table-header>
              <s-table-header format="numeric">List price today</s-table-header>
              <s-table-header>Quantity</s-table-header>
              <s-table-header>Actions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rows.map((r) => (
                <s-table-row key={r.variantId}>
                  <s-table-cell>
                    <s-stack direction="block" gap="small-500">
                      <s-text>{r.title}</s-text>
                      {r.sku && <s-text color="subdued">{r.sku}</s-text>}
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>{r.rule}</s-table-cell>
                  <s-table-cell>{r.base ?? "—"}</s-table-cell>
                  <s-table-cell>
                    {r.today ?? "Variant not found"}
                    {r.clamped && <s-badge tone="warning">Above base — buyer pays base</s-badge>}
                  </s-table-cell>
                  <s-table-cell>{r.quantity}</s-table-cell>
                  <s-table-cell>
                    <Form method="post">
                      <input type="hidden" name="intent" value="delete-entry" />
                      <input type="hidden" name="variantId" value={r.variantId} />
                      <s-button type="submit" variant="tertiary" tone="critical">
                        Remove
                      </s-button>
                    </Form>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading="Add or change a price">
        <Form method="post">
          <input type="hidden" name="intent" value="set-entry" />
          <input type="hidden" name="variantId" value={picked?.id ?? ""} />
          <input type="hidden" name="sku" value={picked?.sku ?? ""} />
          <s-stack direction="block" gap="base">
            <s-stack direction="inline" gap="base">
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: s-button renders a native button; Enter and Space fire click */}
              <s-button onClick={pickVariant}>
                {picked ? "Change variant" : "Choose variant"}
              </s-button>
              <s-text>{picked ? picked.title : "No variant chosen"}</s-text>
            </s-stack>
            {errors.variantId && <s-text tone="critical">{errors.variantId}</s-text>}
            <s-stack direction="inline" gap="base">
              <s-select name="kind" label="Rule" error={errors.kind}>
                <s-option value="pct">% off base price</s-option>
                <s-option value="fixed">Fixed price (₹)</s-option>
              </s-select>
              <s-text-field name="value" label="Value" error={errors.value} />
              <s-text-field
                name="minQty"
                label="Minimum quantity"
                placeholder="1"
                error={errors.minQty}
              />
              <s-text-field
                name="increment"
                label="Pack size"
                placeholder="1"
                error={errors.increment}
              />
            </s-stack>
            <s-paragraph>
              % off is worked out from the variant's current price, to the paisa. Checkout does not
              use these prices yet. Quantities are the minimum, then steps of the pack size (min 10,
              pack 6 → 10, 16, 22).
            </s-paragraph>
            <s-button type="submit" variant="primary">
              Save price
            </s-button>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading="List settings">
        <Form method="post">
          <input type="hidden" name="intent" value="rename" />
          <s-stack direction="inline" gap="base">
            <s-text-field name="name" label="Name" defaultValue={list.name} error={errors.name} />
            <s-text-field
              name="effectiveFrom"
              label="Live from (optional)"
              defaultValue={list.effectiveFrom ?? ""}
              error={errors.effectiveFrom}
            />
          </s-stack>
          <s-button type="submit">Save settings</s-button>
        </Form>
        <Form method="post">
          <input type="hidden" name="intent" value="delete-list" />
          <s-button type="submit" tone="critical" variant="tertiary">
            Delete list
          </s-button>
        </Form>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
