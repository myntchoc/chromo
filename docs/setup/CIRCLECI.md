# Chromo on CircleCI

CircleCI runs on managed Linux and reports `ci/circleci: verify` to GitHub. Use that check to gate pull requests after the ruleset rollout below. The Mac Docker runner is [historical](DISPOSABLE_CI.md).

| Run | What gates success |
| --- | --- |
| Feature branch push or ordinary manual run | TypeScript, lint, migration checks, JavaScript tests, both Pages smoke modes, lightweight typography tests, repository security, and four smoke cases on each of Chromium desktop and WebKit mobile. |
| Push to `dev` or `main` | The same non-browser checks plus every browser scenario on Chromium desktop and WebKit mobile. The other six projects run the responsive checks and any scenario without `@ci-single-viewport`. Chromium desktop and WebKit mobile each split tagged and untagged cases across two nodes. Each node runs two Playwright workers. |
| Manual run with `release-browser=true` | The automatic release checks and browser matrix, with no Pages deployment. Use this to verify release coverage on a branch before merging. |
| Manual run with `full-browser=true` | The release checks and every browser scenario at all four widths in both engines, with no Pages deployment. |
| Scheduled or manual run on `main` with `typography-benchmark=true` | Matched classifier benchmark and aggregate evidence for an independent worker release. |

