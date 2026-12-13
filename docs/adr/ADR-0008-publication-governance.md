# ADR-0008 — Repository publication and maintainer governance

- **Status** — Accepted for private preparation, 2026-12-08. Publication requires an owner decision.
- **Context** — Chromo uses GitHub Issues as its canonical tracker. Public read access should preserve the existing maintainer and approved contributor workflow.
- **Decision** — Keep the repository private until the owner approves publication. Restrict issue and pull request creation to collaborators. Require a PR, green verification, linear history and squash merges for `main`. The PR rule requires zero approving reviews. Block force pushes and deletion on `main` and protect `v*` tags from rewrites and deletion. Reserve settings, access grants and releases for the owner.
- **Alternatives** — Disabling Issues would remove the project tracker. A mandatory approving review would prevent the owner from completing a PR alone. Automatic provider deployments would couple routine repository changes to production.
- **Consequences** — CI uses GitHub-hosted runners, read-only permissions and synthetic data. Deployment is independently authorized. The approved MIT license covers the tracked code and docs. The [asset policy](../ASSETS.md) governs artwork and media.
- **Verification** — Check the [publication decision record](../security/PUBLICATION_GO_NO_GO.md) against live GitHub settings and CI. Treat public visibility as disclosure of reachable history and historical discussions. Returning to private cannot recall copies.
- **Revisit trigger** — A change to maintainer access, public contributions, deployment automation or release scope. Introduce signed-commit enforcement only after owner signing and squash/automation compatibility are verified.
