# Publication decision

**NO-GO for public visibility** as of 2026-12-08. The repository is private. The owner’s account and app-access review, hosted preview isolation, and an approved merge remain release gates.

| Control | Status | Evidence and residual risk | Owner action | Can publish with this state? |
| --- | --- | --- | --- | --- |
| Repository visibility | `verified_enforced` | GitHub reports private. Default branch `main` remains at `d1ea6fb`. | Explicit visibility approval after the readiness gates. | No |
| Public-source review | `verified_enforced` | Gitleaks 8.30.1 found zero matches in both local repositories' reachable histories and directory scans. Original local recovery refs were in the local scan. The clean candidate used for publication has no recovery refs. The first-push SHA `00d71b9` also passed a dedicated scan. Human review found one GitHub noreply commit address and no tracked binary or restricted media in the candidate. A separate exact-match pass checked nine known private provider identifiers in 76 reachable blobs and commit messages and found zero matches. Scanner coverage is heuristic. | Confirm the intended public content and recheck new refs, logs and comments. | Yes for the inspected snapshot |
| Issues and PRs | `verified_enforced` | Checked after a Settings reload. Both are enabled with creation limited to collaborators. Existing labels remain. Initial inventory found zero issues, PRs, and related comments. [General settings](https://github.com/myntchoc/chromo/settings) | Continue use of the GitHub issue tracker. | Yes |
| Protected `main` | `verified_enforced` | Branch API reports protected. Active effective rules require a squash PR and linear history, block force push and deletion, and require zero reviews. A separate update rule permits only the owner to update `main` through a PR. GitHub rules were inspected without attempting a destructive write. [Rulesets](https://github.com/myntchoc/chromo/rules) | Keep the owner PR under the enforced rules. | Yes for settings |
| Release tags | `verified_enforced` | Active `refs/tags/v*` rules prohibit updates and deletion. No release tags were published. [Rulesets](https://github.com/myntchoc/chromo/rules) | Use new version tags for approved releases. | Yes |
| Merge settings | `verified_enforced` | Squash on, merge and rebase off, auto-delete on. Wiki and Discussions off. Owner-only merge path configured. PR #1 is a draft and remains unmerged. | Verify merge eligibility when the draft is ready and the owner authorizes squash. | Yes for settings |
| Actions permissions | `verified_enforced` | Defaults to read-only, approval off, private-fork runs and secret/write-token forwarding off. GitHub-owned actions and full SHA pins required. No repo Actions variables, secrets, environments or caches at inventory. | Review new workflows and permissions through a PR. | Yes |
| Hosted CI and checks | `verified_enforced` | The first push passed and draft PR #1 passed `verify` and `repo-security`. Both contexts are required on `main` from GitHub Actions. Redacted local scanning found no matches in the initial hosted logs. The PR check found no artifacts, deployment records or app comments at inspection. [First push](https://github.com/myntchoc/chromo/actions/runs/48031916482) · [Draft PR](https://github.com/myntchoc/chromo/pull/1) · [Initial PR run](https://github.com/myntchoc/chromo/actions/runs/48032025029) | Recheck the final run, historical logs and PR contents at the publication decision. | Yes for CI |
| GitHub access | `requires_owner_action` | Owner and one approved existing contributor. No deploy keys, pending invites, teams or repository webhooks. Authenticated GitHub installation settings show six Apps with account-wide repository access. Several have code, workflow, deployment, or administrative write grants. The inspected Vercel, Render, and Supabase project connections did not point to Chromo. CodeRabbit inherits automatic review settings. The draft PR relies on its default draft exclusion. The owner requested that Apps stay connected. | Confirm 2FA or passkey, recovery setup and active PAT scope. Accept or narrow the Apps' existing broad grants before publication. | No |
| GitHub security features | `verified_enforced` for Dependabot, `requires_owner_action` for public-only features | Dependency graph and Dependabot alerts/security updates on. REST returned zero Dependabot alerts at inventory. CodeQL default setup unavailable on this private personal repo, secret scanning disabled, and private reporting unavailable while private. | On controlled publication, enable and verify GitHub secret scanning, push protection, private reporting and CodeQL. | Yes with the controlled switch plan |
| Cloudflare deployment | `verified_enforced` for Worker triggers, `requires_owner_action` for provider settings | Old Worker's production and preview Git builds are both paused. Wrangler lists the separate Pages project with no Git provider and one preview deployment. It lists no production deployment. Anonymous Pages root and preview requests returned 403. This does not establish the precise access policy, issuer, or database role. | Confirm preview access, signup controls, and separate Neon branch and least-privileged runtime role. Keep application deployment separately approved. | No until verified |
| Neon and mail | `prepared_in_pr` | Local mocked transport verified the expected Neon HTTPS destination and connection hostname and rejection of redirects. Migration metadata is mocked. Hosted mail remains disabled by source policy. | Verify live branch, role and binding metadata without sharing values. Keep production mail disabled until approved. | No for unverified hosted bindings |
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
