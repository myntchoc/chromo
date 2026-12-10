# Publication decision

## Post-publication verification, 2026-12-09

GitHub reports `myntchoc/chromo` as public. The owner approved publication, and [PR #1](https://github.com/myntchoc/chromo/pull/1) merged into `main` at `6c690d6`. GitHub-hosted Verify Chromo, CodeQL, and Dependabot runs succeeded on that revision. [Actions history](https://github.com/myntchoc/chromo/actions)

| Control | Current evidence |
| --- | --- |
| Main and release-tag protections | The effective rules require squash PRs, linear history, and the `verify` and `repo-security` checks from GitHub Actions. The required approval count is zero. A separate active rule limits updates to `main` to the owner through a PR. Force pushes and branch deletion are blocked. Active `v*` tag rules block updates and deletion. [Rulesets](https://github.com/myntchoc/chromo/rules) |
| Actions permissions | Workflow tokens default to read-only and cannot approve PRs. The allowlist accepts GitHub-owned actions and requires full-length commit SHAs. [Actions settings](https://github.com/myntchoc/chromo/settings/actions) |
| Security features | GitHub reports secret scanning, push protection, private vulnerability reporting, and Dependabot security updates enabled. CodeQL default setup is configured and there were zero open CodeQL alerts. Alert #1 was dismissed as used in tests and points to `scripts/pages-smoke.mjs`. [Security settings](https://github.com/myntchoc/chromo/settings/security_analysis) |
| Issue tracker | GitHub reports Issues enabled. The collaborator-only Issues and PR creation settings were verified during publication. This follow-up did not have fresh evidence for those dashboard-only controls. [Repository settings](https://github.com/myntchoc/chromo/settings) |
| Cloudflare | The matching Pages project listed zero production deployments. On the account that owns the legacy Worker, the signed-in dashboard showed main builds disabled and preview branch builds off before the feature push. Production version `6fd16a03` served 100% of traffic both before and after the push and draft PR creation. |

**Living Sleeve feature branch** was published with owner approval in [draft PR #4](https://github.com/myntchoc/chromo/pull/4). The required checks and CodeQL passed at `039ded5`. Hosted verification ran 194 unit and integration tests and 440 browser tests, with 16 private-artwork cases intentionally skipped. [GitHub Actions run](https://github.com/myntchoc/chromo/actions/runs/48253147192)

## Original publication review, 2026-12-08

At this checkpoint the repository was private and the prepared PR still awaited the owner’s merge and publication decisions. The table records evidence from that checkpoint.

| Control | Status | Evidence and residual risk | Owner action | Can publish with this state? |
| --- | --- | --- | --- | --- |
| Repository visibility | `verified_enforced` | GitHub reports private. Default branch `main` remains at `d1ea6fb`. | Explicit visibility approval after the readiness gates. | No |
| Public-source review | `verified_enforced` | Gitleaks 8.30.1 found zero matches in both local repositories' reachable histories and directory scans. Original local recovery refs were in the local scan. The clean candidate used for publication has no recovery refs. The first-push SHA `00d71b9` also passed a dedicated scan. Human review found one GitHub noreply commit address and no tracked binary or restricted media in the candidate. A separate exact-match pass checked nine known private provider identifiers in 76 reachable blobs and commit messages and found zero matches. Scanner coverage is heuristic. | Confirm the intended public content and recheck new refs, logs and comments. | Yes for the inspected snapshot |
| Issues and PRs | `verified_enforced` | Checked after a Settings reload. Both are enabled with creation limited to collaborators. Existing labels remain. Initial inventory found zero issues, PRs, and related comments. [General settings](https://github.com/myntchoc/chromo/settings) | Continue use of the GitHub issue tracker. | Yes |
| Protected `main` | `verified_enforced` | Branch API reports protected. Active effective rules require a squash PR and linear history, block force push and deletion, and require zero reviews. A separate update rule permits only the owner to update `main` through a PR. GitHub rules were inspected without attempting a destructive write. [Rulesets](https://github.com/myntchoc/chromo/rules) | Keep the owner PR under the enforced rules. | Yes for settings |
| Release tags | `verified_enforced` | Active `refs/tags/v*` rules prohibit updates and deletion. No release tags were published. [Rulesets](https://github.com/myntchoc/chromo/rules) | Use new version tags for approved releases. | Yes |
| Merge settings | `verified_enforced` | Squash on, merge and rebase off, auto-delete on. Wiki and Discussions off. Owner-only merge path configured. PR #1 targets `main` and remains unmerged. | The owner can squash the PR once GitHub confirms the required checks and merge eligibility. | Yes for settings |
| Actions permissions | `verified_enforced` | Defaults to read-only, approval off, private-fork runs and secret/write-token forwarding off. GitHub-owned actions and full SHA pins required. No repo Actions variables, secrets, environments or caches at inventory. | Review new workflows and permissions through a PR. | Yes |
| Hosted CI and checks | `verified_enforced` | The first push passed and draft PR #1 passed `verify` and `repo-security`. Both contexts are required on `main` from GitHub Actions. Redacted local scanning found no matches in the initial hosted logs. Hosted logs and the draft notification were scanned with no credential matches. GitHub reported no artifacts or deployment records at inspection. The separate, owner-authorized Pages replacement is listed in the provider audit. [First push](https://github.com/myntchoc/chromo/actions/runs/48031916482) · [Draft PR](https://github.com/myntchoc/chromo/pull/1) · [Initial PR run](https://github.com/myntchoc/chromo/actions/runs/48032025029) | Recheck the final run, historical logs and PR contents at the publication decision. | Yes for CI |
| GitHub access | `requires_owner_action` | Owner and one approved existing contributor. No deploy keys, pending invites, teams or repository webhooks. Authenticated GitHub installation settings show six Apps with account-wide repository access. Several have code, workflow, deployment, or administrative write grants. The inspected Vercel, Render, and Supabase project connections did not point to Chromo. CodeRabbit inherits automatic review settings. The owner requested that Apps stay connected. The account dashboard showed 2FA methods and recovery options configured, with no classic or fine-grained PATs listed. Recovery code values were kept private. | Retain the existing access decision and review grants when app usage changes. | Yes for the reviewed access |
| GitHub security features | `verified_enforced` for Dependabot, `requires_owner_action` for public-only features | Dependency graph and Dependabot alerts/security updates on. REST returned zero Dependabot alerts at inventory. CodeQL default setup unavailable on this private personal repo, secret scanning disabled, and private reporting unavailable while private. | On controlled publication, enable and verify GitHub secret scanning, push protection, private reporting and CodeQL. | Yes with the controlled switch plan |
| Cloudflare deployment | `verified_enforced` | Both legacy Worker Git build triggers are paused. The Pages project has no Git source, one protected preview and no production deployment. After replacing the preview and retiring the earlier deployments, signed-out requests to both current preview URLs redirect to Cloudflare Access. The preview middleware rejects the direct deployment origin and independently requires an owner-held passcode on the approved alias. Local workerd tests verified the credential challenge, secure session, and Clerk bearer forwarding. | Keep preview access and production release separately controlled. | Yes |
| Neon and mail | `prepared_in_pr` for the runtime fix, `verified_enforced` for the observed anonymous gates | Local mocked transport verified the expected Neon HTTPS destination and connection hostname and rejection of redirects. The preview deployment record identifies a schema-only branch and a dedicated runtime identity, and the local deployment config specifies Clerk test mode with email disabled. The previous live preview rejected anonymous account data and hid its email route. The replacement’s preview secret inventory shows Neon, Clerk, and preview access only. No production or Resend secrets were listed. Live SQL grants and an authenticated external Access login were outside the final check. | Keep production data, mail and deployments behind separate release approval. | Yes for the reviewed source and anonymous routes |
| Licensing and assets | `verified_enforced` for reviewed scope | Previously approved MIT text is present for code and docs. No tracked media or fonts. [Asset policy](../ASSETS.md) keeps brand, design and media out of this release. | Confirm release scope at the final review. | Yes for the reviewed scope |

## Reproduce the evidence

Run the commands against a clean candidate worktree and retain only summaries or fully redacted reports outside the repository.

```sh
gitleaks version
gitleaks git --redact=100 --log-opts='--all --full-history'
gitleaks dir --redact=100 .
npm audit --audit-level=high
actionlint
gh api repos/myntchoc/chromo/rulesets
gh api repos/myntchoc/chromo/rules/branches/main
gh api repos/myntchoc/chromo/actions/permissions/workflow
gh run list --repo myntchoc/chromo
```
