// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { type DbPool, withShop } from "../app/db.server";

function recordingPool(failOn?: RegExp) {
  const log: { text: string; params?: unknown[] }[] = [];
  let released = 0;
  const pool: DbPool = {
    async connect() {
      return {
        async query(text: string, params?: unknown[]) {
          log.push({ text, params });
          if (failOn?.test(text)) throw new Error("boom");
          return { rows: [], rowCount: 0 };
        },
        release() {
          released++;
        },
      };
    },
  };
  return { pool, log, released: () => released };
}

const actor = { name: "Meera Shah", email: "meera@a-store.example" };

describe("withShop", () => {
  it("sets shop and actor inside the transaction before any work, then commits", async () => {
    const r = recordingPool();
    await withShop("shop-uuid", actor, (q) => q("select 1"), r.pool);
    expect(r.log.map((l) => l.text)).toEqual([
      "begin",
      "select set_config('app.shop_id', $1, true), set_config('app.actor_name', $2, true), set_config('app.actor_email', $3, true)",
      "select 1",
      "commit",
    ]);
    expect(r.log[1]!.params).toEqual(["shop-uuid", "Meera Shah", "meera@a-store.example"]);
    expect(r.released()).toBe(1);
  });

  it("rolls back and releases when the work throws", async () => {
    const r = recordingPool(/^update/);
    await expect(withShop("s", actor, (q) => q("update x"), r.pool)).rejects.toThrow("boom");
    expect(r.log.at(-1)!.text).toBe("rollback");
    expect(r.log.some((l) => l.text === "commit")).toBe(false);
    expect(r.released()).toBe(1);
  });

  it("passes an empty email as '' (the trigger stores null)", async () => {
    const r = recordingPool();
    await withShop("s", { name: "Staff 1", email: null }, async () => null, r.pool);
    expect(r.log[1]!.params).toEqual(["s", "Staff 1", ""]);
  });
});
