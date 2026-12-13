# Disposable CI benchmark

## Host and historical baseline

The test host was a Mac16,12 with 10 ARM64 cores, 16 GiB of RAM, and 70 GiB of free APFS space at discovery. Docker Desktop assigned its ARM64 VM 10 vCPUs, 8 GiB of RAM, and a 300-second Resource Saver timeout. Initial system-wide free memory was 41%, and the VM was asleep before the build. VM allocation describes available capacity. The local session counters measure runner cgroup consumption. Unrelated stopped containers, volumes, and global Docker allocations were left alone.

| Reference | Duration | Observed behavior |
| --- | ---: | --- |
| [Earlier hosted verification](https://github.com/myntchoc/chromo/actions/runs/49014484765) | 11m 12s | Hosted jobs ran in parallel. WebKit shard 3 took 11m 04s and was the longest job. The x64 npm cache restored in about 2 seconds for `checks`. |
| [Hosted attempt after quota exhaustion](https://github.com/myntchoc/chromo/actions/runs/49056827739) | 5s | Failed before any job obtained a runner. The GitHub Actions budget page showed $0.00 of $0.00 spent and usage blocked. |
| [PR #37 native ARM64](https://github.com/myntchoc/chromo/actions/runs/49057333412/attempts/2) | 23m 56s from run creation | All seven verification jobs passed on one runner registration. Browser jobs took 3m 12s to 4m 26s. The 257 MiB ARM64 npm cache took about 25 seconds to restore for shard 4, followed by 6 seconds for npm install. No host or cgroup measurements were collected for this historical run. |
| [First constrained pilot](https://github.com/myntchoc/chromo/actions/runs/49078866521/attempts/1) | Cancelled during the Chromium shard | The runner used 482 sampled CPU-seconds and 803.8 sampled GiB-seconds. Sampled peak memory was 1.967 GiB at a 2 GiB limit, without OOM. The Chromium job spent 52 seconds installing dependencies and ran browser tests for 422 seconds before cancellation. |

During the pilot, the warmed npm cache used 258 MiB of job-local scratch after installation. Removing it during the browser step reduced `memory.current` from 1,881,853,952 to 1,613,066,240 bytes. The workflow now discards the installation cache before browser and other test steps. Each fresh runner still installs npm packages from the lockfile and verifies their integrity.

The comparison uses native ARM64, with no AMD64 emulation. The historical hosted x64 result had a different runner fleet and is context for the historical queue and cache behavior.

## Lifecycle tests

- A second controller invocation was refused while the build held the host lock.
- Cancelling the first live Chromium job caused GitHub to report it cancelled and removed its JIT registration. The existing `always()` gate could still queue. A local stop and force-cancel cleared that attempt. The terminal checks showed zero Chromo CI containers and zero repository runner registrations.
- A forced controller exit immediately after JIT registration left one stopped container and one offline registration. `ci:cleanup` removed both.
- [Mismatched-revision test](https://github.com/myntchoc/chromo/actions/runs/49080048518/job/150972758243) assigned a JIT runner to a real security job with a deliberately incorrect approval SHA. GitHub reported a failure in **Set up runner**. Checkout, Git history scanning, and npm audit were skipped. Cleanup returned to zero registrations.

## Parallel limit trial

[Attempt 2](https://github.com/myntchoc/chromo/actions/runs/49080048518/attempts/2) started two Chromium jobs together at 0.937 vCPU, 1.875 GiB, and one test worker per slot. Both approved jobs passed the pre-job identity hook. Live cgroups showed `cpu.max=93700 100000`, `memory.max=2013265920`, `memory.swap.max=0`, and `pids.max=384` for each container.

Both Chromium jobs produced a 30-second timeout trace for the native YouTube player test. The controllers recorded zero OOMs. The captured data before cancellation included 1,767 CPU-seconds, 2,999 GiB-seconds, 3.587 GiB peak aggregate memory, and 31% minimum host free memory. The fixture timed out while Playwright was issuing browser interactions, so this workload rejected the two-heavy-job configuration. The benchmark did not relax assertions or test deadlines. The controller used 9.7 MiB RSS in a host sample during the run.

## Workload sizing

The focused comparison reran the same native-player test from revision `af24d0d5` in Chromium desktop and WebKit tablet. Both probes used the same immutable browser image, one Playwright worker, and a fresh npm install. The browser column includes Playwright's reported run time. Container CPU use includes npm and the two tests.

| Heavy slot | Result | Browser time | Container CPU | Peak container memory |
| --- | --- | ---: | ---: | ---: |
| 1.875 vCPU, 3.75 GiB | 2 passed | 44.5 s | 106.55 CPU-s | 2.075 GiB |
| 1.625 vCPU, 3 GiB | 2 passed | 43.6 s | 97.89 CPU-s | 2.010 GiB |

The initial mixed profile reserved 1.625 vCPU and 3 GiB for one heavy job. A second slot can use 0.25 vCPU and 768 MiB for the security scan or verification gate. This retains a means to overlap the fast jobs with a browser or the checks job without putting two heavy browser jobs on sub-core slots. The focused timing difference is based on one probe per profile. The full-workflow GitHub evidence and raw sample summary are linked from [PR #40](https://github.com/myntchoc/chromo/pull/40).

The prebuilt image occupied 2.858 GB of logical image size and 734 MB of compressed content. The on-demand image measured 2.034 GB logical and 499 MB compressed. The first clean prebuilt preparation took 368 seconds, including registry downloads and Docker export. On the later cached build, the prebuilt target took 68 seconds and the tools target reused those common layers and exported in 3 seconds.

The on-demand probe at 1.625 vCPU also passed both tests. Installing both browsers took 25 seconds and used 563 MiB of runner scratch. The probe used 120.82 CPU-seconds and peaked at 2.562 GiB, versus 97.89 CPU-seconds and 2.010 GiB with prebuilt browsers. This trades approximately 235 MB of compressed image content for lower per-job setup and memory use.

During [the first full-profile run](https://github.com/myntchoc/chromo/actions/runs/49082019231), both Chromium shards and the non-browser checks passed. The security scan ran for 51 seconds alongside the first Chromium shard and passed. The first WebKit shard exposed two fixture races involving a recording ending during the reduced-motion assertion and playback starting after the glide sample deadline. The tests now leave the last tone playing, wait for seekable audio, activate playback from the keyboard, and start the late-frame measurement deadline once playback starts. The assertions and browser projects are preserved. A focused run at the same cap passed both tests on Chromium desktop and WebKit desktop, and passed the glide test on WebKit compact, where the audio-band test already skips.

## Browser contention and worker count

[The next WebKit run](https://github.com/myntchoc/chromo/actions/runs/49087676465/job/150996849947) passed both revised fixtures. It also revealed that the delayed cover could arrive after the 3.5-second lyric cue and that a single test performing three independent playlist imports could exceed 30 seconds. The cover test now seeks just past a 10-second cue in the same 16-second recording. The three player scenarios get independent contexts, with the original assertions and a 30-second limit per test.

Before splitting those cases, I repeated the two affected WebKit desktop tests twice per configuration at `88ff9247`. Both configurations used the same 1.625 vCPU and 3 GiB limits, one Playwright worker, and fresh npm directories.

| Schedulable VM CPUs | Results | Browser time | npm setup | CPU including setup | Throttled time | Peak memory |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| All 10, default renderer | 3/4 | 1.5 min | 42 s | 190.60 s | 150.18 s | 2,142,478,336 B |
| CPUs 0–1, one Mesa thread | 4/4 | 1.4 min | 27 s | 160.77 s | 15.56 s | 2,164,629,504 B |

The two-CPU affinity and `LP_NUM_THREADS=1` were applied together in this trial. The probe cannot attribute the difference to either setting alone. The two player timings in the second probe were 27.8 and 24.9 seconds. That narrow margin motivated the fixture split. The CPU figures include setup, whose duration varied across runs. Throttled time is the cgroup counter across threads and can exceed elapsed time.

At `91f1d4ca`, the next probe ran the delayed-cover case and all three native-player scenarios on Chromium desktop, WebKit desktop and WebKit compact. To reproduce, use a fresh archive of that commit in the prebuilt image at 1.625 vCPU and 3 GiB with the two-CPU affinity and one Mesa thread. Install locked dependencies as in the workflow, then run the command below with each worker count.

```sh
npm run test:browser -- --workers=1 --reporter=list --project=chromium-desktop --project=webkit-desktop --project=webkit-compact --grep 'late artwork keeps|only plays an eligible YouTube video|retrying a failed YouTube|YouTube recordings with a shared cover'
```

| Workers | Results | Browser time | Longest test | npm setup | CPU including setup | Throttled time | Peak memory |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 12/12 | 1.8 min | 15.6 s | 42 s | 217.94 s | 19.24 s | 2,071,224,320 B |
| 2 | 12/12 | 1.8 min | 25.3 s | 27 s | 210.38 s | 36.43 s | 2,596,691,968 B |

One worker leaves more memory and time before the test deadline. Two workers showed no browser throughput gain at Playwright’s reported precision. The faster dependency setup in the two-worker trial precludes attributing the lower total CPU to worker count.

## Final scheduling choice

[Chromium shard 1](https://github.com/myntchoc/chromo/actions/runs/49094623082/job/151018784043) took 22m 53s with fixed affinity, including 187 passes and two remote artwork timeouts. Earlier mixed runs took 13m 53s and 14m 09s. Host load varied. To check affinity independently, the next probes repeated the same remote artwork test on Chromium desktop, Chromium compact and WebKit desktop at `5c8d1617` using one worker.

| vCPU / GiB | CPU placement and Mesa threads | Passed | Browser time | CPU including npm | Peak bytes |
| --- | --- | ---: | ---: | ---: | ---: |
| 1.625 / 3 | 0–1, one | 1/3 | 1.8 min | 214.53 s | 2,118,467,584 |
| 1.625 / 3 | Scheduler, one | 2/3 | 1.6 min | 199.76 s | 2,099,003,392 |
| 1.875 / 3.75 | Scheduler, default | 2/3 | 1.7 min | 222.82 s | 2,083,213,312 |

Fixed affinity lost on time, reliability, CPU and peak memory in the matched 1.625 vCPU comparison. Both unpinned trials still exceeded WebKit’s 30-second deadline across two playlist imports. Each import now runs in its own test with the same assertions and deadline. The six resulting cases passed at 1.875 vCPU and 3 GiB with one Mesa thread, peaking at 1,872,506,880 bytes. Browser time was 1.5 minutes and the longest case took 24.5 seconds. This probe also ran type checking and linting so its 215.84 CPU-seconds include extra work.

The final mixed profile overlaps checks with security. Once the scan completes, no other independent lightweight job can start before all browser shards finish. A new browser can therefore use both slots’ CPU quotas while keeping the 3 GiB memory cap. The controller rechecks the sum of live and proposed allocations before every admission. The gate waits for cleanup of the last browser. This choice preserves measured overlap capacity and prioritizes headroom on the longest tests. The full workflow measurements in PR #40 give the cost per successful run.
