# ADR-0003 — Neon PostgreSQL and Drizzle

- **Status** — Accepted, 2026-12-08.
- **Context** — Chromo needs durable PostgreSQL storage and isolated development and preview environments.
- **Decision** — Use an operator-selected Neon project, isolated development and preview branches, Neon HTTP in Functions, and reviewed Drizzle migrations in Git.
- **Alternatives** — Per-request TCP and Hyperdrive add operational complexity before a connection requirement is known. Neon Auth overlaps Clerk.
- **Consequences** — Starter tables cover owner profiles, preferences, webhook audit reserved for later, and email send audit. Production migration is a separate release.
- **Security** — Derive ownership from the verified session. Check the configured Neon hostname at runtime. Before migration, verify the endpoint and named development or preview branch against the local operator's `NEON_PROJECT_ID`.
- **Verification** — Apply migrations twice to isolated local PostgreSQL, verify owner-scoped persistence, and rehearse in development Neon when access is available.
- **Revisit trigger** — A demonstrated HTTP driver or migration limitation, or sustained connection/query latency.
