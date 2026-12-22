// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// The server's only database path (D-040, WL-D-005): a pool on the app_server login, and every
// merchant request inside one transaction that sets the shop and the acting staff member first.
// RLS reads app.shop_id; the 0002 audit trigger reads app.actor_*. Nothing here ever uses the
// service-role key.
import pg from "pg";

export type Rows = { rows: Record<string, unknown>[]; rowCount: number | null };
export type Query = (text: string, params?: unknown[]) => Promise<Rows>;
export type DbClient = { query: Query; release(): void };
export type DbPool = { connect(): Promise<DbClient> };

/** A snapshot of who is acting, taken from the Shopify session (WL-D-010). */
export type Actor = { name: string; email: string | null };

let pool: pg.Pool | undefined;

export function getPool(): DbPool {
  if (!pool) {
    const connectionString = process.env.SUPABASE_DB_URL;
    if (!connectionString) throw new Error("SUPABASE_DB_URL is not set");
    pool = new pg.Pool({ connectionString, max: 3 });
  }
  return pool as unknown as DbPool;
}

export async function withShop<T>(
  shopId: string,
  actor: Actor,
  fn: (q: Query) => Promise<T>,
  p: DbPool = getPool(),
): Promise<T> {
  const client = await p.connect();
  const q: Query = (text, params) => client.query(text, params);
  try {
    await q("begin");
    await q(
      "select set_config('app.shop_id', $1, true), set_config('app.actor_name', $2, true), set_config('app.actor_email', $3, true)",
      [shopId, actor.name, actor.email ?? ""],
    );
    const result = await fn(q);
    await q("commit");
    return result;
  } catch (error) {
    await q("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** shops.id for a Shopify-verified domain, registering the shop on first sight (WL-D-009). */
export async function installShop(domain: string, p: DbPool = getPool()): Promise<string> {
  const client = await p.connect();
  try {
    const { rows } = await client.query("select app.install_shop($1) as id", [domain]);
    return String(rows[0]!.id);
  } finally {
    client.release();
  }
}

export async function shopIdFor(domain: string, p: DbPool = getPool()): Promise<string | null> {
  const client = await p.connect();
  try {
    const { rows } = await client.query("select app.shop_id_for($1) as id", [domain]);
    return rows[0]?.id ? String(rows[0].id) : null;
  } finally {
    client.release();
  }
}
