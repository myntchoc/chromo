# Repository threat model

Chromo is a pre-release music visualizer with an account and preferences shell. GitHub holds source and the canonical issue tracker. CircleCI verifies changes and deploys Cloudflare Pages. GitHub Actions retains a legacy workflow. Cloudflare Pages, Neon, Clerk and Resend are separately operated services.

## Boundaries

| Boundary | Assets and controls |
| --- | --- |
| GitHub readers → contributors | Treat reachable history, branches, issues, PRs and workflow logs as public. The [contributor policy](../../CONTRIBUTING.md) limits submissions to collaborators. Recheck hosted creation settings when access changes. |
| Contributor branches → `main` | GitHub requires an up-to-date branch, the CircleCI App’s `ci/circleci: verify` check and a squash PR. The approval count is zero. An update rule restricts merges. Force pushes and deletion are blocked. |
| CircleCI → build and release | Verification runs without Pages contexts. Build contexts contain only the target Clerk publishable key. Deploy jobs receive target-specific credentials after verification and candidate build. Restrict both contexts at the provider so a modified workflow cannot grant itself access. |
| GitHub Actions → legacy workflows | GitHub limits actions to SHA-pinned GitHub actions and defaults the token to read-only. The [workflow on main](../../.github/workflows/verify.yml) names custom runners and gates preview deployment on a `dev` push. The workflow on `dev` only targets PRs to `album-presentations`. Reassess runner isolation before restoring any self-hosted runner. |
| Browser → Pages Functions and Clerk | The client uses a Clerk publishable key. The API verifies bearer session signature and claims, configured origin and authorized party, and derives the database subject from the session. Private responses are no-store. |
| Pages Functions → Neon | An independently configured environment hostname must match the normalized connection URL. Only explicit TLS options are accepted. The Neon HTTP client rejects redirects. The migration runner additionally checks project, endpoint and non-default, unprotected branch metadata before connecting. |
| Pages Functions → Resend | The local-only mail route requires a configured user and recipient. Requests reserve an audit row before submission, use a fixed body and carry an idempotency key. Hosted environments must leave test mail off. |
| Repository → deployed environments | Treat merging to `main` as authorizing an automatic production deployment. A trusted push runs the release browser gate and candidate build. The deploy job checks the manifest, provider settings and branch tip before upload, then runs hosted smoke tests. Preview deploys from `dev`. See the [CircleCI runbook](../setup/CIRCLECI.md#pages-artifacts-and-rollout). |
| Product → artwork and media | The MIT grant covers code and docs. The [proprietary mascot notice](../../public/licenses/chromo-mascot.txt) covers the favicon. See the [asset policy](../ASSETS.md) for third-party terms and private exports. |

## Hosted controls checked on 2026-12-29

The GitHub and CircleCI checks covered `main` at `9719edf4` and `dev` at `2d407236`. GitHub requires the CircleCI check above. Secret scanning, push protection and Dependabot security updates are enabled.

CircleCI reported zero project-wide variables. All four Pages contexts allow the **All members** group and require the Chromo project, matching checkout and configuration repositories, matching branch and configuration ref, identical revisions, a push event and SSH disabled. Preview requires `dev` and production requires `main`.

**Preview write access.** The active [chromo-dev-maintainers ruleset](https://github.com/myntchoc/chromo/rules/30766637) restricts creation, updates and deletion of `refs/heads/dev` to explicitly authorized maintainers. Only the repository owner is currently allowed and can push directly. Ordinary write access does not grant preview deployment access. Review the allowlist whenever maintainer responsibilities change.

The benchmark context was absent. Keep its private archive out of project-wide variables. Follow the [runbook](../setup/CIRCLECI.md) before enabling scheduled runs.

## Dependency watch

[GHSA-rr9w-vmjp-9cg9](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9) affects the [Pillow 13.0.0 pin](../../typography/requirements.txt). On 2026-12-29 GitHub listed no fixed version. Chromo’s Python sources do not directly use `ImageMath`. This review does not establish transitive usage. Keep [alert #1](https://github.com/myntchoc/chromo/security/dependabot/1) open, avoid introducing affected operations and run the typography suite against the first patched release before merging.

## Historical publication findings

These entries record the [December 8–9 publication review](PUBLICATION_GO_NO_GO.md). The hosted checks above supersede the original CI and deployment evidence.

| Finding | Impact | Fix or evidence | Status and owner |
| --- | --- | --- | --- |
| Neon HTTP accepted connection URL options outside the validated hostname policy | Configuration could pass options through to the provider without review. The local driver uses the URL authority for the HTTP destination. Provider-side routing was outside the source review. | Shared runtime and migration parser rejects unknown and duplicate options, canonicalizes accepted options and rejects HTTP redirects. Tests use an intercepted fetch with dummy bindings. | `prepared_in_pr` · Maintainer |
| GitHub allowed broad PR and issue creation | Wider participation than the owner intends after publication. | Both creation menus persist as **Collaborators only**. Issues and PRs stay enabled. | `verified_enforced` · Maintainer |
| `main` and release tags lacked rules | An update could bypass PR history and a tag could be rewritten. | The original rules protected `main` and `v*` and required two Actions checks. CircleCI replaced those checks. | Superseded · Maintainer |
| Legacy Worker automatically built production and preview branches | A repository write could start a build outside GitHub CI. | Owner authorized disabling both build triggers. Both settings were verified after a reload. | `verified_enforced` · Owner |
| Existing GitHub Apps have repository access | Depending on granted scopes, a push or PR can send source to a processor, create public-facing comments or trigger a build in a separate service. | Authenticated installation pages show six Apps with account-wide repository access. No connected Chromo Git target was found in the inspected Vercel, Render, or Supabase settings. The release review must account for broad write grants. | `requires_owner_action` · Owner |
| Hosted provider settings sit outside source control | A misplaced key, broad signup control or incorrect Neon role can defeat environment isolation. | The Pages project has one active preview backed by a schema-only database branch. Cloudflare Access gates both current preview URLs. Functions also reject the immutable origin and require the private preview passcode on the approved alias. The earlier deployments were retired. | `verified_enforced` for preview isolation · Owner |
| Public-history and working-tree disclosure | Credentials and private coordinates would become readable if present on public refs or discussion surfaces. | Redacted scans found no credential matches. Human review covered tracked docs, examples, license, commit address type and file inventory. Recheck after new refs or CI evidence. | `verified_enforced` for the scan of the audited snapshot · Maintainer |
