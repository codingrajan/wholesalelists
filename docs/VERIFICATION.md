# What was tested

These checks ran on 22 December 2026 in a fresh copy of this repository, on one Apple Silicon Mac with no service keys. They
show that the code does what its own tests expect, not that it works with real files, accounts or users.

| Check | Result |
|---|---|
| Unit tests (`pnpm test`) | 76 passed, plus 7 that need a database |
| Browser tests (`pnpm test:e2e`) | 1 passed |
| Database checks (`pnpm test:db`, PostgreSQL 16) | 50 passed |
| Install, lint and build | Passed |
| `gitleaks` scan for secrets | None found |

## Not tested

- A Shopify store, the Shopify admin or a real checkout
- The Shopify CLI steps in the README
- Windows, or any browser other than Chromium
- Real users, or an outside security review
