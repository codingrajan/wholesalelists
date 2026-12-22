// SPDX-License-Identifier: Apache-2.0 AND MIT
// Based on the Shopify app template, Copyright 2025-present, Shopify Inc. (MIT, licenses/shopify-app-template-MIT.txt)
// Changes Copyright 2026 Rajan Agarwal
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { shopify } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await shopify().authenticate.admin(request);

  return null;
};

// S0 scaffold. The overview and setup checklist are built in S13/S17 against 02-ux.md.
export default function Overview() {
  return (
    <s-page heading="WholesaleLists">
      <s-section heading="Installed">
        <s-paragraph>
          The app is installed. Price lists, company assignment and approvals arrive in later
          builds.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
