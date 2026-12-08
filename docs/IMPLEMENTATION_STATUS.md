# Chromo infrastructure status

This repository contains the account shell, the Pages API, and infrastructure verification. Use the [deployment runbook](setup/DEPLOYMENT_RUNBOOK.md) to configure a separate installation. Keep provider project IDs, private design references, and deployment records in the operator's local notes.

| Integration | Verification |
| --- | --- |
| React/Vite and Pages Functions | The local Pages smoke checks health, API routing and authorization gates, SPA fallback, static assets, and isolation of server bindings from the client bundle. |
| Neon PostgreSQL | The integration suite applies the checked-in migration to isolated PGlite PostgreSQL and verifies preference creation, reads, updates, concurrent patches, and user isolation. Hosted preference persistence was also verified on an isolated Neon preview branch. |
| Neon migration targeting | Mocked management responses exercise the configured project ID, direct endpoint hostname, and branch checks. Migration commands allow isolated development and preview branches. |
| Clerk | The backend SDK verifies locally signed session fixtures, with tests for signature, expiry, issuer, authorized party, and audience. Hosted preview sign-in, identity checks, and sign-out were also verified with a development test account. |
| Resend | Mocked HTTPS tests cover the fixed payload, provider rejection, ambiguous outcomes, and concurrent idempotency. Live email delivery remains unverified. |
| CI | The GitHub workflow verifies the repository without deploying it. |
| Product and lifecycle integrations | The webhook tables reserve schema. Product providers, live webhooks, account deletion, and visualizer features remain separate from the infrastructure foundation. |

## Reproduce the local checks

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run db:check
npm run build
npm run test:pages
```

The application and automated tests run without provider credentials. Hosted verification and actual migration runs require an independently configured preview or development environment.
