#!/usr/bin/env python3
"""Run approved Chromo verification jobs on disposable Docker runners."""
import argparse
import base64
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import resource
import secrets
import signal
import subprocess
import sys
import time

from guards import (
    JOBS, LIGHT, MIB, OWNER_LABEL, PREFIX, require, scratch_mounts,
    validate_container, validate_jit, validate_jobs, validate_policy, validate_pull,
    validate_repository, validate_run, validate_workflow,
)

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
POLICY = json.loads((HERE / "policy.json").read_text())
REPO = POLICY["repository"]
STATE = Path.home() / ".local/state/chromo-ci"
RUNNER_NAME = re.compile(r"chromo-ci-[0-9]+-[0-9]+-[0-9]+-[a-f0-9]{12}")
MODES = {"prebuilt": "prebuilt", "download": "tools"}
SAMPLE_SECONDS = 8
stopping = False


def command(args, *, data=None, timeout=25):
    try:
        result = subprocess.run(args, input=data, text=True, capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise ValueError(f"{args[0]} operation timed out") from None
    if result.returncode:
        message = re.search(r"\(HTTP (\d+)\)", result.stderr)
        suffix = f" (HTTP {message[1]})" if message else f" (exit {result.returncode})"
        raise ValueError(f"{args[0]} {args[1]} failed{suffix}")
    return result.stdout


def api(path="", *, method="GET", payload=None, pages=False):
    args = ["gh", "api", "--hostname", "github.com", "-X", method, f"repos/{REPO}{path}"]
    if pages:
        args += ["--paginate", "--slurp"]
    if payload is not None:
        args += ["--input", "-"]
    raw = command(args, data=json.dumps(payload) if payload is not None else None)
    return json.loads(raw) if raw.strip() else None


def docker(*args):
    return command(["docker", "--context", "desktop-linux", *args])


@contextmanager
def session_lock():
    STATE.mkdir(parents=True, mode=0o700, exist_ok=True)
    require(STATE.stat().st_uid == os.getuid() and STATE.stat().st_mode & 0o077 == 0 and not STATE.is_symlink(),
            "CI state must be a private directory owned by this user")
    fd = os.open(STATE / "lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w"):
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("Another Chromo CI operation holds the host lock") from None
        yield


def registrations():
    pages = api("/actions/runners?per_page=100", pages=True)
    return [runner for page in pages for runner in page["runners"] if RUNNER_NAME.fullmatch(runner["name"])]


def containers():
    entries = docker("ps", "-a", "--filter", f"label={OWNER_LABEL}=1", "--format", "{{.ID}} {{.Names}}")
    return [ident for ident, name in (line.split() for line in entries.splitlines()) if RUNNER_NAME.fullmatch(name)]


def remove_registration(name):
    for attempt in range(3):
        runner = next((runner for runner in registrations() if runner["name"] == name), None)
        if runner is None:
            return
        try:
            api(f'/actions/runners/{runner["id"]}', method="DELETE")
            return
        except ValueError as error:
            if "HTTP 404" in str(error):
                return
            if "HTTP 422" not in str(error) or attempt == 2:
                raise
            time.sleep(2)


def cleanup():
    errors = []
    for list_resources, remove in (
        (containers, lambda ident: docker("rm", "-fv", ident)),
        (registrations, lambda runner: remove_registration(runner["name"])),
    ):
        try:
            resources = list_resources()
        except ValueError as error:
            errors.append(str(error))
            continue
        for resource in resources:
            try:
                remove(resource)
            except ValueError as error:
                errors.append(str(error))
    require(not errors, "Cleanup needs another attempt: " + ", ".join(errors))


def check_trust():
    collaborators = api("/collaborators?per_page=100", pages=True)
    writers = [user["login"] for page in collaborators for user in page
               if any(user["permissions"].get(role) for role in ("push", "maintain", "admin"))]
    validate_repository(api(), api("/actions/permissions/fork-pr-workflows-private-repos"),
                        writers, api("/actions/secrets"), POLICY)


def local_workflow():
    source = (ROOT / POLICY["workflow"]).read_bytes()
    validate_workflow(source)
    return source


def authorize(args, run):
    pull_number = validate_run(run, args.run_id, args.sha, POLICY)
    if pull_number is not None:
        require(args.merge_sha is not None, "A PR session requires the approved --merge-sha")
        validate_pull(api(f"/pulls/{pull_number}"), args.sha, args.merge_sha, POLICY)
        merge = api(f"/git/commits/{args.merge_sha}")
        require([parent["sha"] for parent in merge["parents"]] ==
                [run["pull_requests"][0]["base"]["sha"], args.sha],
                "Approved merge parents differ from the workflow run")
    else:
        require(args.merge_sha is None, "Push sessions do not take --merge-sha")
        branch = run["head_branch"]
        require(api(f"/git/ref/heads/{branch}")["object"]["sha"] == args.sha,
                "The approved push is no longer the protected branch tip")
    remote = api(f'/contents/{POLICY["workflow"]}?ref={args.merge_sha or args.sha}')
    require(base64.b64decode(remote["content"]) == local_workflow(),
            "GitHub workflow differs from the local approved workflow")


def image_source():
    fingerprint = hashlib.sha256()
    for name in ("Dockerfile", "runner.sh", "job-started.sh"):
        fingerprint.update((HERE / name).read_bytes())
    return fingerprint.hexdigest()


def image_for(mode):
    tag = f"chromo-ci:{MODES[mode]}"
    image, = json.loads(docker("image", "inspect", tag))
    require(image["Architecture"] == "arm64" and image["Os"] == "linux"
            and image["Config"]["User"] == "10001:10001"
            and image["Config"]["Labels"].get("io.chromo.ci.source") == image_source(),
            "Runner image does not match the approved local build")
    return image["Id"], image["Size"]


def build(mode):
    target = MODES[mode]
    args = ["docker", "--context", "desktop-linux", "build", "--platform", "linux/arm64",
            "--target", target, "--label", f"io.chromo.ci.source={image_source()}",
            "-t", f"chromo-ci:{target}", str(HERE)]
    subprocess.run(args, check=True, timeout=1200)
    print(image_for(mode))


def inspect_container(ident):
    info, = json.loads(docker("inspect", "--type", "container", ident))
    return info


def host_pressure():
    output = command(["/usr/bin/memory_pressure", "-Q"])
    match = re.search(r"System-wide memory free percentage: (\d+)%", output)
    require(match, "Unable to measure Mac memory pressure")
    return int(match[1])


def preflight(slots):
    require(platform.system() == "Darwin" and platform.machine() == "arm64", "Apple Silicon Mac required")
    info = json.loads(docker("info", "--format", "{{json .}}"))
    require(info["Architecture"] == "aarch64" and info["CgroupVersion"] == "2"
            and not info["Swarm"]["LocalNodeState"] == "active", "Expected local ARM64 Docker Desktop with cgroup v2")
    required_memory = sum(slot["memoryMiB"] for slot in slots) + POLICY["controllerReserve"]["memoryMiB"]
    require(info["MemTotal"] >= required_memory * MIB and info["NCPU"] >= 2,
            "Docker VM capacity is below the approved profile")
    memory = int(command(["/usr/sbin/sysctl", "-n", "hw.memsize"]))
    require(host_pressure() * memory // 100 >= (required_memory + 1024) * MIB,
            "Mac memory pressure is too high for this profile")


class HostBudget:
    """Charge the Mac controller and CLI processes to the reserved slot."""
    def __init__(self):
        self.previous = time.monotonic()
        self.cpu = 0.0
        self.parent = os.getppid()

    def enforce(self, cpu, memory, *, provisioning=False):
        reserve = POLICY["controllerReserve"]
        require(memory <= reserve["memoryMiB"] * MIB, "Controller memory reserve exceeded")
        now = time.monotonic()
        # Charge one interval at a time. Idle periods cannot bank future CPU.
        delay = (cpu - self.cpu) * 1000 / reserve["cpuMillis"] - (now - self.previous)
        # A cold npm and Docker startup can take more than one poll's CPU.
        # Settle the entire charge before admitting the first runner.
        require(delay <= (30 if provisioning else SAMPLE_SECONDS), "Controller CPU reserve exceeded")
        if delay > 0:
            time.sleep(delay)
        self.previous = time.monotonic()
        self.cpu = cpu

    def check(self, active, evidence):
        # Synchronous helpers run one at a time. Count their high-water RSS
        # alongside the controller, npm launcher and still-attached Docker CLIs.
        pids = [self.parent, *(runner["proc"].pid for runner in active.values())]
        rows = command(["/bin/ps", "-o", "pid=,rss=,time=,comm=", "-p", ",".join(map(str, pids))])
        usage = [resource.getrusage(who) for who in (resource.RUSAGE_SELF, resource.RUSAGE_CHILDREN)]
        cpu = sum(item.ru_utime + item.ru_stime for item in usage)
        memory = sum(item.ru_maxrss for item in usage)  # Darwin reports bytes.
        for row in rows.splitlines():
            pid, rss, elapsed, name = row.split(None, 3)
            if int(pid) == self.parent and not name.startswith("npm "):
                continue
            minutes, seconds = elapsed.split(":")
            cpu += int(minutes) * 60 + float(seconds)
            memory += int(rss) * 1024
        evidence.write("controller", cpuSeconds=round(cpu, 4), memoryEstimateBytes=memory)
        self.enforce(cpu, memory, provisioning=not active)


class Evidence:
    def __init__(self, key):
        self.path = STATE / f"{key}.jsonl"
        self.file = self.path.open("x", encoding="utf-8")
        self.size = 0
        for old in sorted(STATE.glob("*.jsonl"), key=lambda p: p.stat().st_mtime, reverse=True)[20:]:
            old.unlink()

    def write(self, event, **fields):
        line = json.dumps(dict(event=event, time=time.time(), **fields), separators=(",", ":")) + "\n"
        require(self.size + len(line) <= 2 * MIB, "Session evidence reached its size cap")
        self.file.write(line)
        self.file.flush()
        self.size += len(line)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.file.close()


def create_runner(job, slot, image, args, run, evidence):
    mode, run_id, attempt = args.mode, args.run_id, run["run_attempt"]
    ref = (f'refs/pull/{run["pull_requests"][0]["number"]}/merge' if args.merge_sha
           else f'refs/heads/{run["head_branch"]}')
    job_key = "browser" if job["name"].startswith("Browser") else JOBS[job["name"]]
    name = f"{PREFIX}{run_id}-{attempt}-{job['id']}-{secrets.token_hex(6)}"
    args = [
        "create", "-i", "--init", "--name", name, "--label", f"{OWNER_LABEL}=1",
        "--user", "10001:10001", "--read-only", "--cap-drop=ALL",
        "--security-opt=no-new-privileges", "--network=bridge", "--cgroupns=private",
        "--restart=no", "--log-driver=none", "--pids-limit=384", "--shm-size=128m",
        "--cpus", str(slot["cpuMillis"] / 1000), "--env", "LP_NUM_THREADS=1",
        "--memory", f'{slot["memoryMiB"]}m', "--memory-swap", f'{slot["memoryMiB"]}m',
        "--env", f'CHROMO_CI_WORKERS={slot["workers"]}', "--env", f"CHROMO_CI_BROWSER_MODE={mode}",
        "--env", f"CHROMO_RUN={run_id}", "--env", f"CHROMO_ATTEMPT={attempt}",
        "--env", f"CHROMO_SHA={args.merge_sha or args.sha}", "--env", f"CHROMO_JOB={job_key}",
        "--env", f'CHROMO_WORKFLOW_REF={REPO}/{POLICY["workflow"]}@{ref}',
    ]
    if mode == "download":
        args += ["--env", "PLAYWRIGHT_BROWSERS_PATH=/session/browsers"]
    for mount, options in scratch_mounts(slot).items():
        args += ["--tmpfs", f"{mount}:{options}"]
    ident = docker(*args, image).strip()
    try:
        validate_container(inspect_container(ident), slot, image)
        label, = job["labels"]
        response = api("/actions/runners/generate-jitconfig", method="POST",
                       payload={"name": name, "runner_group_id": 1, "labels": [label], "work_folder": "_work"})
        jit = validate_jit(response, name, label)
        proc = subprocess.Popen(["docker", "--context", "desktop-linux", "start", "-ai", ident],
                                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with proc.stdin:
            proc.stdin.write(jit.encode("ascii") + b"\n")
        evidence.write("runner-start", job=job["id"], runner=response["runner"]["id"], slot=slot)
        return {"name": name, "container": ident, "job": job["id"], "runner": response["runner"]["id"],
                "proc": proc, "start": time.monotonic(), "slot": slot}
    except BaseException:
        docker("rm", "-fv", ident)
        remove_registration(name)
        raise


def sample_runner(runner):
    data = docker("exec", runner["container"], "sh", "-ec", """
        for file in cpu.stat cpu.max memory.current memory.max memory.peak memory.events memory.swap.max io.stat pids.current pids.max; do
          printf '%s:' "$file"
          tr '\\n' ';' < "/sys/fs/cgroup/$file"
          echo
        done
        awk '/^(anon|file|shmem|inactive_file) / {print "mem_"$1":"$2}' /sys/fs/cgroup/memory.stat
        df -kP /session | tail -1 | awk '{print "scratchKiB:"$3}'
    """)
    sample = {}
    for line in data.splitlines():
        field, value = line.split(":", 1)
        if field in {"cpu.stat", "memory.events"}:
            sample[field] = {key: int(number) for key, number in (pair.split() for pair in value.strip(";").split(";"))}
        elif field == "io.stat":
            sample[field] = [dict((key, int(number)) for key, number in
                                  (pair.split("=") for pair in device.split()[1:]))
                               for device in value.strip(";").split(";") if device]
        elif field == "cpu.max":
            sample[field] = [int(limit) for limit in value.strip(";").split()]
        else:
            sample[field] = int(value.strip(";"))
    slot = runner["slot"]
    quota, period = sample["cpu.max"]
    require(quota * 1000 == period * slot["cpuMillis"]
            and sample["memory.max"] == slot["memoryMiB"] * MIB
            and sample["memory.swap.max"] == 0 and sample["pids.max"] == 384,
            "Effective cgroup limits differ from Docker's configured limits")
    return sample


def reap(runner, evidence, graceful=False):
    ident = runner["container"]
    try:
        if graceful and runner["proc"].poll() is None:
            docker("stop", "--time", "12", ident)
        status = inspect_container(ident)["State"]
        evidence.write("runner-stop", job=runner["job"], runner=runner["runner"],
                       oom=bool(status["OOMKilled"]), exit=status["ExitCode"])
    finally:
        try:
            docker("rm", "-fv", ident)
        finally:
            try:
                runner["proc"].wait(timeout=10)
            except subprocess.TimeoutExpired:
                runner["proc"].kill()
                runner["proc"].wait()
            remove_registration(runner["name"])


def job_record(job):
    def step_record(step):
        return {key: step.get(key) for key in ("number", "name", "started_at", "completed_at", "conclusion")}
    return {key: job.get(key) for key in
            ("id", "name", "created_at", "started_at", "completed_at", "conclusion", "runner_id")
            } | {"steps": [step_record(step) for step in job["steps"]]}


def allocate_slot(profile, index, active, name, scan_done):
    slots = POLICY["profiles"][profile]
    slot = slots[index]
    # After the scan, the gate depends on every browser shard. Its CPU
    # allocation can be used by each new browser until the gate is eligible.
    if profile == "mixed" and scan_done and not active and name.startswith("Browser tests"):
        slot = dict(slot, cpuMillis=sum(item["cpuMillis"] for item in slots))
    for key, ceiling in POLICY["aggregate"].items():
        allocated = sum(runner["slot"][key] for runner in active.values())
        require(allocated + slot[key] + POLICY["controllerReserve"][key] <= ceiling,
                f"Active runners exceed the aggregate {key} budget")
    return slot


def execute(args, key, slots, image, image_bytes, evidence, budget):
    path = f"/actions/runs/{args.run_id}"
    run = api(path)
    attempt = run["run_attempt"]
    authorize(args, run)
    require(run["status"] != "completed", "Run is already complete; queue a new attempt explicitly")
    evidence.write("session-start", run=args.run_id, attempt=attempt, sha=args.sha,
                   merge=args.merge_sha, profile=args.profile, mode=args.mode, slots=slots, imageBytes=image_bytes)
    print(f"https://github.com/{REPO}/actions/runs/{args.run_id}/attempts/{attempt}", flush=True)
    active, handled, failures, issued = {}, {}, {}, {}
    retry_after = {}
    start = last_trust_check = time.monotonic()
    while not stopping and not (STATE / f"{key}.stop").exists():
        require(time.monotonic() - start < 2 * 60 * 60, "CI session reached its two-hour deadline")
        if time.monotonic() - last_trust_check >= 60:
            check_trust()
            last_trust_check = time.monotonic()
        current = api(path)
        require(current["run_attempt"] == attempt, "Run attempt changed")
        jobs_path = f"{path}/attempts/{attempt}/jobs?per_page=100"
        jobs = [job for page in api(jobs_path, pages=True) for job in page["jobs"]]
        validate_jobs(jobs, args.run_id, attempt)
        by_id = {job["id"]: job for job in jobs}
        samples = []
        for index, runner in list(active.items()):
            job = by_id[runner["job"]]
            if job["runner_id"] and job["runner_id"] != runner["runner"]:
                raise ValueError("GitHub assigned the approved job to a different runner")
            if job["status"] == "completed":
                runner.setdefault("finished", time.monotonic())
            finish_timeout = "finished" in runner and time.monotonic() - runner["finished"] >= 25
            if runner["proc"].poll() is not None or finish_timeout or (
                job["status"] == "queued" and time.monotonic() - runner["start"] >= 300
            ):
                reap(runner, evidence, graceful=finish_timeout)
                del active[index]
                if job["status"] == "queued":
                    failures[job["id"]] = failures.get(job["id"], 0) + 1
                    require(failures[job["id"]] < 2, "Runner failed to accept a job twice")
                    retry_after[job["id"]] = time.monotonic() + 15
                continue
            try:
                sample = sample_runner(runner)
            except ValueError:
                if inspect_container(runner["container"])["State"]["Running"]:
                    raise
            else:
                samples.append({"job": job["id"], "runner": runner["runner"], **sample})
        if samples:
            evidence.write("sample", hostMemoryFreePercent=host_pressure(), activeRunners=len(active),
                           aggregateMemoryBytes=sum(x["memory.current"] for x in samples), runners=samples)
        for job in jobs:
            if job["name"] in JOBS and job["status"] == "completed" and job["id"] not in handled:
                if job["runner_id"]:
                    require(job["runner_id"] in issued.get(job["id"], set()),
                            "Job was assigned outside this authorized session")
                handled[job["id"]] = job
                evidence.write("job-complete", **job_record(job))
                print(f'{job["conclusion"]:>10}  {job["name"]}', flush=True)
        budget.check(active, evidence)
        if not active and (len(handled) == len(JOBS) or current["status"] == "completed"):
            require(len(handled) == len(JOBS) and all(
                job["conclusion"] == "success" and job["runner_id"] for job in handled.values()
            ) and len({job["runner_id"] for job in handled.values()}) == len(JOBS),
                "Verification did not complete successfully with one runner per job")
            evidence.write("verification-success")
            return
        queued = [job for job in jobs if job["name"] in JOBS and job["status"] == "queued"
                  and not (active and job["name"] == "verify")
                  and time.monotonic() >= retry_after.get(job["id"], 0)
                  and job["id"] not in {runner["job"] for runner in active.values()}]
        for index in reversed(range(len(slots))):
            if index in active or stopping:
                continue
            slot = slots[index]
            candidates = [job for job in queued if job["name"] in LIGHT] if slot.get("lightOnly") else queued
            if not candidates:
                continue
            priority = ({"checks": 0, "Browser tests (shard 3/4)": 1, "Browser tests (shard 4/4)": 2}
                        if args.profile == "mixed" else {"Browser tests (shard 1/4)": 0})
            job = min(candidates, key=lambda job: (priority.get(job["name"], 3), job["name"]))
            scan_done = any(item["name"] == "repo-security" for item in handled.values())
            slot = allocate_slot(args.profile, index, active, job["name"], scan_done)
            check_trust()
            last_trust_check = time.monotonic()
            authorize(args, api(path))
            if stopping or (STATE / f"{key}.stop").exists():
                break
            require(len(containers()) == len(active), "Unexpected Chromo runner consumes the shared budget")
            budget.check(active, evidence)
            active[index] = create_runner(job, slot, image, args, run, evidence)
            issued.setdefault(job["id"], set()).add(active[index]["runner"])
            queued.remove(job)
        time.sleep(SAMPLE_SECONDS)
    evidence.write("session-stopped")
    raise ValueError("Session stopped before verification completed")


def start(args):
    slots = POLICY["profiles"][args.profile]
    with session_lock():
        budget = HostBudget()
        preflight(slots)
        check_trust()
        image, image_bytes = image_for(args.mode)
        cleanup()
        key = f"{args.run_id}-{secrets.token_hex(6)}"
        for old in STATE.glob("*.stop"):
            old.unlink()
        (STATE / "active").write_text(key)
        print(f"Evidence: {STATE / (key + '.jsonl')}", flush=True)
        try:
            with Evidence(key) as evidence:
                budget.check({}, evidence)
                execute(args, key, slots, image, image_bytes, evidence, budget)
        finally:
            try:
                for ident in containers():
                    docker("stop", "--time", "12", ident)
            finally:
                try:
                    cleanup()
                finally:
                    (STATE / "active").unlink(missing_ok=True)
                    (STATE / f"{key}.stop").unlink(missing_ok=True)


def stop():
    key = (STATE / "active").read_text()
    require(re.fullmatch(r"[0-9]+-[a-f0-9]{12}", key), "Invalid active session identifier")
    (STATE / f"{key}.stop").touch()
    print("Stop requested. Running jobs receive SIGTERM; see GitHub Actions for their outcome.")


def on_signal(_signum, _frame):
    global stopping
    stopping = True


def main():
    os.umask(0o077)
    validate_policy(POLICY)
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    run = commands.add_parser("start")
    run.add_argument("run_id", type=int)
    run.add_argument("--sha", required=True)
    run.add_argument("--merge-sha")
    run.add_argument("--profile", default=POLICY["defaultProfile"], choices=POLICY["profiles"])
    run.add_argument("--mode", default="prebuilt", choices=MODES)
    commands.add_parser("build").add_argument("--mode", default="prebuilt", choices=MODES)
    for name in ("status", "stats", "stop", "cleanup", "doctor", "policy"):
        commands.add_parser(name)
    commands.add_parser("watch").add_argument("run_id", type=int)
    commands.add_parser("benchmark").add_argument("evidence", nargs="+", type=Path)
    args = cli.parse_args()
    if args.command == "start":
        require(args.run_id > 0 and re.fullmatch(r"[0-9a-f]{40}", args.sha)
                and (args.merge_sha is None or re.fullmatch(r"[0-9a-f]{40}", args.merge_sha)),
                "Start requires a run ID and full approved commit SHA(s)")
        for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            signal.signal(sig, on_signal)
        start(args)
    elif args.command == "build":
        with session_lock():
            build(args.mode)
    elif args.command == "stop":
        stop()
    elif args.command == "cleanup":
        with session_lock():
            cleanup()
    elif args.command == "policy":
        local_workflow()
    elif args.command == "doctor":
        local_workflow()
        preflight(POLICY["profiles"][POLICY["defaultProfile"]])
        check_trust()
        image, size = image_for("prebuilt")
        print(f"Private repository, ARM64 Docker, workflow and image verified ({image}, {size} bytes).")
    elif args.command == "watch":
        subprocess.run(["gh", "run", "watch", str(args.run_id), "--repo", REPO, "--exit-status"], check=True)
    elif args.command == "stats":
        ids = containers()
        if ids:
            print(docker("stats", "--no-stream", *ids).strip())
        active = STATE / "active"
        if active.exists():
            key = active.read_text()
            require(re.fullmatch(r"[0-9]+-[a-f0-9]{12}", key), "Invalid active session identifier")
            evidence = STATE / f"{key}.jsonl"
            if evidence.exists():
                for line in reversed(evidence.read_text().splitlines()):
                    sample = json.loads(line)
                    if sample["event"] == "sample":
                        memory = sample["aggregateMemoryBytes"] / MIB
                        cpu = sum(runner["cpu.stat"]["usage_usec"] for runner in sample["runners"]) / 1e6
                        print(f"Latest aggregate sample: {memory:.1f} MiB and {cpu:.1f} CPU-seconds across live runners.")
                        break
        print(f"Active containers: {len(ids)}. Host memory free: {host_pressure()}%.")
    elif args.command == "status":
        print(json.dumps({"containers": containers(), "registrations": [
            {k: runner[k] for k in ("id", "name", "status", "busy")} for runner in registrations()
        ]}))
        print(command(["gh", "run", "list", "--repo", REPO, "--workflow", "verify.yml", "--limit", "5"]).strip())
    elif args.command == "benchmark":
        from report import summarize
        for path in args.evidence:
            print(json.dumps(summarize(path)))


if __name__ == "__main__":
    try:
        main()
    except (KeyError, OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"CI: {error}")
