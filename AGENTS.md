# Chromo

- pstack owns delivery.
- Confirm authorization before a production change or a push or merge to main.
- Verification runs on disposable, repository-scoped ARM64 runners started through [the CI runbook](docs/setup/DISPOSABLE_CI.md). Keep verification off GitHub-hosted compute, preserve the 2 vCPU and 4 GiB aggregate ceilings, and require an approved revision and trusted private-repository writers. Deployment jobs retain their existing routing.
