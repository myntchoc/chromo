# Chromo deployment and verification

## Local without vendor credentials

Install using `npm ci` on Node.js 24. Run `npm run dev` and open `http://localhost:8788`. Open `/account` directly and check `/api/health` and `/api/me`. Health returns 200 and anonymous identity returns 401. Run `npm run test:pages` for the isolated automated version. Vite's UI server is also available with `npm run dev:ui`.

## Neon and Clerk integration test

1. In Neon, select the intended project and an isolated `development` branch with synthetic data and its own role. Use a separate isolated branch and role for preview. Record the project ID, compute hostname and branch identity in private operator notes. [Neon branching](https://neon.com/docs/guides/branching-neon-cli)
2. Set `NEON_PROJECT_ID` from the dashboard independently of the connection URL. Supply a direct development `DATABASE_URL` with migration privileges and `NEON_API_KEY` through the operator's local environment or secret store. The migration URL accepts `sslmode=require` and optionally `channel_binding=require`, with each option supplied once. Run `npm run db:migrate:development`. The script verifies the endpoint and named branch in the selected project before applying migrations. Rerun and expect the same migration count. Use a separate least-privileged runtime role with app table access for Pages. Inspect SQL with `npm run db:check` before rehearsal.
3. In Clerk, select your application's development instance. Use the React SDK keys from that instance and configure the exact origin `http://localhost:8788` and any approved preview origin. [Clerk React quickstart](https://clerk.com/docs/react/getting-started/quickstart)
4. Copy `.env.example` to `.env.local` and `.dev.vars.example` to `.dev.vars`. Set only the frontend public key in the first file and use the second for runtime values. Use the exact Clerk issuer, matching public and secret keys, and verified development Neon endpoint. Restart `npm run dev`. Open `/account`, sign in, click **Check account connection**, sign out, and confirm the API requires auth again.
5. With a development session bearer held out of logs and command history, use the same-origin API to GET and PATCH preferences. Send `{"reducedMotion":true}` and then `{"manualLyricOffsetMs":-600}`. Confirm both fields and the incremented revision on a fresh GET. Inspect the row in the intended branch using the test subject, then repeat with a second account and confirm independent results.
6. Use redacted evidence. Capture response status and request ID, branch name, matching endpoint identity, revision, and date. Keep connection strings, tokens, and private bindings out of logs.

## Resend

The mock test covers requests and idempotency. For a live test, obtain approval for a specific owner-controlled recipient and confirm a verified sender domain. Follow Resend's sending-domain setup to verify SPF and DKIM. Use a domain-scoped sending key. Add the local email bindings from the [environment matrix](../architecture/ENVIRONMENT_MATRIX.md) with a new, approved run UUID and temporarily enable email. POST to `/api/email/test` with the configured Clerk user's bearer token. The endpoint uses the configured recipient and fixed text. HTTP 202 means Resend accepted the send. To verify delivery, check the message in Resend. A retry returns the stored outcome without sending again. If the outcome stays pending, reconcile using the Resend dashboard before authorizing another run. Disable email after the test. [Resend setup](https://resend.com/setup.md)

## Cloudflare Pages preview and release

1. Select an approved Cloudflare account and Pages project. Use Git integration or Direct Upload according to that project's release workflow. Before the initial build, review production branch controls and ensure no production deployment starts without approval. Use Node 24, repository root, build command `npm run build`, output `dist`, and Pages Functions from `functions/`. [Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)
2. Review [Wrangler configuration](../../wrangler.jsonc) as a starting point. Keep account-specific configuration outside Git. Preserve the `fetch_redirect_error` compatibility flag in any separate deployment config so authenticated outbound requests reject redirects. Add the public Clerk key and `CHROMO_BUILD_ENV` to the appropriate build environment. For a local Direct Upload preview build, also set `CF_PAGES=1` to apply the hosted build checks. Set runtime bindings in their own preview or production scope and use encrypted entries for secrets. Confirm effective bindings after each first deployment. [Pages configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/) · [Cloudflare redirect compatibility](https://developers.cloudflare.com/changelog/post/2026-11-28-fetch-redirect-error/)
3. Set `APP_URL` to the exact HTTPS origin of the approved branch preview alias, and enable Cloudflare Access on that alias when available. Before deploying, generate a high-entropy owner-held preview passcode and set the preview-only encrypted `PREVIEW_ACCESS_DIGEST` binding to the SHA-256 hex digest of the full Basic authorization header (username `preview`). Keep the passcode and digest out of Git, build variables, and logs. The hosted preview build routes every request through middleware so the deployment’s immutable hostname cannot serve the app or API directly. Verify that the alias requires sign-in, the preview passcode opens the account shell, and the immutable hostname denies even authenticated requests. The preview cookie keeps the preview gate independent of the app’s Clerk session. Prepare the isolated preview schema from reviewed migrations with `npm run db:migrate:preview` using the preview branch credentials, and verify that the preview runtime role and hostname identify that branch. Run the same smoke and authenticated preference tests on preview. [Pages previews](https://developers.cloudflare.com/pages/configuration/preview-deployments/)
4. Before production, review the production migration SQL and database restore point, confirm the Clerk production instance and redirects, validate the Pages custom domain, and get explicit release approval. Configure a path-preserving redirect from the production `<project>.pages.dev` hostname to the custom domain. Leave preview subdomains outside that redirect. Keep exact API origins in sync. [Pages canonical domain redirect](https://developers.cloudflare.com/pages/how-to/redirect-to-custom-domain/)
5. After an authorized deployment, record the actual deployment ID/URL. Verify the UI root and deep refresh, health, anonymous 401, authenticated account checks, branch-scoped preference round trip, and disabled mail. The production job runs the public smoke checks automatically. Authenticated account and preference checks require a manual session.

For an approved provider test on a Direct Upload preview, put non-secret switches in the operator's preview Wrangler config under `env.preview.vars`. Keep test-account allowlists and credentials in encrypted preview bindings. A Direct Upload using Wrangler can replace preview variables set only in the dashboard. Verify each integration from the running preview after deployment, then restore temporary settings and redeploy when the test is complete. [Pages configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/)

## GitHub Actions deployments

### Automated dev preview

The **Deploy dev preview** job runs after verification and the security
scan on pushes to the trusted `dev` branch. Before publishing that branch,
create a GitHub Actions `preview` environment restricted to `dev`.
Set `CLOUDFLARE_ACCOUNT_ID` and the preview Clerk
`VITE_CLERK_PUBLISHABLE_KEY` as environment variables. Store a dedicated
Pages deployment token as `CLOUDFLARE_API_TOKEN`. The smoke check uses
the `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` for a Cloudflare
Access service token scoped to the preview app, plus
`PREVIEW_BASIC_AUTH` for the existing preview gate. Store the full
Basic authorization value as a GitHub environment secret.

Keep provider and database credentials in encrypted Pages Preview
bindings. To apply updated bindings, push a new verified commit to
`dev` or rerun verification for its current tip. The deploy job checks
the destination, commit SHA, matching runtime bindings, protected
alias, and exact bytes of the frontend entry asset. A provider import
still requires a separate authenticated test. If the smoke check
fails after upload, inspect the recorded deployment before correcting
and redeploying.

### Production

The **Deploy chromo.live** job runs on pushes to `main` after `verify` and `repo-security` pass. It builds the checked commit, uploads to the existing `chromo` Pages project, compares the active deployment’s bindings with the previous production configuration, and runs the public smoke test. A failed binding check or smoke test rolls back an active release from that run to the previous deployment and fails the job.

The GitHub Actions `production` environment is restricted to `main`. It uses the `CLOUDFLARE_ACCOUNT_ID` and `VITE_CLERK_PUBLISHABLE_KEY` variables and the `CLOUDFLARE_API_TOKEN` secret. Scope the token to Pages Edit on the Chromo Cloudflare account. Keep server credentials in the existing Pages project. Run `node scripts/production-smoke.mjs` to repeat the read-only browser and API checks from a checkout with Chromium installed.

## Automatic artwork typography

1. Apply migration `0012_typography_dispatch` to the intended Neon branch. Grant `UPDATE (dispatch_after)` on `typography_jobs` to the Pages runtime role. The role needs `UPDATE (key)` on `typography_editions` to take the row lock when publishing a completed profile. Grant edition and reference registration through only the insert columns used by the artwork resolver.
2. Deploy the classifier image with the full recognition catalog from `typography/Dockerfile.http`. Check that the catalog version matches the active catalog in Neon. Use a separate classifier role scoped to this branch. Grant it `UPDATE (render_hash, notice_hash)` on `typography_catalog` for authorized renditions and retain the existing restrictions on catalog approval fields. Set `TYPOGRAPHY_DATABASE_URL`, `TYPOGRAPHY_NEON_DATABASE_HOST`, and `TYPOGRAPHY_WORKER_TOKEN` in the corresponding hosted environment.
3. Create the recognition and dead-letter queues named in `wrangler.typography.jsonc`. Set `TYPOGRAPHY_WORKER_ORIGIN` to the exact Vercel deployment origin and `TYPOGRAPHY_WORKER_TOKEN` to the matching classifier secret on the dispatcher. If the Vercel deployment uses Deployment Protection, add its project-scoped automation secret as `TYPOGRAPHY_VERCEL_BYPASS`. Deploy the dispatcher with the preview or production environment from that configuration.
4. Bind the recognition queue as `TYPOGRAPHY_RECOGNITION_QUEUE` in the matching Pages environment. Use the guarded Pages release workflow for app deployments. Play an eligible release and check that the ordinary profile request dispatches the job, the hosted classifier records a result, and the player renders that result. Inspect its dead-letter queue if retries are exhausted.

## Rollback

- **App release** — Roll Pages back to the last verified deployment and recheck API and asset routing. Rollback leaves the PostgreSQL schema at its current version.
- **Schema** — Prefer a reviewed forward fix. If restore is necessary, stop writes and verify the Neon restore point and destination before switching traffic. The development migration command rejects production.
- **Identity** — Check the Clerk instance, issuer, origin, key mode and expiry against the failed request. The identity endpoint fails closed if a required binding is missing.
- **Mail** — Disable sending and check the stored audit state and Resend dashboard. Pending can mean the provider accepted the request before the connection ended. Reconcile before a new run.
