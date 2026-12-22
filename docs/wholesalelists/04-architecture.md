# WholesaleLists — architecture (v1)

> **Read this first.** This is the working spec by [Rajan Agarwal](https://github.com/codingrajan), published so the code
> comments make sense. It describes the intended product, so parts of it were never built, including payments, backups
> and some tests. The [README](../../README.md) says what exists. Codes such as `D-028`, and files that are not in this
> repository, are explained in [REFERENCE-CODES.md](../REFERENCE-CODES.md).

Binding inputs: `01-prd.md` (+ round-2 amendments), `02-ux.md`, `03-design-system.md`, `docs/shared/kernel-approvals.md` (partial-reuse pattern, §3), `payments-and-mor.md`, D-012/013/023/028. Mockups + `tokens.css` are the visual contract.

## 1. Context

**Actors:** merchant staff (embedded admin, Shopify session), trade buyers (storefront, Shopify customer accounts — company contacts), company-side approvers (email-linked, no Shopify login), Shopify platform itself (source of truth for products, customers, companies, orders, billing).
**Shopify surface area:** Admin GraphQL API (Companies, catalogs-read, draft orders, customers), **Functions (product-discount)** for checkout price enforcement (D-012 primary), **theme app extension** — app blocks (price block, volume table, registration form) plus an **app embed block** whose storefront script suppresses the theme's native price for trade contacts and relabels/intercepts checkout for submit-for-approval (D-040; no `write_themes`), **app proxy** (price lookups, registration submit, approver pages), webhooks (app/uninstalled, orders, companies, GDPR-mandatory).
**Our stores:** Supabase (app data: price lists, MOQ, chains, audit) — Shopify session storage per Remix template.

## 2. Containers

```
Shopify Remix app (Vercel or Shopify-recommended host — decide at scaffold; Remix template default)
├── Embedded admin (Polaris)                 Supabase
├── App proxy routes:                        ├── price lists / MOQ / companies-mirror
│   /apps/wl/price  (storefront lookups)     ├── chains + kernel audit_events (chain-eval
│   /apps/wl/register                        │   + audit layers of the kernel ONLY — §3
│   /apps/wl/approve/<token>                 │   of kernel doc: no subject/version tables)
├── Webhook handlers (idempotent)            └── RLS by shop domain (multi-store isolation)
└── Function deploy: product-discount        Shopify Billing API (trial)      
    (reads app metafield/config)             Resend (approver emails) · Sentry
```

**The Function** (checkout enforcement): input = cart + buyer's company id (customer metafield/company contact); config = compact price-list snapshot published to a shop metafield (or Function-owned config) by the app on every list change — the Function cannot call our API, so the app **pushes** resolved prices/MOQ rules into Shopify-side config on write. This is the D-012 riskiest step: M1 session 1 spikes exactly this loop (list in Supabase → metafield snapshot → Function applies at checkout → parity check vs the app-proxy display path — one shared resolution module compiled to both).

## 3. Price resolution (one module, two consumers — the parity spine)

`resolve(companyId, variantId, qty) → {unitPrice, rule, moq, increment, minOrderValue}` — pure TS, compiled into (a) the app-proxy display endpoint and (b) the Function bundle (same source, Function-compatible subset). Nightly parity self-test per store (synthetic cart through both paths; drift alerts merchant + builder — `02-ux.md` §5 made operational). % rules recompute from current base price to the paisa (D-028); MOQ/increment/min-order enforced in cart validation (Function) and stated at PDP (display block).

## 4. Data model (Supabase; RLS by `shop_id` — D-040)

```
shops(id uuid pk, shop_domain text unique not null, access_token_ref, plan, settings jsonb,
      installed_at, uninstalled_at)             -- uuid surrogate: the kernel's tenant_id is uuid (D-040)
price_lists(id, shop_id, name, effective_from, updated_at)
price_entries(id, list_id, variant_id, sku, kind 'fixed'|'pct', value numeric,
              min_qty int, qty_increment int)
companies(id, shop_id, shopify_company_id, name, list_id null, min_order_value numeric null,
          approval_hold bool, registration_state 'pending'|'active'|'rejected')
volume_breaks(id, shop_id, scope jsonb, rows jsonb, assignment jsonb)
approval_rules(id, shop_id, company_id, currency, thresholds jsonb, steps jsonb)   -- kernel chain defs
held_orders(id, shop_id, draft_order_id, company_id, po_number, chain_state jsonb,
            totals_snapshot jsonb, status 'pending'|'approved'|'rejected')
approver_tokens(id, held_order_id, step, email, token_hash, used_at, expires_at) -- single-use (D-023)
audit_events(...)                            -- kernel schema VERBATIM; tenant_id = shops.id (uuid),
                                             -- subject_id uuid = the held_order / company / price_list id (D-040)
registration_requests(id, shop_id, payload jsonb, state, decided_by, note)
import_jobs(id, shop_id, list_id, mode 'merge'|'replace', counts jsonb, error_csv_ref)
```

RLS: every table filtered by `shop_id`, resolved server-side from the Shopify session and set per request as a transaction-local GUC (05 §2, D-040) — browsers never hold a Supabase credential; approver pages go through the token RPC only. `shop/redact` and the uninstall cascade join on `shop_id`, `audit_events.tenant_id` included. Per-store isolation is the tenancy proof-suite contract (ims-desk 05 §2 pattern: store A cannot read store B).

## 5. Core sequences

```
List:    admin CSV → mapping chips → dry-run (applied/skipped/absent vs the NAMED list) →
         merge|replace → price_entries txn (audited) → snapshot pushed to Shopify config → parity test
Buy:     PDP block (app proxy resolve) → cart (Function enforces price + MOQ) → checkout
         — parity exact or Function falls back to draft-order path with honest buyer copy
Approve: rules match (threshold in rule currency, or company approval_hold) → checkout becomes
         "Submit for approval" + PO capture → draft order created + held_orders row →
         kernel chain evaluator resolves step → Resend email w/ single-use token →
         /apps/wl/approve/<token>: totals MIRROR the draft order's own tax/shipping lines
         (D-028 provenance) → approve/reject(comment)/delegate → audit event → final approval
         completes draft order (invoice) with PO on it; rejection returns cart + note
Register: storefront form → app proxy → registration_requests → admin queue →
          approve creates Shopify Company via GraphQL + companies row (audited)
Billing:  Shopify Billing subscription on install (14-day trial); plan gates F4
Uninstall: webhook → mark shop, schedule data retention per 05 doc; GDPR webhooks implemented
```

## 6. ADRs & risks

D-040 (app-embed storefront mechanism; uuid shop surrogate; server-mediated tenancy) joins the list below.

D-012 (Function primary, draft-order fallback — **M1 spike; kill-level escalation if both fail**), D-013 (draft-order approvals), D-023 (MOQ first-class, agency deferral, hold flag, single-use tokens, buying-company chains), D-028 (paisa-exact %, tax mirroring, import reconciliation). **Risks:** Function config size limits vs large lists (snapshot compaction; per-company partitioning if needed — spike measures); metafield propagation latency vs "prices live in 15 min" (measure; UI states "publishing…"); App Store review requirements (billing test mode, GDPR webhooks, listing) tracked as M3 items; approver totals fidelity depends on draft-order tax lines — never computed by us (provenance rule).
