// SPDX-License-Identifier: Apache-2.0 AND MIT
// Based on the Shopify app template, Copyright 2025-present, Shopify Inc. (MIT, licenses/shopify-app-template-MIT.txt)
// Changes Copyright 2026 Rajan Agarwal
import type { LoaderFunctionArgs } from "react-router";
import { Form, redirect, useLoaderData } from "react-router";
import { missingConfig } from "../../config.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const missing = missingConfig();

  if (missing.length === 0 && url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { missing };
};

export default function Index() {
  const { missing } = useLoaderData<typeof loader>();

  return (
    <main>
      <h1>WholesaleLists</h1>
      <p>Company price lists with MOQ and case packs for Shopify stores.</p>
      {missing.length > 0 ? (
        <section aria-labelledby="not-configured">
          <h2 id="not-configured">Not configured</h2>
          <p>This deployment is missing: {missing.join(", ")}.</p>
        </section>
      ) : (
        <Form method="post" action="/auth/login">
          <label>
            Shop domain
            <input type="text" name="shop" placeholder="my-shop-domain.myshopify.com" />
          </label>
          <button type="submit">Log in</button>
        </Form>
      )}
    </main>
  );
}
