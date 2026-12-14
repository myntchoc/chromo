# Chromo deployment and verification

See [which Chromo environment to use](../architecture/ENVIRONMENT_MATRIX.md#which-environment-to-use) for URLs and testing scenarios.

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
3. Set `APP_URL` to the exact HTTPS origin of the approved branch preview alias. Prepare the isolated preview schema from reviewed migrations with `npm run db:migrate:preview` using the preview branch credentials. Verify the runtime role and hostname against that branch. On the public dev alias, check that the shell and health endpoint open anonymously, the account API requires Clerk sign-in, and the immutable hostname blocks direct access. Run the authenticated preference checks using a preview test account. [Pages previews](https://developers.cloudflare.com/pages/configuration/preview-deployments/)
4. Before production, review the production migration SQL and database restore point, confirm the Clerk production instance and redirects, validate the Pages custom domain, and get explicit release approval. Configure a path-preserving redirect from the production `<project>.pages.dev` hostname to the custom domain. Leave preview subdomains outside that redirect. Keep exact API origins in sync. [Pages canonical domain redirect](https://developers.cloudflare.com/pages/how-to/redirect-to-custom-domain/)
5. After an authorized deployment, record the actual deployment ID/URL. Verify the UI root and deep refresh, health, anonymous 401, authenticated account checks, branch-scoped preference round trip, and disabled mail. The production job runs the public smoke checks automatically. Authenticated account and preference checks require a manual session.

For an approved provider test on a Direct Upload preview, put non-secret switches in the operator's preview Wrangler config under `env.preview.vars`. Keep test-account allowlists and credentials in encrypted preview bindings. A Direct Upload using Wrangler can replace preview variables set only in the dashboard. Verify each integration from the running preview after deployment, then restore temporary settings and redeploy when the test is complete. [Pages configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/)

For a branch that uses the private preview gate, configure Cloudflare Access as applicable and set the encrypted `PREVIEW_ACCESS_DIGEST` binding to the SHA-256 hex digest of the full Basic authorization header for username `preview` and an owner-held high-entropy passcode. Keep the passcode and digest out of Git, build variables, and logs. Verify that the alias challenges visitors before the account shell, the private preview passcode opens the shell, and the immutable hostname stays blocked. Clerk sign-in remains a separate step for account features.

Set `ENABLE_PUBLIC_YOUTUBE_IMPORT=true` in the Pages Preview bindings to allow signed-in users to import public YouTube playlists on the canonical dev site. Private imports and lyric lookups still use the owner allowlist.

## CircleCI Pages releases

Use the [CircleCI runbook](CIRCLECI.md#pages-artifacts-and-rollout) to configure branch restrictions, check for Cloudflare Git builds, and deploy the tested Pages artifact. On `main`, CircleCI prepares the production candidate and runs the full browser checks before offering `approve-production`. Approve the current `main` push workflow once the release checklist is complete. Verify the active SHA, asset bytes, runtime bindings and smoke results on `chromo.live`. Pages owns runtime bindings and domains.

## Legacy GitHub Actions deployments

These procedures describe the old release path during cutover and recovery. Keep a single publisher per branch.

### Automated dev preview

The **Deploy dev preview** job runs after verification and the security
scan on pushes to the trusted `dev` branch. Before publishing that branch,
create a GitHub Actions `preview` environment restricted to `dev`.
Set `CLOUDFLARE_ACCOUNT_ID` and the preview Clerk
`VITE_CLERK_PUBLISHABLE_KEY` as environment variables. Store a dedicated
Pages deployment token as `CLOUDFLARE_API_TOKEN`. The workflow runs from
the pushed branch, so check that branch's deploy script before changing
access settings. The public dev alias uses anonymous smoke checks. For
branches with the private preview workflow,
store the scoped `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` and
the full `PREVIEW_BASIC_AUTH` authorization value as GitHub environment secrets.

Keep provider and database credentials in encrypted Pages Preview
bindings. To apply updated bindings, push a new verified commit to
`dev` or rerun verification for its current tip. The deploy job checks
the destination, commit SHA, matching runtime bindings, access behavior,
and exact bytes of the frontend entry asset. A provider import
still requires a separate authenticated test. If the smoke check
fails after upload, inspect the recorded deployment before correcting
and redeploying.

### Historical production path

Before the CircleCI verification cutover, the **Deploy chromo.live** job ran on pushes to `main` after `verify` and `repo-security` pass. It builds the checked commit, uploads to the existing `chromo` Pages project, compares the active deployment’s bindings with the previous production configuration, and runs the public smoke test. A failed binding check or smoke test rolls back an active release from that run to the previous deployment and fails the job.

The historical GitHub Actions `production` environment was restricted to `main`. It used the `CLOUDFLARE_ACCOUNT_ID` and `VITE_CLERK_PUBLISHABLE_KEY` variables and the `CLOUDFLARE_API_TOKEN` secret. Scope the token to Pages Edit on the Chromo Cloudflare account. Keep server credentials in the existing Pages project. Run `node scripts/production-smoke.mjs` to repeat the read-only browser and API checks from a checkout with Chromium installed.

## Automatic artwork typography

1. Apply migration `0012_typography_dispatch` to the intended Neon branch. Grant `UPDATE (attempts, available_at, dispatch_after)` on `typography_jobs` to the Pages runtime role in addition to its existing job permissions. The job insert’s conflict handler names `attempts` and `available_at`, so PostgreSQL checks those privileges on the insert path. The role needs `UPDATE (key)` on `typography_editions` to take the row lock when publishing a completed profile. Grant edition and reference registration through only the insert columns used by the artwork resolver.
2. Deploy the classifier image with the full recognition catalog using the [Vercel Hobby Container Runtime](#vercel-hobby-container-runtime) procedure. Check that the catalog version matches the active catalog in Neon. Use a separate classifier role scoped to this branch. Grant it `UPDATE (render_hash, notice_hash)` on `typography_catalog` for authorized renditions and retain the existing restrictions on catalog approval fields. Set `TYPOGRAPHY_DATABASE_URL`, `TYPOGRAPHY_NEON_DATABASE_HOST`, and `TYPOGRAPHY_WORKER_TOKEN` in the corresponding hosted environment.
3. Create the recognition and dead-letter queues named in `wrangler.typography.jsonc`. Set `TYPOGRAPHY_WORKER_ORIGIN` to the exact Vercel deployment origin and `TYPOGRAPHY_WORKER_TOKEN` to the matching classifier secret on the dispatcher. If the Vercel deployment uses Deployment Protection, add its project-scoped automation secret as `TYPOGRAPHY_VERCEL_BYPASS`. Deploy the dispatcher with the preview or production environment from that configuration.
4. Bind the recognition queue as `TYPOGRAPHY_RECOGNITION_QUEUE` in the matching Pages environment. Use the guarded Pages release workflow for app deployments. Play an eligible release and check that the ordinary profile request dispatches the job, the hosted classifier records a result, and the player renders that result. Inspect its dead-letter queue if retries are exhausted.

### Tavily checks before OCR

Apply migration `0013_typography_source_checks` to the target Neon branch.
The Pages runtime role needs `SELECT, INSERT, UPDATE` on
`typography_source_checks` and `typography_provider_windows`. Add
`TAVILY_API_KEY` as an encrypted Pages Functions binding in the target
environment, then deploy through the guarded Pages release path. Leave the
binding unset to pause discovery on the next deployment. The classifier worker needs no Tavily binding.
Verify a known edition without a reviewed title via the profile endpoint,
inspect its source check with the operator CLI, and confirm no font attribution
was added to the public profile.

### Vercel Hobby Container Runtime

The Cloudflare Pages app creates a recognition job in Neon. Its Cloudflare Queue dispatcher sends the job ID in an authenticated `POST /process/<job-id>` request to a Vercel Container Function. The function runs the existing v22 classifier for the requested remote artwork and records the result in Neon. Pages reads that result when the player refreshes the profile. The function scales with requests, so Chromo uses the on-demand runtime without a continuously running Daemon. Vercel documents the Container Runtime as beta. Hobby is for personal, non-commercial use and has usage limits. [Container Runtime](https://vercel.com/docs/functions/runtimes/container) · [Hobby plan](https://vercel.com/docs/plans/hobby)

1. Build the [base classifier image](../../typography/Dockerfile) for `linux/amd64`. Build the [HTTP worker image](../../typography/Dockerfile.http) from that base with the approved recognition catalog as the named `catalog` build context. The context supplies `registry.json`, `delivery/`, and `private/`. Keep the catalog in the private image and verify its registry version against the target Neon's active catalog. The HTTP Dockerfile compiles the recognition index during the build and splits the font files across layers. [Vercel Container Registry limits](https://vercel.com/docs/container-registry/limits-and-pricing)
2. Push the image to the target Vercel project's private registry. Deploy from a separate directory linked to that project with the **Container** preset. Use a root Dockerfile whose `FROM` points to the same project's registry image by digest. This was the working preview deployment path. The [HTTP entry point](../../scripts/typography-worker-http.ts) listens on `PORT` or port 80. [Container Runtime deployment](https://vercel.com/docs/functions/runtimes/container#dockerfile)
3. Keep the Neon connection and app bearer in the Vercel environment for that deployment. On the matching dispatcher, set the exact deployment origin and the same bearer. With Vercel Authentication enabled, store the project's automation bypass secret on the dispatcher as `TYPOGRAPHY_VERCEL_BYPASS`. The dispatcher sends it in the `x-vercel-protection-bypass` header alongside the app bearer. Keep both values in secret settings. [Protection Bypass for Automation](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation)
4. Verify by playing an eligible recording on protected preview. Match the resulting Neon job ID to the dispatcher and Vercel logs, then check that the player displays the completed result. A `204` from a probe for an absent job only proves transport. If jobs stop completing, check the Neon login's expiry, catalog version, dispatcher retries, and dead-letter queue.

Preview was verified on Vercel deployment `dpl_GLgCiQsvzrZsUAZzu4epFLf4m6Zk` with the 4,201-face catalog. Real Open Goldberg playback triggered the job through the queue. The worker recognized the cover title and abstained on the typeface. Chrome and Safari rendered the completed result. The test Neon login expires at 11:15 UTC on December 12, 2026. Restore a valid preview-only login before relying on new recognition jobs after expiry. The production worker project and queues are staged. Production activation remains on hold pending an eligible exact Submarine cover. [Protected preview run](https://github.com/myntchoc/chromo/actions/runs/48962238699) · [Draft release PR](https://github.com/myntchoc/chromo/pull/21)

## Rollback

- **App release** — Roll Pages back to the last verified deployment and recheck API and asset routing. Rollback leaves the PostgreSQL schema at its current version.
- **Schema** — Prefer a reviewed forward fix. If restore is necessary, stop writes and verify the Neon restore point and destination before switching traffic. The development migration command rejects production.
- **Identity** — Check the Clerk instance, issuer, origin, key mode and expiry against the failed request. The identity endpoint fails closed if a required binding is missing.
- **Mail** — Disable sending and check the stored audit state and Resend dashboard. Pending can mean the provider accepted the request before the connection ended. Reconcile before a new run.
