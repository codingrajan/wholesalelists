# WholesaleLists

An unfinished Shopify app for giving each wholesale customer their own price list. Created by
[Rajan Agarwal](https://github.com/codingrajan).

> **This has never run in a Shopify store.** The checkout discount function is a placeholder that changes no prices, and the
> theme extension shows nothing yet.

## What is built

- **Price rules:** one function that works out a customer's price from fixed prices or a percentage off, exact to the paisa,
  with minimum quantities, order steps and minimum order value (`apps/wholesalelists/shared/pricing`). No screen sets the minimum order value
  yet.
- **Price lists:** admin screens and database code to create and edit them, with every change logged
- **CSV import:** one list at a time. It shows a plan before it writes anything. Importing a grid with one column per company
  is written too, but it needs companies, which cannot be added yet.
- **Database:** tables and access rules that keep shops apart

## What is not built or not proven

- **Companies cannot be added, so a price list cannot be given to a customer yet.**
- Prices in the shop and at checkout, volume breaks, company sign-up, order approval and billing
- Shopify's required privacy webhooks for customer and shop data
- The admin and import screens have never been seen inside Shopify's admin
- Product lookup was tested only with a stand-in for Shopify's API

## Run it

You need [Node.js](https://nodejs.org) 22.13 or newer, [pnpm](https://pnpm.io) 11, a Shopify Partner account, a development store, the [Shopify CLI](https://shopify.dev/docs/api/shopify-cli) and a
PostgreSQL database.

Apply the files in `apps/wholesalelists/supabase/migrations` to the database in name order. They create a role called `app_server`; give it a
login and a password, and use it in the database address in `.env`. Then:

```bash
git clone https://github.com/codingrajan/wholesalelists.git
cd wholesalelists
pnpm install
cd apps/wholesalelists
shopify app config link         # fills in client_id and the app address
cp .env.example .env            # then fill in the values; each is explained there
shopify app dev
```

These steps have not been tested from start to finish.

## Test it

From the top folder of the repository. No Shopify account is needed:

```bash
pnpm test        # unit tests; the ones that need a database are skipped
pnpm test:db     # database rules and those skipped tests; needs PostgreSQL 16
```

[docs/VERIFICATION.md](docs/VERIFICATION.md) lists what was tested before release and what was not.

## Where things are

| Folder | Contents |
|---|---|
| `apps/wholesalelists/shared/pricing` | Price rules, shared by the app and the checkout function |
| `apps/wholesalelists/app` | Admin screens, import and database code |
| `apps/wholesalelists/extensions` | Placeholder checkout function and theme extension |
| `apps/wholesalelists/supabase/migrations` | Database tables and access rules |

## Documentation

- [Architecture](docs/wholesalelists/04-architecture.md) and [security and privacy](docs/wholesalelists/05-security-privacy.md): the working
  specs, including parts that were never built
- [What was tested](docs/VERIFICATION.md)
- [Codes in the comments](docs/REFERENCE-CODES.md), such as `D-050` and `04 §4`
- [Contributing](CONTRIBUTING.md) and [security](SECURITY.md)

## Licence and credit

Copyright 2026 Rajan Agarwal. Licensed under the [Apache License 2.0](LICENSE). You may use, change and sell it, including in
closed-source products. The software comes with no warranty.

**If you distribute this code or something built from it, you must** include the [LICENSE](LICENSE), keep the copyright lines
in the source files, include the attribution in [NOTICE](NOTICE), and say which files you changed.

**If you only run it as a hosted service, please credit it anyway:**

> Built with [WholesaleLists](https://github.com/codingrajan/wholesalelists) by [Rajan Agarwal](https://github.com/codingrajan).

[CREDITS.md](CREDITS.md) explains this in full. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists what belongs to
others. Not affiliated with Shopify.

## Related projects

- [IMS Desk](https://github.com/codingrajan/ims-desk): GST invoice matching worklist
- [Proofline](https://github.com/codingrajan/proofline): design proofs through private links
- [Motionchart](https://github.com/codingrajan/motionchart): animated charts exported as video
- [Approvals](https://github.com/codingrajan/approvals): groundwork for approval chains in Slack
