# Repository threat model

Chromo is a pre-release music visualizer with an account and preferences shell. GitHub holds source and the canonical issue tracker. GitHub Actions tests the code with synthetic data. Cloudflare Pages, Neon, Clerk and Resend are separately operated services.

## Boundaries

| Boundary | Assets and controls |
| --- | --- |
| GitHub readers → contributors | Public visibility would expose repository history, branch content, issues, PRs and workflow logs. Collaborator-only creation limits new issues and PRs. Existing contributors and Apps require owner-managed access. |
| Contributor branches → `main` | Squash PRs, linear history, zero required reviews and an owner-only merge rule. No actor bypasses the separate PR and branch integrity rules. `verify` and `repo-security` are required from GitHub Actions. |
| GitHub Actions → workflows and dependencies | GitHub-hosted runners, verified full-SHA pins, read-only token, no fork secrets or elevated fork tokens. Full-history Gitleaks redacts matches. npm audits the lockfile. CI has no provider release steps. |
| Browser → Pages Functions and Clerk | The client uses a Clerk publishable key. The API verifies bearer session signature and claims, configured origin and authorized party, and derives the database subject from the session. Private responses are no-store. |
| Pages Functions → Neon | An independently configured environment hostname must match the normalized connection URL. Only explicit TLS options are accepted. The Neon HTTP client rejects redirects. The migration runner additionally checks project, endpoint and non-default, unprotected branch metadata before connecting. |
| Pages Functions → Resend | The local-only mail route requires a configured user and recipient. Requests reserve an audit row before submission, use a fixed body and carry an idempotency key. Hosted environments must leave test mail off. |
| Repository → deployed environments | The legacy Worker has separate production and preview build triggers. The Pages preview is separately deployed. A production release requires its own decision and environment checks. |
| Product → third-party rights | The MIT grant covers checked-in code and docs. Mascot art, design exports, fonts, audio, lyrics and provider artwork require a separate rights review before inclusion. |

## Redacted findings ledger

| Finding | Impact | Fix or evidence | Status and owner |
| --- | --- | --- | --- |
| Neon HTTP accepted connection URL options outside the validated hostname policy | Configuration could pass options through to the provider without review. The local driver uses the URL authority for the HTTP destination. Provider-side routing was outside the source review. | Shared runtime and migration parser rejects unknown and duplicate options, canonicalizes accepted options and rejects HTTP redirects. Tests use an intercepted fetch with dummy bindings. | `prepared_in_pr` · Maintainer |
| GitHub allowed broad PR and issue creation | Wider participation than the owner intends after publication. | Both creation menus persist as **Collaborators only**. Issues and PRs stay enabled. | `verified_enforced` · Maintainer |
| `main` and release tags lacked rules | An update could bypass PR history and a tag could be rewritten. | Active rules for protected `main`, owner-only merges and `v*`. Both hosted checks passed and are enforced with GitHub Actions as the expected source. | `verified_enforced` for configured rules · Maintainer |
| Legacy Worker automatically built production and preview branches | A repository write could start a build outside GitHub CI. | Owner authorized disabling both build triggers. Both settings were verified after a reload. | `verified_enforced` · Owner |
| Existing GitHub Apps have repository access | Depending on granted scopes, a push or PR can send source to a processor, create public-facing comments or trigger a build in a separate service. | Authenticated installation pages show six Apps with account-wide repository access. No connected Chromo Git target was found in the inspected Vercel, Render, or Supabase settings. The release review must account for broad write grants. | `requires_owner_action` · Owner |
| Hosted provider settings sit outside source control | A misplaced key, broad signup control or incorrect Neon role can defeat environment isolation. | The Pages project has one active preview backed by a schema-only database branch. Cloudflare Access gates both current preview URLs. Functions also reject the immutable origin and require the private preview passcode on the approved alias. The earlier deployments were retired. | `verified_enforced` for preview isolation · Owner |
| Public-history and working-tree disclosure | Credentials and private coordinates would become readable if present on public refs or discussion surfaces. | Redacted scans found no credential matches. Human review covered tracked docs, examples, license, commit address type and file inventory. Recheck after new refs or CI evidence. | `verified_enforced` for the scan of the audited snapshot · Maintainer |
