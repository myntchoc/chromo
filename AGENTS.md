# Chromo

- Use Node as pinned by `.node-version`. Run `npm run dev` for Pages and API behavior or `npm run dev:ui` for UI-only work. Select relevant checks from [CONTRIBUTING.md](CONTRIBUTING.md), [README verification](README.md#verification) and [CI](.github/workflows/verify.yml). Verify playback and layout changes in the applicable Chromium and WebKit cases.
- Verification runs on disposable, repository-scoped ARM64 runners started through [the CI runbook](docs/setup/DISPOSABLE_CI.md). Keep verification off GitHub-hosted compute, preserve the 2 vCPU and 4 GiB aggregate ceilings, and require an approved revision and trusted private-repository writers. Deployment jobs retain their existing routing.
- Keep private APIs on the Pages origin with server-only credentials and authorization from the verified session.
- Use the root `GLOSSARY.md` if present and the relevant [ADRs](docs/adr/) for domain decisions. Read the [asset policy](docs/ASSETS.md) when handling artwork, lyrics or fonts. Typography attribution, edition identity and delivery rights are separate decisions.
- Issues and specs live in `myntchoc/chromo`. For issue work, use the [tracker guide](docs/agents/issue-tracker.md) and [triage labels](docs/agents/triage-labels.md).
- pstack owns delivery. Default to solo and use [$sol-advisor:orchestration](docs/agents/sol-advisor.md) when explicitly requested or when independent implementation or review is justified. Use its runtime preflight and review handoff in those cases. See [OptMem setup](docs/agents/optmem.md) when configuring or recovering local memory.

## Environment selection

- Default to local for edits and debugging. Use [hosted dev](https://dev.chromo-dev.pages.dev) for shared previews and hosted integration checks with test accounts and isolated resources. Keep production credentials and data out of local and preview.
- Use [production](https://chromo.live) for release verification and live issue investigation. Default to read-only checks. Before changing production or pushing or merging to `main`, confirm the task authorizes a production release or change. Verified pushes to `main` deploy to production, and verified pushes to `dev` deploy to hosted dev.
- Before a deployment or migration, check the target branch and its environment bindings against the [environment guide](docs/architecture/ENVIRONMENT_MATRIX.md) and [deployment runbook](docs/setup/DEPLOYMENT_RUNBOOK.md). Verify provider features on the target URL with the relevant test account, and report the environment and checks that passed. A health check alone does not verify a signed-in import.
