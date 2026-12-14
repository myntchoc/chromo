# Hosted dev CircleCI rehearsal

The `dev` branch serves the canonical Pages alias to guests and requires Clerk for account APIs. The immutable Pages hostname stays blocked. This branch's CircleCI candidate smoke uses that policy and reuses the tested Worker and static assets for upload.

CircleCI is the only preview publisher on `dev`. The `verify` status covers the smoke gate on pull requests and all four browser shards on pushes to `dev`. The deploy job waits for that status and the locally tested candidate.

1. Create `chromo-pages-preview-build` and `chromo-pages-preview` contexts restricted to the Chromo CircleCI project. Restrict them to a repository push on `dev` with a matching config and checkout revision, and disallow SSH reruns.
2. Set only the preview Clerk publishable key in the build context. Supply the same publishable key, the target account ID, and a dedicated Pages Edit token in the deployment context. CircleCI uses its checkout credential to recheck the live branch tip.
3. Confirm the live Pages project uses Direct Upload and has the expected preview bindings. Verify the workflow publishes exactly one candidate for the verified SHA to `dev.chromo-dev.pages.dev`. To pause publishing, set the `deploy-preview` default to `false` in a reviewed change.
4. Verify that the alias serves the candidate and that anonymous `/api/me` returns 401. Sign in with an isolated Clerk test account and import an approved fixture playlist from an enabled provider. Verify the imported recording list before marking the rehearsal complete. Keep the production rollout separate.
