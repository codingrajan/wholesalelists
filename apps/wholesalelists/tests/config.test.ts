// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { NotConfiguredError, REQUIRED_KEYS, missingConfig } from "../app/config.server";

describe("missingConfig", () => {
  it("names every required key when the environment is empty", () => {
    expect(missingConfig({})).toEqual([...REQUIRED_KEYS]);
  });

  it("names only the keys that are absent or empty", () => {
    const env = Object.fromEntries(REQUIRED_KEYS.map((k) => [k, "set"]));
    env.SUPABASE_DB_URL = "";
    expect(missingConfig(env)).toEqual(["SUPABASE_DB_URL"]);
  });

  it("the error message lists the missing keys", () => {
    expect(new NotConfiguredError(["SCOPES"]).message).toContain("missing SCOPES");
  });
});
