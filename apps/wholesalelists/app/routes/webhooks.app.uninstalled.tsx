// SPDX-License-Identifier: Apache-2.0 AND MIT
// Based on the Shopify app template, Copyright 2025-present, Shopify Inc. (MIT, licenses/shopify-app-template-MIT.txt)
// Changes Copyright 2026 Rajan Agarwal
import type { ActionFunctionArgs } from "react-router";
import { shopify } from "../shopify.server";

// S0 keeps the template's behaviour (drop the shop's sessions). The 30-day retention window,
// shops.uninstalled_at and the deletion cascade are S12/S14 (05 §4).
export const action = async ({ request }: ActionFunctionArgs) => {
  const app = shopify();
  const { shop, session, topic } = await app.authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhooks can repeat after uninstall; the sessions may already be gone.
  if (session) {
    const sessions = await app.sessionStorage.findSessionsByShop(shop);
    await app.sessionStorage.deleteSessions(sessions.map((s) => s.id));
  }

  return new Response();
};
