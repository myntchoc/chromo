# Publication checklist

The owner approved the original public release. The [decision record](PUBLICATION_GO_NO_GO.md) contains the latest verification and the original pre-publication evidence. The checklist below preserves the steps used for that release.

## Before creating the release PR

- [x] Confirm the existing repository, default branch and initial reachable remote refs.
- [x] Scan local reachable history and the candidate tree with a maintained scanner in redacted mode.
- [x] Review tracked docs, author metadata, environment examples, assets and licensing scope.
- [x] Inventory existing Issues, PRs, comments, Actions runs and artifacts, deployments, releases, tags and caches.
- [x] Keep the existing issue tracker enabled and verify collaborator-only issue and PR creation.
- [x] Verify read-only Actions tokens, no Actions PR approval, no private-fork execution or secret forwarding, and full-SHA action pins.
- [x] Verify active branch and tag rules, no human review minimum, and an owner-only merge path.
- [x] Verify the legacy Worker Git build triggers are paused for both production and preview.
- [x] Review the six installed GitHub Apps and their grants. The owner asked to retain the installations. Check the deployment targets before writing refs and review broad permissions again at publication.
- [x] Verify owner 2FA, the recovery options, and the classic and fine-grained PAT inventories without opening credential values.
- [x] Verify the preview-only Access policy gates the branch alias. Check the schema-only Neon preview setup, Clerk test configuration and disabled email from deployment records.
- [x] Replace the exposed preview with owner approval and retire the old and intermediate deployments. Verify signed-out denial on the final branch and immutable URLs.

## Review installed GitHub Apps

1. In repository **Settings → Integrations → GitHub Apps**, open **Configure** for each app. Verify the installation includes only the repositories the owner intends and review its granted access to administration, contents, workflows, deployments, and PRs.
2. For apps that deploy, sync databases, or post reviews, inspect each provider’s Chromo project and check whether `ci/first-push`, the hardening branch, or an owner PR can trigger activity. Record the connected target, branch filters, and outcome privately. Keep account IDs and credentials out of audit artifacts.
3. Keep any app the owner approves. Before a branch push, confirm it can safely receive the event without an unauthorized release or processing private data. Changes to a production integration require separate approval.

## Before publication

- [x] Push the public-safe candidate to `ci/first-push` in the private repository and inspect its actual GitHub Actions run.
- [x] Open a draft PR from `chore/repo-public-hardening` to `main`. Inspect the hosted results, logs and any app comments or new artifacts.
- [x] Add `verify` and `repo-security` to `chromo-main-protection` after they succeed on the PR. Use the check runs’ exact context names and select GitHub Actions as the source. Verify both names and their source in the effective rule for `main`.
- [x] Squash the verified PR to `main` after the owner authorizes the merge. [PR #1](https://github.com/myntchoc/chromo/pull/1) merged at `6c690d6` before the separately approved visibility change.
- [x] Verify preview-only encrypted bindings and production isolation. Resend is disabled in preview, and Pages lists no production deployment.
- [x] Verify the owner-approved MIT license scopes the tracked code and documentation. Keep restricted media, designs, and private provider coordinates out of the release.
- [ ] Recheck refs, Issues, PR comments, CI logs, Actions artifacts and releases for public-safe content after the last change.
- [x] Record the owner’s publication decision. The owner approved public visibility, and GitHub reports the repository is public.

## Owner-operated visibility switch

1. Confirm the [decision record](PUBLICATION_GO_NO_GO.md) is ready and that the owner authorizes publication. Review the public repository as a snapshot of the entire reachable history and its historical discussions.
2. In repository **Settings → General → Danger Zone → Change repository visibility**, make the approved visibility change. A return to private cannot recall third-party copies or forks.
3. In **Settings → Rules → Rulesets**, verify active main, owner-merge and tag rules. Check that required CI comes from GitHub Actions and the PR rule still requires zero approvals.
4. In **Settings → General → Features**, verify Issues and Pull requests are enabled and both creation controls say **Collaborators only**. Confirm squash-only and automatic branch deletion.
5. In **Settings → Actions → General**, verify the Actions allowlist, SHA pinning and read-only token. Confirm the deployment dashboards still show the intended build triggers and preview access.
6. In **Settings → Advanced Security**, enable secret scanning and push protection where available, enable private vulnerability reporting, and configure CodeQL default setup for JavaScript/TypeScript once application code is on `main`. Confirm an actual CodeQL result. Verify Dependabot alerts and updates remain enabled. [GitHub CodeQL setup](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/configure-code-scanning/configure-code-scanning)
7. Check the public view signed out. Verify the intended readable surfaces and the owner's PR flow. Review any unexpected exposure immediately. Revoke or rotate an affected credential before separately authorizing history cleanup.
