# Chromo

Chromo is an early-stage music visualizer. The current code runs an account and preferences shell with React, Vite, and a same-origin Cloudflare Pages API. Playback and lyrics features are still in design.

## Local development

Use Node.js 24.

```sh
npm ci
npm run dev
```

Open [Chromo on localhost](http://localhost:8788). The shell and health endpoint work without provider credentials. For development sign-in and Neon persistence, configure the isolated provider bindings using the [deployment runbook](docs/setup/DEPLOYMENT_RUNBOOK.md).

## Verification

```sh
npm run typecheck
npm run lint
npm test
npm run db:check
npm run build
npm run test:pages
npm run test:pages -- --preview
```

The integration suite uses in-memory PostgreSQL and locally signed Clerk fixtures, with Resend and Neon management HTTP mocked. The Pages smoke runs a separate credential-free build and Wrangler runtime.

See the [implementation status](docs/IMPLEMENTATION_STATUS.md), [architecture](docs/architecture/ARCHITECTURE.md), and [decisions](docs/adr).

## Contributing and license

External contributions are closed for now. Approved contributors use the [maintainer workflow](CONTRIBUTING.md). The checked-in code and docs are under the [MIT License](LICENSE). See the [security policy](SECURITY.md) and [asset policy](docs/ASSETS.md).
