# Historical verification on the Mac

The managed [CircleCI workflow](CIRCLECI.md) supersedes this procedure. The commands below record how to restore the deferred runner if the owner explicitly chooses to do so.

Chromo verification queues seven jobs on repository-scoped ARM64 Linux runners. The original PR and push triggers, four browser shards, and required `verify` and `repo-security` checks remain in place. The deploy jobs still use GitHub-hosted compute and run only for their existing push events. Exhausted hosted minutes can block deployment after verification succeeds, including on `dev` and `main`.

## Install and run

Use an Apple Silicon Mac with Docker Desktop, Node 24, Python 3.9 or later, and GitHub CLI. Authenticate GitHub CLI locally with access to the private repository, Actions metadata, and permission to administer its self-hosted runners. Keep the management credential in the host's GitHub CLI credential store. The runner receives one GitHub-issued JIT configuration through stdin.

1. Start Docker Desktop and build the local image with `npm run ci:build`. For the browser download comparison, build the smaller image with `npm run ci:build -- --mode download`.
2. Run `npm run ci:doctor`. It checks the workflow policy, image fingerprint, Docker capacity, host memory pressure, and GitHub trust settings. Docker Desktop manages its VM capacity independently. Keep Resource Saver enabled under Docker Desktop's Resources settings when compatible with your other workloads.
3. Inspect the queued run and review the entire revision that will execute, including the workflow, dependencies, and scripts. Pass the full approved commit SHA and, for a PR, the approved merge SHA.

```sh
gh run list --repo myntchoc/chromo --workflow verify.yml
gh api repos/myntchoc/chromo/pulls/PR_NUMBER --jq '{head: .head.sha, merge: .merge_commit_sha}'
npm run ci:start -- RUN_ID --sha HEAD_SHA --merge-sha MERGE_SHA
```

For a push on `main` or `dev`, pass `--sha` for the current branch tip and omit `--merge-sha`. Use a trusted local checkout whose verification workflow bytes match the approved remote revision. A changed PR head or merge SHA requires a fresh review. Do not start a session for a fork or a bot-authored PR. For bot changes, an approved maintainer can review and reproduce the patch on a maintainer-owned branch.

Sessions run in the foreground. `ci:watch -- RUN_ID` shows GitHub's job progress. `ci:status` lists recent runs and CI registrations. `ci:stats` shows current container and host memory use. `ci:stop` requests graceful session termination and works from another terminal. GitHub Actions remains the source of truth for job logs, artifacts, and conclusions.

## Resource and trust boundaries

The host lock is shared across worktrees. The 2 vCPU and 4 GiB budget includes 0.125 vCPU and 256 MiB for the macOS controller and its transient commands. Docker enforces the runner slots through per-container cgroups. Before provisioning and on each poll, the controller charges its own and completed helpers’ CPU time, plus live Docker clients and the npm launcher, against the reserve. It waits out CPU debt and stops the session if that debt exceeds one polling interval with active runners or the memory estimate exceeds the reserve. With no runners active, cold startup may take up to 30 seconds of pacing. The controller settles the full CPU charge before admitting a job. The estimate combines peak controller and largest completed helper RSS with live client and launcher RSS. macOS accounting is sampled, so short bursts are possible between checks. macOS and Docker Desktop's own VM and daemon overhead are shared host resources. Docker Desktop's global CPU, memory, swap, and disk settings are deliberately independent of the runner limits.

The controller inspects each container before it starts. Jobs use one Mesa software rendering thread. The VM scheduler can place work on any available core within the enforced CPU quota. Each one runs as UID 10001 with a read-only image, bounded writable tmpfs, bounded shared memory and process count, equal memory and memory-plus-swap settings, no extra capabilities, no host mounts or Docker socket, and no restart policy. Container logs are disabled. Docker destroys the writable mounts at exit. GitHub Actions retains workflow logs and the existing failure traces. Local session files contain counters, timestamps, and job and runner IDs.

