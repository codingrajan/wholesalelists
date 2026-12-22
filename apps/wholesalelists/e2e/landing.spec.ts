// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { expect, test } from "@playwright/test";

test("a keyless build says it is not configured and names what is missing", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Not configured" })).toBeVisible();
  await expect(page.getByText(/missing: .*SHOPIFY_API_KEY/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in" })).toHaveCount(0);
});
