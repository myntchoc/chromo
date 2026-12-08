# Contributing to Chromo

External issue and pull request submissions are closed for now. The repository owner and approved contributors use GitHub Issues to track work and a pull request to propose changes to `main`. The owner controls repository settings and releases. The ruleset requires zero approving reviews so the owner can merge a passing pull request when working alone.

## Set up locally

Use Node.js 24. Run `npm ci` and `npm run dev`, then open [localhost:8788](http://localhost:8788). The account shell and health endpoint work without provider credentials. For live integration work, use isolated development resources and see the [deployment runbook](docs/setup/DEPLOYMENT_RUNBOOK.md).

## Before opening a pull request

Run these checks from the repository root.

```sh
npm run typecheck
npm run lint
npm test
npm run db:check
npm run test:pages
```

Keep changes focused. Include the problem, the changes made, and the checks you ran in the pull request. Link a related issue when available.

Keep credentials, account-specific configuration, and personal data out of commits and test fixtures. Submit only code and assets you have permission to share under the [MIT license](LICENSE).
