// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { defineConfig } from "vitest/config";

// Unit tests only; the React Router Vite plugin is not loaded here.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "extensions/*/tests/**/*.test.ts"],
    environment: "node",
  },
});
