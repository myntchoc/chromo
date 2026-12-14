# Chromo

- pstack owns delivery.
- Confirm authorization before a production change or a push or merge to main.
- Use the [CircleCI runbook](docs/setup/CIRCLECI.md) for managed Linux verification, release artifacts, and scheduled classifier benchmarks. Follow its cutover checks before changing GitHub's required checks or Pages deployment routing.
- The [Mac Docker runner](docs/setup/DISPOSABLE_CI.md) is historical. Use the recorded resource and trust limits if an owner explicitly restores it.