Connect **GitHub Cloud** with the CircleCI App installed for only `myntchoc/chromo`. Use one **All pushes** trigger with the same repo as config and checkout source and `.circleci/config.yml` as the config path. During a pilot, select the pilot branch under both **Config Source** and **Checkout Source** in **Pipelines → Trigger pipeline**. Keep project-wide auto-cancel disabled because it can also cancel `dev` deploy runs. [CircleCI triggers](https://circleci.com/docs/guides/orchestrate/triggers-overview/) · [Auto-cancel scope](https://circleci.com/docs/guides/orchestrate/skip-build/)

Require the observed `ci/circleci: verify` context from CircleCI in the GitHub ruleset and require up-to-date PR branches. Push-triggered verification tests the pushed SHA. Confirm a successful and a deliberately failed PR check with the expected CircleCI source before removing the Actions-sourced `verify` and `repo-security` requirements. The first cutover replaces the legacy requirements with the CircleCI App check and requires the pull request branch to be up to date.

## Validation and performance

```sh
circleci config validate
circleci config process .circleci/config.yml
```

On PRs, each browser smoke job and the checks job build their own credential-free guest assets so all three can start together. Release verification builds the guest bundle once and shares it with the browser jobs and local Pages smoke through the workflow workspace. A separate synthetic Clerk build exercises the protected preview path. Every Node consumer uses `npm ci`. Browser jobs record JUnit results and failure traces. The final gate requires results from every configured shard. Smoke evidence checks the exact four tagged scenarios in each expected project, including cases Playwright may otherwise report as skipped. The release report requires the smoke cases, imported-row reflow, and visible native YouTube playback to pass in every viewport.

Use `@ci-single-viewport` for an audited browser scenario whose assertions and setup are independent of viewport size. Leave responsive layout, touch-target dimensions, and viewport-sensitive playback untagged so every project exercises them. On Chromium desktop and WebKit mobile, node 0 checks the required untagged cases and node 1 runs the tagged cases. Both nodes must pass in release and exhaustive runs. A local `npm run test:browser` and manual `full-browser=true` both run the exhaustive matrix.

Release verification can use ten medium browser slots alongside the non-browser checks. Check queue times before attributing a slowdown to Playwright. PR smoke jobs keep one worker each. Compare three matched runs, including one cold run per configuration, using equivalent commits and workloads. Record queue time, duration, credits, retries, and build counts. Start with median targets of 5 minutes for PRs and 15 minutes for release verification, and compare credits against the earlier flow. Review p95 after 20 runs. The [initial hosted pilot](https://app.circleci.com/workflow/a39905db-3f49-4b09-b86b-9fb21ce4e900/job/f1fc19d6-ccec-4c01-b2a2-65f24045e757) took about 25 minutes. Measure warm and cold installs before adding a cache. If worthwhile, cache only npm downloads with keys scoped to the lockfile, Node version, executor, and trust boundary. [CircleCI Insights](https://circleci.com/docs/guides/insights/insights/) · [Caching dependencies](https://circleci.com/docs/guides/optimize/caching/)

### Smarter Testing

CircleCI runs the JavaScript and lightweight typography suites through [`.circleci/test-suites.yml`](../../.circleci/test-suites.yml). CircleCI uploads their JUnit results for the Tests tab and supports rerunning failed tests through the workflow's rerun-from-failed action. Each suite runs on one container. CircleCI can statically split the suite if that job is configured with multiple nodes. The Playwright checks keep their explicit viewport shards and coverage guards. Paid options such as test impact analysis and dynamic splitting are disabled.

To check suite changes locally, install dependencies as in the CI job and install the CLI extension with `circleci extension install testsuite`. Run `circleci testsuite doctor "JavaScript" --json` and `circleci testsuite doctor "Typography" --json`. Activate the typography virtual environment first for the Python suite. [Smarter Testing setup](https://circleci.com/docs/guides/test/getting-started-with-smarter-testing/)

## Pages artifacts and rollout

The legacy Actions production trigger is retired. Each trusted `main` push builds a production candidate and deploys it automatically after the build and the release browser gate pass. The build only receives the target Clerk publishable key. It compiles Pages Functions using the pinned Wrangler version and the repository's compatibility date and flags. Local smoke exercises the compiled Worker, routes and entry asset hash, plus preview access where applicable. The job hands over the candidate and hash manifest through the workflow workspace. The deploy job checks the manifest, Cloudflare settings, and branch tip before passing the tested bundle to Wrangler with `--no-bundle`. The hosted smoke then checks the deployment SHA and bindings and verifies the served entry asset. Production retains rollback to the previous healthy deployment.

Use four project-restricted contexts, one build and one deploy context for each target. Add only `VITE_CLERK_PUBLISHABLE_KEY` to each build context. Use the same key as the target Pages runtime.

The table describes the scripts on `main`. The guest preview on `dev` at `2d407236` checks the branch tip using the CircleCI checkout and `git ls-remote`. Its live deploy context contains only `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` and `VITE_CLERK_PUBLISHABLE_KEY`. Keep the protected-preview credentials out of that context while the guest workflow is active. Review [preview write access](../security/REPOSITORY_THREAT_MODEL.md#hosted-controls-checked-on-2026-12-29) before changing its scope.

| Context | Branch | Variables |
| --- | --- | --- |
| `chromo-pages-preview-build` | `dev` | Preview `VITE_CLERK_PUBLISHABLE_KEY` |
| `chromo-pages-production-build` | `main` | Production `VITE_CLERK_PUBLISHABLE_KEY` |
| `chromo-pages-preview` | `dev` | `CLOUDFLARE_ACCOUNT_ID`, account-scoped Pages Edit token `CLOUDFLARE_API_TOKEN`, GitHub Contents-read `GH_TOKEN`, preview `VITE_CLERK_PUBLISHABLE_KEY`, `PREVIEW_BASIC_AUTH`, `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` |
| `chromo-pages-production` | `main` | `CLOUDFLARE_ACCOUNT_ID`, separate account-scoped Pages Edit token `CLOUDFLARE_API_TOKEN` |

Use this restriction for both preview contexts. Replace both occurrences of `dev` with `main` for production.

```text
pipeline.git.repo_owner == "myntchoc" and pipeline.git.repo_name == "chromo" and pipeline.config.repository.name == "myntchoc/chromo" and pipeline.git.branch == "dev" and pipeline.config.ref == "refs/heads/dev" and pipeline.config.sha == pipeline.git.revision and pipeline.event.name == "push" and not job.ssh.enabled
```

1. Follow the [environment matrix](../architecture/ENVIRONMENT_MATRIX.md) and [deployment runbook](DEPLOYMENT_RUNBOOK.md). Inspect both existing Pages projects under **Settings → Build → Branch control** and review the recent deployment trigger and commit history. The current `dev` branch serves the canonical alias to guests, requires Clerk for account APIs, and rejects the immutable deployment hostname. Its middleware differs from the protected preview code staged on `main`. Preserve the current `dev` access policy when porting the build and smoke, unless an authorized rollout explicitly changes it.
2. For `chromo-dev`, disable automatic production branch deployments and set automatic preview deployments to **None** if the project is Git-integrated. Leave the existing project and domains in place. Coordinate with the legacy Actions workflow if it still publishes. In the same reviewed `dev` change, enable the `deploy-preview` default and disable the old preview deploy job. One committed push should produce one Wrangler deployment for that SHA. Check the served asset and complete a signed-in provider import with an isolated test account.
3. Before enabling automatic production releases on `chromo`, complete the hosted-dev rehearsal, rehearse failed-smoke rollback on a disposable project, provision the dedicated Pages Edit token, and verify that CircleCI is the sole production publisher. Treat a merge to `main` as a release. The build and deploy jobs each check the current branch tip with their CircleCI GitHub App checkout credentials, so a workflow for a superseded SHA cannot publish. Verify the active SHA, exact asset, matching bindings, and smoke results. To pause new production candidates, set the `deploy-production` default to `false` in a reviewed change and cancel any pending deploy runs.

On December 14, 2026, a read-only Cloudflare API check found both `chromo-dev` and `chromo` configured for Direct Upload. Each project's five most recent deployments used an ad hoc trigger with an idle build stage. The compatibility date and flags matched the repository for both targets. No Cloudflare Git build needed disabling at that check. Recheck during the approved rollout and complete the signed-in provider smoke on the deployed candidate. [Cloudflare branch build controls](https://developers.cloudflare.com/pages/configuration/branch-build-controls/) · [Cloudflare Pages project API](https://developers.cloudflare.com/api/pages/methods/get/)

## Classifier benchmark

Weekly scheduling and private catalog provisioning are deferred. This workflow is outside the Pages cutover.

The [100-cover input lock](../typography/benchmark/recognition-v13-100-input.json) fixes the reviewed cohort. The workflow stages artwork from its pinned manifests once, then runs the approved V22 revision and the candidate with the same catalog, executor, and two recognition processes. It rejects unmatched input locks, lower title association in any split, and title association on either known title-absent cover. It stores only aggregate metrics, the matched revisions and hashes, and changed case IDs.

Create a project-restricted `chromo-typography-benchmark` context on `main` with matching config and checkout revisions, and allow only scheduled or API events without SSH. Use the same source and SHA restrictions as the main Pages contexts, with `(pipeline.event.name == "schedule" or pipeline.event.name == "api")` in place of the push condition. Set `CHROMO_BENCHMARK_CATALOG_URL` to an approved private HTTPS archive and `CHROMO_BENCHMARK_CATALOG_SHA256` to its SHA-256. The archive needs a `catalog/` directory containing the complete 4,201-face registry and its authorized private inputs. Keep the archive and download URL in the approved private store. Do not attach the corpus artwork or archive to the pipeline.

In CircleCI project triggers, add a weekly Monday 01:00 UTC schedule on `main` with `typography-benchmark=true` after the workflow is on `main` and the restricted context is ready. For on-demand validation select `main` as both sources and set the same parameter. Require its matched report at the manual Vercel worker promotion step. [Schedule triggers](https://circleci.com/docs/guides/orchestrate/schedule-triggers/) · [Typography operations](../typography/runbook.md#independent-artwork-benchmark)
