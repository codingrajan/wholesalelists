// SPDX-License-Identifier: Apache-2.0 AND MIT
// Based on the Shopify app template, Copyright 2025-present, Shopify Inc. (MIT, licenses/shopify-app-template-MIT.txt)
// Changes Copyright 2026 Rajan Agarwal
import "@shopify/shopify-app-react-router/adapters/node";
import { ApiVersion, AppDistribution, shopifyApp } from "@shopify/shopify-app-react-router/server";
import { PostgreSQLSessionStorage } from "@shopify/shopify-app-session-storage-postgresql";
import { NotConfiguredError, missingConfig } from "./config.server";
import { installShop } from "./db.server";

// The Shopify template builds this object at import time, which throws without keys and takes
// every route down with it. Built lazily instead, so a keyless deploy can still say what is
// missing. Session storage is Supabase Postgres, not the template's SQLite (05 §6, WL-D-002).
function build() {
  const env = process.env;
  return shopifyApp({
    apiKey: env.SHOPIFY_API_KEY,
    apiSecretKey: env.SHOPIFY_API_SECRET || "",
    apiVersion: ApiVersion.October25,
    scopes: env.SCOPES?.split(","),
    appUrl: env.SHOPIFY_APP_URL || "",
    authPathPrefix: "/auth",
    sessionStorage: new PostgreSQLSessionStorage(env.SUPABASE_DB_URL || "", {
      sessionTableName: "shopify_sessions",
    }),
    distribution: AppDistribution.AppStore,
    // Online tokens carry the acting staff member, the actor snapshot every audited price change
    // needs (WL-D-008, WL-D-010).
    useOnlineTokens: true,
    hooks: {
      afterAuth: async ({ session }) => {
        await installShop(session.shop);
      },
    },
    future: {
      expiringOfflineAccessTokens: true,
    },
  });
}

let instance: ReturnType<typeof build> | undefined;

export function shopify(): ReturnType<typeof build> {
  if (!instance) {
    const missing = missingConfig();
    if (missing.length > 0) throw new NotConfiguredError(missing);
    instance = build();
  }
  return instance;
}

export const apiVersion = ApiVersion.October25;
