# ADR-0004 — Existing Clerk application

- **Status** — Accepted, 2026-12-08.
- **Context** — Each installation uses its own configured Clerk application for identity.
- **Decision** — Use the React SDK with the selected application's publishable key. Verify bearer session tokens at the edge with Clerk's backend SDK. Provision app profiles from verified session subjects.
- **Alternatives** — Clerk Next.js scaffolding adds an unneeded runtime. Client-only route guards cannot protect server-side data.
- **Consequences** — Configure development keys and exact session origins for local/preview. Use production keys only at release. Account lifecycle webhooks and a deletion policy are a later decision.
- **Security** — Check signature, issuer, expiry, authorized party and configured audience. Reject other token types and client-supplied owner IDs.
- **Verification** — Exercise the real Clerk verifier with locally signed fixtures, then sign in and out with the selected live development instance when access is available.
- **Revisit trigger** — Account lifecycle, organizational scopes, or tenant membership becomes a product requirement.
