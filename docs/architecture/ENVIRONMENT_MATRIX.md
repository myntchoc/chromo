# Chromo environment configuration

| Environment | Pages | Neon | Clerk | Resend |
| --- | --- | --- | --- | --- |
| Local | Wrangler, loopback | `development` branch in selected project | Development instance of selected application | Disabled by default. Explicit single-user, single-recipient test only. |
| Preview | Approved Pages preview alias | Isolated `preview` branch with independent role | Same application's development instance, exact preview origins | Disabled |
| Production | Approved custom domain on Pages | Existing production branch with its own role | Same application's production instance | Disabled pending product flow and approval |

## Browser build configuration

| Name | Purpose |
| --- | --- |
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk public key. Use `pk_test_` for local/preview and `pk_live_` for production. Local can omit it to use the credential-free shell. |
| `CHROMO_BUILD_ENV` | Pages build-only selector, `preview` or `production`. Vite checks the public key against it. |

## Server configuration

Set local values in the ignored `.dev.vars` file. In Pages, keep `APP_ENV` in Wrangler and configure remaining per-environment runtime bindings through the Pages project. Use encrypted bindings for credentials. Never commit provider secrets or make them available through public build variables.

| Name | Purpose |
| --- | --- |
| `APP_ENV` | Set by Wrangler for local, preview and production. |
| `APP_URL`, `ALLOWED_ORIGINS` | Canonical environment origin and comma-separated exact origins without paths or trailing slashes. HTTPS required for hosted origins. |
| `PREVIEW_ACCESS_DIGEST` | Preview-only encrypted verifier for the owner-held passcode. Required on the canonical HTTPS alias. Keep out of Vite, other environments and Git. |
| `DATABASE_URL` | Neon branch-specific PostgreSQL URL with `sslmode=require`. Use an application role at runtime. |
| `NEON_DATABASE_HOST` | Independently verified exact hostname from Neon for this environment, including the pooler suffix if used at runtime. |
| `CLERK_PUBLISHABLE_KEY` | Same Clerk public key as the browser for this environment. |
| `CLERK_SECRET_KEY` | Clerk backend key from the same application's matching instance. |
| `CLERK_ISSUER` | Exact HTTPS Clerk Frontend API issuer for the matching instance. |
| `CLERK_JWT_KEY` | Optional PEM verification key for networkless signature checks. Rebind when rotating it. |
| `CLERK_JWT_AUDIENCE` | Optional expected audience. Leave absent for standard session tokens without an audience claim. |
| `ENABLE_EMAIL_SENDING` | Keep false. Only local accepts `true`. |
| `EMAIL_TEST_USER_ID`, `EMAIL_TEST_RECIPIENT`, `EMAIL_TEST_RUN_ID` | Explicitly approved local Clerk user, recipient and one-use UUID. Required for enabled test mail. |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Sending-only key and verified bare sender address. Required for enabled test mail. |

## Hosted artwork recognition

Keep separate preview and production instances of these bindings. The matching Pages project, queue dispatcher, Vercel worker and Neon branch form one environment. Follow the [Vercel deployment procedure](../setup/DEPLOYMENT_RUNBOOK.md#vercel-hobby-container-runtime).

| Runtime | Binding | Purpose |
| --- | --- | --- |
| Cloudflare Pages | `TYPOGRAPHY_RECOGNITION_QUEUE` | Queue producer for the matching environment. |
| Queue dispatcher | `TYPOGRAPHY_WORKER_ORIGIN` | Exact HTTPS origin of the verified Vercel deployment. |
| Queue dispatcher and Vercel | `TYPOGRAPHY_WORKER_TOKEN` | Matching encrypted bearer for the worker endpoint. |
| Queue dispatcher | `TYPOGRAPHY_VERCEL_BYPASS` | Encrypted project-scoped automation secret when Vercel Deployment Protection is enabled. |
| Vercel | `TYPOGRAPHY_DATABASE_URL`, `TYPOGRAPHY_NEON_DATABASE_HOST` | Encrypted classifier-role URL and independently verified Neon host for this environment. |

## Migration operator configuration

Set these values in the operator's local environment or secret store.

| Name | Purpose |
| --- | --- |
| `NEON_PROJECT_ID` | The expected project's ID from Neon. Check it independently of the connection URL. |
| `NEON_API_KEY` | Management credential for the operator's preflight. |
| `DATABASE_URL` | Direct URL for the isolated target branch with migration privileges. |

The runtime compares the database URL hostname to its configured host. Operators must source that expected host independently from branch metadata and confirm each scope. Branch isolation cannot be established by URL syntax alone.
