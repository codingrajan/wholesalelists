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

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
