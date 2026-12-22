// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { defineConfig } from "@playwright/test";

// Runs against the production build with no keys set: the only honest page a keyless build can
// serve is the "not configured" landing. Storefront/admin flows need the dev store (S6+).
const port = Number(process.env.WL_E2E_PORT || 3210);

export default defineConfig({
  testDir: "e2e",
  use: {
    baseURL: `http://localhost:${port}`,
    // Hosts with a preinstalled Chromium that does not match this Playwright's revision (the
    // cloud session) point at it instead of downloading one.
    launchOptions: process.env.PW_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PW_CHROMIUM_EXECUTABLE }
      : {},
  },
  webServer: {
    command: `pnpm run build && PORT=${port} pnpm start`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
