// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useActionData, useLoaderData, useNavigation } from "react-router";
import { withShop } from "../db.server";
import { createPriceList, listPriceLists } from "../price-lists.server";
import { requireShop } from "../session.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shopId, actor } = await requireShop(request);
  const lists = await withShop(shopId, actor, (q) => listPriceLists(q));
  return { lists };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shopId, actor } = await requireShop(request);
  const form = await request.formData();
  const result = await withShop(shopId, actor, (q) =>
    createPriceList(q, shopId, {
      name: String(form.get("name") ?? ""),
      effectiveFrom: String(form.get("effectiveFrom") ?? ""),
    }),
  );
  if (!result.ok) return { errors: result.errors };
  throw redirect(`/app/price-lists/${result.value}`);
};

const date = (iso: string | null) => (iso ? iso.slice(0, 10) : "—");

export default function PriceLists() {
  const { lists } = useLoaderData<typeof loader>();
  const errors = useActionData<typeof action>()?.errors ?? {};
  const busy = useNavigation().state === "submitting";

  return (
    <s-page heading="Price lists">
      <s-button slot="primary-action" href="/app/price-lists/import-matrix">
        Import a company matrix
      </s-button>
      <s-section heading="New price list">
        <Form method="post">
          <s-stack direction="inline" gap="base">
            <s-text-field name="name" label="Name" error={errors.name} />
            <s-text-field
              name="effectiveFrom"
              label="Live from (optional)"
              placeholder="2026-10-01"
              details="Leave empty to go live now."
              error={errors.effectiveFrom}
            />
          </s-stack>
          <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
            Create list
          </s-button>
        </Form>
      </s-section>

      {lists.length === 0 ? (
        <s-section heading="No price lists yet">
          <s-paragraph>
            Import your first price list, or create one above and add prices variant by variant.
            Companies without a list keep paying your normal prices.
          </s-paragraph>
        </s-section>
      ) : (
        <s-section padding="none">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Name</s-table-header>
              <s-table-header format="numeric">Variants</s-table-header>
              <s-table-header format="numeric">Companies</s-table-header>
              <s-table-header>Live from</s-table-header>
              <s-table-header>Last change</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {lists.map((l) => (
                <s-table-row key={l.id}>
                  <s-table-cell>
                    <s-link href={`/app/price-lists/${l.id}`}>{l.name}</s-link>
                  </s-table-cell>
                  <s-table-cell>{l.variants}</s-table-cell>
                  <s-table-cell>{l.companies}</s-table-cell>
                  <s-table-cell>{l.effectiveFrom ?? "Now"}</s-table-cell>
                  <s-table-cell>{date(l.lastChange)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
