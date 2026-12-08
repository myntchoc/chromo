# Chromo

Chromo's infrastructure foundation runs a React/Vite account shell and a same-origin API on Cloudflare Pages Functions.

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
```

The integration suite uses in-memory PostgreSQL and locally signed Clerk fixtures, with Resend and Neon management HTTP mocked. The Pages smoke runs a separate credential-free build and Wrangler runtime.

See the [implementation status](docs/IMPLEMENTATION_STATUS.md), [architecture](docs/architecture/ARCHITECTURE.md), and [decisions](docs/adr).

## Contributing and license

See the [contributing guide](CONTRIBUTING.md). Chromo is licensed under the [MIT License](LICENSE). See the [security policy](SECURITY.md) for private reporting and [asset policy](docs/ASSETS.md) for release scope.
