// SPDX-License-Identifier: Apache-2.0 AND MIT
// Based on the Shopify app template, Copyright 2025-present, Shopify Inc. (MIT, licenses/shopify-app-template-MIT.txt)
// Changes Copyright 2026 Rajan Agarwal
import type { ActionFunctionArgs } from "react-router";
import { shopify } from "../shopify.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const app = shopify();
  const { payload, session, topic, shop } = await app.authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  const current = payload.current as string[];
  if (session) {
    session.scope = current.toString();
    await app.sessionStorage.storeSession(session);
  }
  return new Response();
};
