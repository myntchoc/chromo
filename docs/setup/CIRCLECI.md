# CircleCI setup and cutover

Chromo's CircleCI pipeline runs on managed Linux containers. It checks TypeScript, lint, database migrations, unit tests, Pages in local and preview mode, Python typography, and repository security. Playwright runs Chromium and WebKit at desktop, tablet, mobile, and compact widths. The `verify` job requires every job, including both browser jobs and `repo-security`, to pass. Browser job pages show JUnit results and retain Playwright traces for failed tests.

The first run needs no CircleCI variables, deployment contexts, or Docker Desktop. Both CircleCI deploy flags start disabled. The [Mac runner](DISPOSABLE_CI.md) and its GitHub Actions deployments are the fallback while CircleCI is being verified.

## Connect GitHub and run the pilot

1. In CircleCI's **Create a project** screen, use project name `chromo` and pipeline name `build-and-test`. Select **GitHub Cloud**. In GitHub, grant the CircleCI GitHub App access to **Only select repositories**, and choose `myntchoc/chromo` in the `myntchoc` account. Repository or organization app approval may be required.
2. Back in CircleCI, select `myntchoc/chromo` for checkout. Use the same repository as the config source and enter `.circleci/config.yml`. If the wizard suggests generating a config because the default branch lacks the file, use the repository path in **Review and finish setup**. The checked-in file comes from CircleCI's migration branch, `ci/chromo-circleci`.
3. Use the **All pushes** trigger so PR branch updates and pushes to both `dev` and `main` run. Use a single push trigger to avoid duplicate runs for open PRs. For an initial run before enabling the trigger, use **Pipelines → Trigger Pipeline**, select `build-and-test`, and use `ci/chromo-circleci` for both the config and checkout branches. Leave both deploy parameters disabled.
4. Confirm the pipeline used the pushed commit, `verify` passed, and the CircleCI status appeared against the same commit in GitHub. Open the two browser job summaries and confirm each engine reported tests for all four widths. Check the credits and duration of the run in CircleCI.

[Create a project](https://circleci.com/docs/guides/getting-started/create-project/) · [Trigger a pipeline](https://circleci.com/docs/guides/orchestrate/triggers-overview/) · [GitHub status updates](https://circleci.com/docs/guides/integration/status-updates/)

Run `circleci config validate` and `circleci config process .circleci/config.yml` from the repo root to check config changes before pushing. A missing browser or Linux system library should fail the corresponding browser job. Inspect that job's log before retrying. If CircleCI cannot fetch the repo or config, check the GitHub App installation, repository selection, and that the chosen config branch contains the file.

## Prepare Pages deployment contexts

Review the [environment matrix](../architecture/ENVIRONMENT_MATRIX.md) and [deployment runbook](DEPLOYMENT_RUNBOOK.md) before deploying. Keep provider keys and database credentials in their target Pages bindings.

In **Organization Settings → Contexts**, create independent `chromo-pages-preview` and `chromo-pages-production` contexts. Restrict each to the `chromo` CircleCI project before adding variables. Add the preview expression below. For the production context, replace both occurrences of `dev` with `main`.

```text
pipeline.git.repo_owner == "myntchoc" and pipeline.git.repo_name == "chromo" and pipeline.config.repository.name == "myntchoc/chromo" and pipeline.git.branch == "dev" and pipeline.config.ref == "refs/heads/dev" and pipeline.config.sha == pipeline.git.revision and pipeline.event.name == "push" and not job.ssh.enabled
```

| Variable | Preview | Production |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Account hosting `chromo-dev` | Account hosting `chromo` |
| `CLOUDFLARE_API_TOKEN` | Dedicated Pages Edit token scoped to the preview account | Separate Pages Edit token scoped to the production account |
| `VITE_CLERK_PUBLISHABLE_KEY` | Preview `pk_test_` key matching the Pages binding | Production `pk_live_` key matching the Pages binding |
| `GH_TOKEN` | Fine-grained GitHub token with Contents read on `myntchoc/chromo` for checking the current branch tip | Same scope for checking the production branch tip |
| `PREVIEW_BASIC_AUTH`, `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` | Required when the checked-out preview deploy script uses Cloudflare Access and Basic auth | Leave out |

The preview deploy script checks the access policy encoded in the commit being deployed. Confirm that script and the target bindings agree on public versus protected preview before adding its smoke credentials. Enter values in CircleCI's context UI. Keep project-level environment variables free of deployment secrets. [CircleCI contexts](https://circleci.com/docs/guides/security/contexts/)

## Cut over after the pilot

1. Verify the CircleCI job status on a pilot PR. In the GitHub ruleset for `main`, add the observed CircleCI `verify` status and select CircleCI as its source. Require up-to-date PR branches because GitHub App push verification tests the pushed branch commit. Confirm the rule on a PR before retiring the Actions-sourced `verify` and `repo-security` requirements. CircleCI's gate includes the security job.
2. Bring the CircleCI configuration onto `dev` first. Confirm the checkout's preview deploy script, isolated bindings, and context restrictions. In the same reviewed `dev` change, set the `deploy-preview` default to `true` and disable the GitHub Actions preview deploy job. Check that exactly one job published the intended SHA to [hosted dev](https://dev.chromo-dev.pages.dev). Review the deploy smoke results and complete a signed-in provider import with an isolated test account.
3. On a separately authorized production release, prepare the production context, set `deploy-production` to `true` on `main`, and disable the GitHub Actions production deploy job in the same release change. The CircleCI job runs only on a `main` push after `verify` passes. The existing deploy script checks the live SHA, bindings, and smoke results and rolls back a failed active release. Confirm the published SHA and smoke results for [chromo.live](https://chromo.live).
4. After both branch deployments and the GitHub merge gate have been verified, retire the GitHub Actions workflow in a reviewed change. Stop and clean up any remaining Mac runner session using [the fallback runbook](DISPOSABLE_CI.md).

Each environment's deploy job requires the config and checkout branches to match and runs serially per environment. The deploy contexts also require the config revision to match the checked-out revision. A manual pilot run, a tag, or a PR event does not deploy. If a deploy fails, check the existing deployment and rollback instructions before retrying. To revert the CI migration, pause the relevant CircleCI deploy path, restore the GitHub Actions workflow and its required checks, then restore the Mac runner path. Keep only one deploy path enabled per branch.

[GitHub rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#require-status-checks-to-pass) · [CircleCI deploy serialization](https://circleci.com/docs/guides/orchestrate/controlling-serial-execution-across-your-organization/)
