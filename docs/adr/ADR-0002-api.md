# ADR-0002 — Same-origin Pages API

- **Status** — Accepted, 2026-12-08.
- **Context** — The browser needs authenticated application data while keeping provider credentials in a server boundary.
- **Decision** — Serve JSON under /api on the Pages origin. Match /api and /api/* in Functions and give unmatched API paths a JSON 404. Use Cloudflare's SPA fallback for browser paths. Use exact configured origins for private traffic.
- **Alternatives** — A separately deployed API would introduce CORS and a second release surface.
- **Consequences** — Static assets stay independently cacheable. Private responses use no-store and opaque request IDs.
- **Security** — Bearer session tokens only, same-origin browser writes, bounded JSON, generic failures, no logged payloads.
- **Verification** — Smoke health, unknown routes, anonymous identity, and deep links on workerd. Exercise write validation and ownership with local integration tests.
- **Revisit trigger** — A separate service gains an independently approved hosting or scaling requirement.
