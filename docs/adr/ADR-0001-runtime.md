# ADR-0001 — React and Vite on Cloudflare Pages

- **Status** — Accepted, 2026-12-08. Hosted setup requires account confirmation.
- **Context** — The starting repository had project documentation and a separate design source. It needed a runtime for the account shell and API.
- **Decision** — Build one React/Vite/TypeScript app with Pages Functions for the API. The Clerk dashboard's Next.js selection was a framework setup hint. Use React SDK credentials from the same Clerk app. Use Wrangler for the documented Pages emulator and Git-integrated Pages for eventual hosting.
- **Alternatives** — Next.js static export on Pages also works, but it adds a framework with no existing code or SSR requirement. Full-stack Next.js uses Workers for Cloudflare deployment, which changes the selected hosting product. Cloudflare recommends Workers for new full-stack projects.
- **Consequences** — The first runnable interface is an account/infrastructure shell. Figma remains the product design source.
- **Security** — Private configuration lives in the Functions runtime. The browser build receives only the approved Clerk publishable key.
- **Verification** — Build and smoke-test static assets, deep-link fallback, and real Pages Functions dispatch.
- **Revisit trigger** — A demonstrated need for SSR, incompatible Pages capabilities, or owner approval to move hosting.

[Pages static Next.js](https://developers.cloudflare.com/pages/framework-guides/nextjs/deploy-a-static-nextjs-site/) · [Pages local runtime](https://developers.cloudflare.com/pages/functions/local-development/) · [Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)
