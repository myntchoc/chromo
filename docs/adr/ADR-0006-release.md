# ADR-0006 — Environment isolation and release

- **Status** — Accepted, 2026-12-08.
- **Context** — Local and preview testing must avoid production database data, credentials and deploys.
- **Decision** — Use separate environment bindings and independently checked Neon endpoint hosts. Use the existing Clerk application's development instance for local/preview. Keep the Git CI workflow verification-only. Production deployment and migrations need explicit approval.
- **Alternatives** — Shared credentials and automatic migrations make preview branches a production write path.
- **Consequences** — Credential-free local boot is available. A hosted environment needs its public build values, runtime secrets, canonical origin and preflight documented in the runbook.
- **Security** — Reject test/live Clerk key mode mismatches, require HTTPS beyond local loopback, separate preview/production database endpoints, and keep Resend disabled in hosted environments at this milestone.
- **Verification** — Run local environment checks, bundle inspection and Pages smoke. Verify live branch and host binding isolation during preview setup.
- **Revisit trigger** — Production release approval or a need for per-PR resources.
