// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Builds the discount Function to WASM when the Shopify CLI is available and the app is linked; otherwise says so and
// exits 0, so `pnpm -r build` stays green on hosts without the CLI (S0 packet item 7). A skip is
// printed, never silent.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const toml = readFileSync(new URL("../shopify.app.toml", import.meta.url), "utf8");
if (/^client_id\s*=\s*""/m.test(toml)) {
  console.log(
    "FUNCTION build SKIPPED: shopify.app.toml has no client_id (run `shopify app config link`)",
  );
  process.exit(0);
}

const probe = spawnSync("shopify", ["version"], { encoding: "utf8" });
if (probe.error || probe.status !== 0) {
  console.log("FUNCTION build SKIPPED: shopify CLI not on PATH (wl-discount WASM not built)");
  process.exit(0);
}

const build = spawnSync(
  "shopify",
  ["app", "function", "build", "--path", "extensions/wl-discount"],
  { stdio: "inherit" },
);
process.exit(build.status ?? 1);
