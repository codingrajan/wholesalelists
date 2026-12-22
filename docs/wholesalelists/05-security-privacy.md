# WholesaleLists — security & privacy (v1)

> **Read this first.** This is the working spec by [Rajan Agarwal](https://github.com/codingrajan), published so the code
> comments make sense. It describes the intended product, so parts of it were never built, including payments, backups
> and some tests. The [README](../../README.md) says what exists. Codes such as `D-028`, and files that are not in this
> repository, are explained in [REFERENCE-CODES.md](../REFERENCE-CODES.md).

Binding inputs: `04-architecture.md` §4 (data model, RLS-by-shop), `01-prd.md` (+ D-023/D-028), `docs/shared/kernel-approvals.md` §2/§4 (identity levels, audit schema, frozen), `docs/shared/stack.md`, `docs/shared/payments-and-mor.md`.

## 1. Auth model

- **Embedded admin:** Shopify OAuth via the Remix template's built-in session handling — we never see, collect, or hold a merchant password. The access token is the only merchant credential we hold, stored server-side (session storage, §6), never sent to the browser.
- **Approver plane is separate and zero-Shopify-login:** a company approver is a `named_external` actor per kernel doc §2 — identified by a single-use email-link token, with name/email/IP/UA/timestamp captured at the moment of action as part of the audit event, not a user record (04 §5 Approve sequence). No Shopify account, no Supabase Auth user, ever created for an approver.
- **Storefront buyers** are Shopify customers; identity for pricing/approval routing comes from the app-proxy request's logged-in customer id (Shopify-signed), resolved to a company contact — we never run our own buyer login.
- **Scope minimalism (role 6 KRA; App Store review checks this line by line).** Request exactly what F1–F5 need, nothing speculative:

| Scope | Why | What we deliberately don't ask for |
|---|---|---|
| `read_products` | Resolve variant/SKU + base price for CSV matching and the `resolve()` module (04 §3) | `write_products` — the app never edits a product or variant |
| `read_companies`, `write_companies` | Create/read Companies + contacts for registration (F3) and list assignment (F1) | — |
| `read_customers` | Map the app-proxy's logged-in customer id to a company contact for price/approval routing | Any customer PII beyond the id needed for that lookup |
| `read_draft_orders`, `write_draft_orders` | Create and complete the draft order behind "Submit for approval" (F4) and the Function-fallback path | — |
| `read_orders` | Webhook order topics (parity reference, audit context) | `write_orders` — Shopify owns the order lifecycle end to end (kernel doc §3) |
| `write_discounts` | Install/manage the Function-based product-discount that enforces list/volume prices (D-012) | — |
| *(none)* `write_themes` | Not requested — both the app blocks and the app embed block (D-040) are enabled by the merchant in the theme editor, never written by the app; the embed's script is the extension's own asset, not a theme edit | avoids a scope with no matching feature, the single fastest way to fail review |

## 2. Tenancy + RLS proofs

Tenancy is **server-mediated (D-040)**: the browser never holds a Supabase credential. The Remix server — the only holder of the Shopify session — is the sole Supabase client for merchant traffic, connecting as a dedicated `app_server` role (RLS enforced; **not** the service role, which stays scoped to the OAuth callback, webhooks and cron per §6). Every request runs inside a transaction that sets the shop once, and a `security definer` helper reads it back:

```sql
-- per request, inside the transaction, from the Remix loader/action:
select set_config('app.shop_id', $1::text, true);   -- $1 = shops.id resolved from the Shopify session

create schema if not exists app;
create function app.current_shop_id() returns uuid
language sql security definer stable
set search_path = pg_catalog, app as $$
  select nullif(current_setting('app.shop_id', true), '')::uuid
$$;
revoke all on function app.current_shop_id() from public;
grant execute on function app.current_shop_id() to app_server;
```

An unset GUC yields `null`, so every policy fails **closed** — closed for the request, not for the product: the server sets it on every path, and a missing value is a bug the RLS suite catches, never a reason to reach for the service-role key. Pinned `search_path`, schema-qualified objects and revoke-before-grant follow the ims-desk hardened snippet (verified there on PostgreSQL 16.14; the platform default-privilege behaviour it relies on is inherited from that measurement, not re-measured here).

| Table (04 §4) | Policy | Notes |
|---|---|---|
| `shops` | `id = app.current_shop_id()` | write path is the OAuth callback only (service role) |
| `price_lists`, `price_entries`, `companies`, `volume_breaks`, `approval_rules`, `held_orders`, `registration_requests`, `import_jobs` | `shop_id = app.current_shop_id()` | one policy shape, no exceptions |
| `approver_tokens` | **no RLS-by-shop select at all** | approvers hold no app session; access is exclusively through a security-definer RPC keyed on token hash, not a table grant — see below |
| `audit_events` | `tenant_id = app.current_shop_id()` for select (uuid = uuid — the D-040 surrogate is what makes this join exist); **no insert/update/delete policy** | kernel schema verbatim (frozen); writes only via the kernel trigger |

**Written test contract, store-A-cannot-read-store-B (ims-desk 05 §2 pattern, restated as the M2 gate item, not a nice-to-have):** for every shop-scoped table, seed two shops with one row each, connect as `app_server` with `app.shop_id` set to A, assert `select *` returns only A's row and a write targeting B's `shop_id` is rejected; then with the GUC unset, assert every table returns zero rows (fail-closed). File: `apps/wholesalelists/tests/rls/*.test.ts`, one per table, run against local `supabase start` in CI.

**Approver-token test contract (separate suite — this is the product's other tenancy boundary):**
1. **Single-use:** approve or reject once → `used_at` set → replaying the same token is rejected, not silently no-op.
2. **Step-bound:** a token minted for step 1 is rejected against step 2, even for the same `held_order` and the same approver email.
3. **Cross-order rejection:** a token minted for `held_order` A is rejected when presented against `held_order` B.

File: `apps/wholesalelists/tests/approver-tokens.test.ts`. This suite matters more than the RLS suite for this product — the approver surface is the one place an unauthenticated party gets write access at all.

## 3. Data classification + retention

- **Merchant price lists are the confidential asset.** Every price-list create/edit/import is a kernel-audited event (D-023, PRD F1) — `subject_id` = list or entry, no state machine involved, just the audit-log schema and hash chain used directly as an append-only ledger of who changed what price when. Registration decisions (F3) and approval-chain transitions (F4, via `held_orders`) are audited the same way, so `audit_events` carries three distinct subject kinds in this product, all sharing one schema.
- **Buyer PII is minimal by design:** company contact name/email (needed to route and identify approvers), PO numbers captured at submit. No payment data, no address book beyond what Shopify Companies already stores on Shopify's side — we mirror, we don't originate.
- **GDPR-mandatory webhooks — an App Store hard requirement, not a nice-to-have:** `customers/redact`, `shop/redact`, `customers/data_request` implemented with tests asserting the correct row-level effect (redact scrubs `companies`/`registration_requests` fields tied to that customer id; `shop/redact` triggers the same hard-delete cascade as §4; `data_request` returns what we hold, not a stub 200). Missing or fake-implementing any one of these three is a listed reason for App Store rejection.

## 4. Retention

- **Uninstall → 30-day reinstall window → hard delete.** On `app/uninstalled`, mark the shop row (`uninstalled_at`), stop all writes except the reinstall path. Reinstalling within 30 days restores full state (lists, companies, approval rules) — no re-setup. At day 30: hard delete cascading `shops → price_lists, price_entries, companies, volume_breaks, approval_rules, held_orders, approver_tokens, registration_requests, import_jobs, audit_events`.
- **`deletion_log` pattern (ims-desk 05 §3, reused verbatim):** one row survives the cascade, in a table outside it since `audit_events` itself is cascaded away: `{action: 'shop:deleted', shop_domain, trigger: 'uninstall_expiry'|'gdpr_redact', timestamp, row_counts}`, no payload — proof a deletion happened without retaining what was deleted.
- **Audit-trigger interaction (WL-D-008, for S14):** the price-change audit trigger fires on every row the shops cascade deletes and refuses to run without an actor — the retention/redact routine sets `app.actor_kind = 'system'` and `app.actor_name` first, and deletes the tenant's `audit_events` only *after* the cascade (the cascade itself writes audit rows); the probe asserts zero rows for the tenant afterwards.
- **GDPR redact requests are honored inside 30 days** of receipt (Shopify's own compliance SLA for `customers/redact`/`shop/redact`), independent of and typically faster than the uninstall window above — a redact request during an active install still executes the scrub immediately, it doesn't wait for uninstall.

## 5. Audit / integrity

- Kernel schema and hash chain (kernel doc §4, frozen) cover both consumers in this product: the chain evaluator's state transitions on `held_orders` (F4) and the plain audit-log use for price-list and registration mutations (no state machine, just append-only rows on the same table — kernel doc §3's "partial reuse" boundary).
- `actor_id` is always null in this product: there are no Supabase Auth users; merchant staff are identified by the name/email snapshot from the Shopify session (WL-D-008).
- Actor kinds actually used: `authenticated` (merchant staff, Shopify session), `named_external` (approver, token-identified — the proofline pattern, not ims-desk's `system`). **No `system`/deemed actor in v1** — wholesalelists carries no statutory clock (kernel doc §3 table: "optional reminder" only), so there is nothing for the kernel to transition on its own.
- **Scope honesty, restated per product as kernel doc §4 requires:** tamper-evident within our database — a merchant or approver can verify one order's or one price list's chain. Not notarised, no external timestamp authority, no blockchain anchor. If a merchant's dispute needs court-admissible proof, that's out of v1 scope.

## 6. Secrets & keys

`.env.example` (apps/wholesalelists):

| Key | Scope | Notes |
|---|---|---|
| `SHOPIFY_API_KEY` | public (embedded app id) | safe client-side, identifies the app |
| `SHOPIFY_API_SECRET` | server-only | signs OAuth token exchange **and** verifies every webhook HMAC and every app-proxy request signature — one secret, two verification uses, never in a client bundle |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | public | RLS is the actual boundary |
| `SUPABASE_SERVICE_ROLE_KEY` | server-only | webhook handlers and cron routes only, never importable by a client component |
| `RESEND_API_KEY` | server-only | approver emails, weekly digest |
| `SENTRY_DSN` | public (client) + server DSN | not a secret by design |
| `CRON_SECRET` | server-only | guards the nightly-parity and keep-alive cron routes from a stray GET |

Also in `.env.example` (WL-D-005, operational, no new service): `SUPABASE_DB_URL` (server-only — the `app_server` login, RLS enforced; backs session storage), `SHOPIFY_APP_URL`, `SCOPES`.

- **Webhook HMAC verification on every Shopify webhook, no exceptions** — including the three GDPR ones, which are the easiest to under-verify because they're rarely fired in dev. Unverified requests get a 400, payload not logged.
- **App-proxy signature verification on every proxy request** (`/apps/wl/*`) using the same `SHOPIFY_API_SECRET` — this is the storefront's only trust boundary and doubles as the anti-request-forgery control (§8).
- **Session storage** holds the shop's access token server-side only, per the Remix template's session-storage interface (Supabase-backed, not the default file/SQLite dev store) — never exposed to a client bundle or RSC path that renders to the browser.

## 7. PCI scope

**None.** Shopify Billing API handles all subscription charges; Shopify Checkout handles all buyer payment. Card data never touches app code, logs, or Supabase, anywhere. The Function only adjusts a line price — it never sees a payment method.

## 8. Threat notes

| Threat | Mitigation |
|---|---|
| Webhook spoofing | HMAC verification (`SHOPIFY_API_SECRET`) on every inbound webhook before touching the DB |
| App-proxy request forgery | Every proxy route verifies Shopify's signed query params before executing a lookup or write — no proxy endpoint trusts an unsigned request |
| Approver-token brute force | Tokens are 128-bit random, stored hashed (never plaintext) in `approver_tokens`, rate-limited per token/IP on the approval RPC |
| Function-config tampering | The shop metafield the Function reads is written only by the app's own access token (write_discounts scope path) — no client-writable path to that config exists |
| Price-scraping via the proxy price-lookup endpoint | Requires a logged-in Shopify customer id on every request (no anonymous lookups) plus a per-customer rate limit |

## 9. M2 checklist

- [ ] RLS test suite green (§2), one file per shop-scoped table, CI against local `supabase start`.
- [ ] Approver-token test suite green (§2): single-use, step-bound, cross-order rejection all asserted, not just single-use.
- [ ] Requested Shopify scopes match §1 exactly — no scope in the app's `shopify.app.toml` without a line in that table.
- [ ] `customers/redact`, `shop/redact`, `customers/data_request` implemented with tests asserting the actual row-level effect.
- [ ] Retention cascade implemented: 30-day reinstall window → hard delete, `deletion_log` row surviving the cascade (§4).
- [ ] `.env.example` matches §6; CI check confirms `SUPABASE_SERVICE_ROLE_KEY` and `SHOPIFY_API_SECRET` appear only under `app/api/` (or the Remix-equivalent server-only path).
- [ ] Webhook HMAC verification has a unit test for a tampered-signature request returning 400, run against all webhook topics including the three GDPR ones.
- [ ] App-proxy signature verification has an equivalent test.

## Judgment calls

1. **30-day reinstall/retention window** (vs ims-desk's 90) is this doc's own default, not derived from a binding source — chosen because Shopify apps see faster reinstall-or-abandon behaviour than CA-firm subscriptions and because Shopify's own GDPR-redact SLA is 30 days, so one number covers both. Worth a second look once real uninstall data exists.
2. **The exact scope list in §1** is this doc's judgment call, built from what F1–F5 actually do rather than copied from a template — it should be re-verified against the App Store's own scope-justification form at submission, since reviewers read the requested-scopes list before they read anything else.
3. **`named_external` reused from proofline, not `system`/deemed from ims-desk**, for the approver actor kind — inferred from kernel doc §3's "optional reminder" (no deemed clock) rather than stated outright in 04; flag if a future deadline/auto-escalation feature gets added to F4, since that would need a real clock and a `system` actor this doc doesn't currently provision for.
