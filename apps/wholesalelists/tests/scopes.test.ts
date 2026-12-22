// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// 05-security-privacy.md §9: "Requested Shopify scopes match §1 exactly — no scope in the app's
// shopify.app.toml without a line in that table." The table is read from the doc, not retyped.
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");

function scopesFromDoc(): string[] {
  const doc = readFileSync(resolve(repo, "docs/wholesalelists/05-security-privacy.md"), "utf8");
  const section = doc.slice(doc.indexOf("| Scope | Why |"), doc.indexOf("## 2."));
  const scopes: string[] = [];
  for (const line of section.split("\n")) {
    const first = line.split("|")[1] ?? "";
    // Rows whose first cell is "*(none)*" name scopes deliberately NOT requested.
    if (first.includes("(none)")) continue;
    for (const m of first.matchAll(/`([a-z_]+)`/g)) scopes.push(m[1]!);
  }
  return scopes.sort();
}

function scopesFromToml(): string[] {
  const toml = readFileSync(resolve(here, "../shopify.app.toml"), "utf8");
  const m = toml.match(/^scopes\s*=\s*"([^"]*)"/m);
  if (!m) throw new Error("no scopes line in shopify.app.toml");
  return m[1]!
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .sort();
}

describe("requested scopes", () => {
  it("05 §1 table lists the scopes (sanity: the parser found the table)", () => {
    expect(scopesFromDoc().length).toBeGreaterThan(0);
  });

  it("shopify.app.toml requests exactly the 05 §1 scopes", () => {
    expect(scopesFromToml()).toEqual(scopesFromDoc());
  });

  it("never requests write_themes (05 §1, D-040)", () => {
    expect(scopesFromToml()).not.toContain("write_themes");
  });
});
