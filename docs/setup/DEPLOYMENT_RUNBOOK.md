# Chromo deployment and verification

## Local without vendor credentials

Install using `npm ci` on Node.js 24. Run `npm run dev` and open `http://localhost:8788`. Open `/account` directly and check `/api/health` and `/api/me`. Health returns 200 and anonymous identity returns 401. Run `npm run test:pages` for the isolated automated version. Vite's UI server is also available with `npm run dev:ui`.

## Neon and Clerk integration test

1. In Neon, select the intended project and an isolated `development` branch with synthetic data and its own role. Use a separate isolated branch and role for preview. Record the project ID, compute hostname and branch identity in private operator notes. [Neon branching](https://neon.com/docs/guides/branching-neon-cli)
2. Set `NEON_PROJECT_ID` from the dashboard independently of the connection URL. Supply a direct development `DATABASE_URL` with migration privileges and `NEON_API_KEY` through the operator's local environment or secret store. Run `npm run db:migrate:development`. The script verifies the endpoint and named branch in the selected project before applying migrations. Rerun and expect the same migration count. Use a separate least-privileged runtime role with app table access for Pages. Inspect SQL with `npm run db:check` before rehearsal.
3. In Clerk, select your application's development instance. Use the React SDK keys from that instance and configure the exact origin `http://localhost:8788` and any approved preview origin. [Clerk React quickstart](https://clerk.com/docs/react/getting-started/quickstart)
4. Copy `.env.example` to `.env.local` and `.dev.vars.example` to `.dev.vars`. Set only the frontend public key in the first file and use the second for runtime values. Use the exact Clerk issuer, matching public and secret keys, and verified development Neon endpoint. Restart `npm run dev`. Open `/account`, sign in, click **Check account connection**, sign out, and confirm the API requires auth again.
5. With a development session bearer held out of logs and command history, use the same-origin API to GET and PATCH preferences. Send `{"reducedMotion":true}` and then `{"manualLyricOffsetMs":-600}`. Confirm both fields and the incremented revision on a fresh GET. Inspect the row in the intended branch using the test subject, then repeat with a second account and confirm independent results.
6. Use redacted evidence. Capture response status and request ID, branch name, matching endpoint identity, revision, and date. Keep connection strings, tokens, and private bindings out of logs.

## Resend

The mock test covers requests and idempotency. For a live test, obtain approval for a specific owner-controlled recipient and confirm a verified sender domain. Follow Resend's sending-domain setup to verify SPF and DKIM. Use a domain-scoped sending key. Add the local email bindings from the [environment matrix](../architecture/ENVIRONMENT_MATRIX.md) with a new, approved run UUID and temporarily enable email. POST to `/api/email/test` with the configured Clerk user's bearer token. The endpoint uses the configured recipient and fixed text. HTTP 202 means Resend accepted the send. To verify delivery, check the message in Resend. A retry returns the stored outcome without sending again. If the outcome stays pending, reconcile using the Resend dashboard before authorizing another run. Disable email after the test. [Resend setup](https://resend.com/setup.md)

## Cloudflare Pages preview and release

1. Select an approved Cloudflare account and Pages project. Use Git integration or Direct Upload according to that project's release workflow. Before the initial build, review production branch controls and ensure no production deployment starts without approval. Use Node 24, repository root, build command `npm run build`, output `dist`, and Pages Functions from `functions/`. [Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)
2. Review [Wrangler configuration](../../wrangler.jsonc) as a starting point. Keep account-specific configuration outside Git. Add the public Clerk key and `CHROMO_BUILD_ENV` to the appropriate build environment. For a local Direct Upload preview build, also set `CF_PAGES=1` to apply the hosted build checks. Set runtime bindings in their own preview or production scope and use encrypted entries for secrets. Confirm effective bindings after each first deployment. [Pages configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/)
3. Configure the approved preview origin and restrict preview access before using test accounts. Prepare the isolated preview schema from reviewed migrations with `npm run db:migrate:preview` using the preview branch credentials, and verify that the preview runtime role and hostname identify that branch. Run the same smoke and authenticated preference tests on preview. [Pages previews](https://developers.cloudflare.com/pages/configuration/preview-deployments/)
4. Before production, review the production migration SQL and database restore point, confirm the Clerk production instance and redirects, validate the Pages custom domain, and get explicit release approval. Configure a path-preserving redirect from the production `<project>.pages.dev` hostname to the custom domain. Leave preview subdomains outside that redirect. Keep exact API origins in sync. [Pages canonical domain redirect](https://developers.cloudflare.com/pages/how-to/redirect-to-custom-domain/)
5. After an authorized deployment, record the actual deployment ID/URL. Verify the UI root and deep refresh, health, anonymous 401, authenticated account checks, branch-scoped preference round trip, and disabled mail. The Git workflow runs verification only.

## Rollback

- **App release** — Roll Pages back to the last verified deployment and recheck API and asset routing. Rollback leaves the PostgreSQL schema at its current version.
- **Schema** — Prefer a reviewed forward fix. If restore is necessary, stop writes and verify the Neon restore point and destination before switching traffic. The development migration command rejects production.
- **Identity** — Check the Clerk instance, issuer, origin, key mode and expiry against the failed request. The identity endpoint fails closed if a required binding is missing.
- **Mail** — Disable sending and check the stored audit state and Resend dashboard. Pending can mean the provider accepted the request before the connection ended. Reconcile before a new run.
