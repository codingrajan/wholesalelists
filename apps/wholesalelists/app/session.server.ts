// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Everything an admin loader/action needs: the Admin API client, the shop's id in our database,
// and the staff member acting, as the audit snapshot (WL-D-008, WL-D-010).
import { type Actor, installShop, shopIdFor } from "./db.server";
import { shopify } from "./shopify.server";

type AssociatedUser = { id?: number; first_name?: string; last_name?: string; email?: string };

/** The actor snapshot from an online session; refuses rather than audit an unknown actor. */
export function actorFrom(session: {
  onlineAccessInfo?: { associated_user?: AssociatedUser };
}): Actor {
  const user = session.onlineAccessInfo?.associated_user;
  if (!user) {
    throw new Response("This action needs a signed-in staff member (online session).", {
      status: 403,
    });
  }
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
  return {
    name: name || (user.email ?? `Staff ${user.id ?? "unknown"}`),
    email: user.email ?? null,
  };
}

export async function requireShop(request: Request) {
  const { admin, session } = await shopify().authenticate.admin(request);
  const shopId = (await shopIdFor(session.shop)) ?? (await installShop(session.shop));
  return { admin, session, shopId, actor: actorFrom(session) };
}