GitHub accepts new JIT registrations only while the host controller is running an explicitly approved session. The controller requires a private repository, fork workflows disabled, no repository-level Actions secrets, and an approved repository writer set. It checks GitHub's job list and issues a runner just for the matching run ID, attempt, and shard or job. The image checks GitHub’s assignment metadata again before any workflow step runs. Repository writers are part of this trust boundary because they can submit workflows and choose labels. GitHub's JIT runner credentials are scoped to the single assignment. Production deployment secrets remain in their existing environments.

Before making the repo public or changing the trusted writers, stop the session and verify that the runner containers and registrations are gone. Keep untrusted workloads off the personal Mac.

## Failure and recovery

- The listener exits if no job starts within five minutes and any runner has a 43-minute watchdog. The controller retries a queued job at most once after a listener exit. Job failure remains visible in GitHub, including dependent check failures.
- For cancellation, cancel the run in GitHub or issue `ci:stop` to stop local work. Cancel the GitHub run separately if you want to clear a still-queued job.
- After a forced controller exit, run `ci:cleanup` to recover scoped stopped or orphaned containers and JIT registrations. The next session runs the same recovery before it provisions anything. If the interruption left completed jobs, rerun the whole workflow to give the new session a fresh set of jobs. Use `ci:status` to confirm cleanup. A Docker or GitHub outage can delay removal until access returns.
- On a memory, tmpfs, or process-limit failure, inspect the counters and use an already approved profile. Do not change the ceiling. If the browser version changes, update the pinned Playwright package and integrity in the image, rebuild it, and rerun both browser engines.
- If GitHub rejects an outdated runner, update the pinned ARM64 runner version and digest from its upstream release and rebuild. Retain only the current `chromo-ci:prebuilt` and, when benchmarking, `chromo-ci:tools` images. Remove old Chromo image IDs explicitly after checking them. Leave unrelated Docker resources untouched.

## Compare configurations

Use the same trusted PR head and merge commit. Run `gh run rerun RUN_ID --repo myntchoc/chromo` between attempts, then use `ci:start` with `--profile single`, `large`, `parallel`, `solo`, or `mixed`. Use `solo` when the Mac has less memory headroom. It runs one job at a time at 1.875 vCPU and 3 GiB plus the controller reserve. The default mixed profile starts checks at 1.625 vCPU and 3 GiB alongside the security scan at 0.25 vCPU and 768 MiB. After the scan finishes and both slots are free, each browser can use the combined 1.875 vCPU with 3 GiB and one worker. WebKit goes first because its shards have taken longest. The gate waits for the last container to exit and uses the small slot. The profiles and host reserve fit within the approved aggregate limits. The [benchmark notes](DISPOSABLE_CI_BENCHMARK.md) document the parallel trial and the criteria for selecting these allocations. Use `--mode download` for the on-demand browser comparison. Both modes share version-checked Node and system packages and use clean, job-local dependency directories. The browser download mode fetches the selected browser each job. The prebuilt mode embeds both browsers in the read-only image.

The controller retains up to 20 bounded JSON Lines files in `~/.local/state/chromo-ci`. Run `npm run ci:benchmark -- FILE [FILE ...]` to summarize each attempt. Job queue and step times are from GitHub. The controller waits eight seconds between polls and samples cgroup counters during each poll and memory-time uses trapezoidal integration, so very short jobs, peaks between samples, and the final interval before exit can be undercounted. Local cache and scratch state begin cold on each runner. Repeating runs measures variation with the same image and immutable browser payload. No shared mutable dependency cache is used.

## Rollback

A return to hosted verification requires explicit authorization. Stop and clean up any active session first. Revert the runner workflow integration and its policy together in a reviewed PR to restore the prior hosted tooling steps, routing, and cache behavior. Keep the two deployment jobs byte-for-byte intact. Verify the existing checks after restoring hosted compute availability. This rollback does not require a billing change.
