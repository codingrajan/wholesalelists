// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Server configuration read from the environment. A missing key is reported, never papered
// over: routes render an honest "not configured" state instead of a mock (prompt §3.7).

// The keys the Shopify app runtime needs before it can start (05 §6 plus WL-D-005).
export const REQUIRED_KEYS = [
  "SHOPIFY_API_KEY",
  "SHOPIFY_API_SECRET",
  "SHOPIFY_APP_URL",
  "SCOPES",
  "SUPABASE_DB_URL",
] as const;

export type RequiredKey = (typeof REQUIRED_KEYS)[number];

export function missingConfig(env: NodeJS.ProcessEnv = process.env): RequiredKey[] {
  return REQUIRED_KEYS.filter((key) => !env[key]);
}

export class NotConfiguredError extends Error {
  readonly missing: RequiredKey[];

  constructor(missing: RequiredKey[]) {
    super(`WholesaleLists is not configured: missing ${missing.join(", ")}`);
    this.name = "NotConfiguredError";
    this.missing = missing;
  }
}
