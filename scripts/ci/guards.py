"""Validation shared by the runner controller and its tests."""
import base64
import hashlib
import json
import re

MIB = 1024 * 1024
OWNER_LABEL = "io.chromo.ci.runner"
PREFIX = "chromo-ci-"
JOBS = {
    "checks": "checks",
    "repo-security": "repo-security",
    "verify": "verify",
    **{f"Browser tests (shard {shard}/4)": f"browser-{shard}" for shard in range(1, 5)},
}
DEPLOY_JOBS = {"Deploy dev preview", "Deploy chromo.live"}
LIGHT = {"repo-security", "verify"}
DEPLOY_DIGEST = "678d7e84c7714b6019deaf2509d4d2b7c2782cfa803dab6a0f839df6a592fbc3"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate_policy(policy):
    require(
        (policy["repository"], policy["repositoryId"], policy["workflowId"], policy["workflow"])
        == ("myntchoc/chromo", 1488005104, 445304425, ".github/workflows/verify.yml"),
        "Policy must target the Chromo verification workflow",
    )
    require(policy["aggregate"] == {"cpuMillis": 2000, "memoryMiB": 4096}, "Aggregate budget changed")
    require(
        policy["controllerReserve"] == {"cpuMillis": 125, "memoryMiB": 256},
        "Controller reserve changed",
    )
    require(policy["maxRunners"] == 2, "Concurrent runner ceiling changed")
    require(policy["defaultProfile"] in policy["profiles"], "Default profile unavailable")
    require(policy["profiles"], "No profiles approved")
    for name, slots in policy["profiles"].items():
        require(re.fullmatch(r"[a-z]+", name) and 1 <= len(slots) <= 2, "Invalid profile")
        require(any(not slot.get("lightOnly") for slot in slots), "Profile cannot run verification")
        for slot in slots:
            require(set(slot) <= {"cpuMillis", "memoryMiB", "workers", "lightOnly"}, "Unrecognized slot setting")
            for key, minimum in (("cpuMillis", 250), ("memoryMiB", 512), ("workers", 1)):
                require(type(slot[key]) is int and slot[key] >= minimum, "Invalid runner allocation")
            require(slot["workers"] <= 2 and type(slot.get("lightOnly", False)) is bool, "Invalid slot workers")
        for key, ceiling in policy["aggregate"].items():
            require(sum(slot[key] for slot in slots) + policy["controllerReserve"][key] <= ceiling,
                    f"Profile exceeds aggregate {key} budget")


def validate_workflow(source):
    verify, marker, deploy = source.partition(b"  deploy-preview:")
    require(marker and hashlib.sha256(marker + deploy).hexdigest() == DEPLOY_DIGEST, "Deployment jobs changed")
    text = verify.decode()
    routes = re.findall(r"^    runs-on: (.*)$", text, re.MULTILINE)
    expected = f"{PREFIX}${{{{ github.run_id }}}}-${{{{ github.run_attempt }}}}-"
    require(routes == [expected + x for x in ("checks", "browser-${{ matrix.shard }}", "verify", "repo-security")],
            "Verification runner routing changed")
    require(re.findall(r"^    +uses: (.*)$|^    +- uses: (.*)$", text, re.MULTILINE) and all(
        re.fullmatch(r"[^\s@]+@[0-9a-f]{40}(?: # .*|)", left or right)
        for left, right in re.findall(r"^    +uses: (.*)$|^    +- uses: (.*)$", text, re.MULTILINE)
    ), "Verification actions must be pinned")
    require(re.findall(r"^ *permissions:.*(?:\n  [^ \n].*)*", text, re.M) == ["permissions:\n  contents: read"],
            "Verification GitHub token permissions changed")
    require(not re.search(r"\bsecrets\s*[.\[]|^ +(?:environment|services|container):", text, re.M),
            "Verification cannot declare secrets, environments, or containers")


def validate_repository(repo, forks, writers, secrets, policy):
    require(repo["id"] == policy["repositoryId"] and repo["full_name"] == policy["repository"]
            and repo["visibility"] == "private" and repo["private"], "Repository is outside the private trust boundary")
    require(forks["run_workflows_from_fork_pull_requests"] is False, "Fork workflows are enabled")
    require(set(writers) <= set(policy["trustedWriters"]) and "myntchoc" in writers, "Unapproved repository writer")
    require(secrets["total_count"] == 0, "Repository-wide Actions secrets are present")


def validate_run(run, run_id, sha, policy):
    trusted = policy["trustedWriters"]
    require(run["id"] == run_id and run["workflow_id"] == policy["workflowId"] and run["path"] == policy["workflow"],
            "Run is outside the approved workflow")
    require(run["repository"]["id"] == policy["repositoryId"]
            and (run.get("head_repository") or {}).get("id") == policy["repositoryId"],
            "Run head is outside the trusted repository")
    require(run["head_sha"] == sha and all((run.get(key) or {}).get("login") in trusted
                                           for key in ("actor", "triggering_actor")), "Run revision or actor is unapproved")
    if run["event"] == "push":
        require(run["head_branch"] in ("main", "dev"), "Push branch is unapproved")
        return None
    require(run["event"] == "pull_request" and len(run["pull_requests"]) == 1, "Run event is unapproved")
    return run["pull_requests"][0]["number"]


def validate_pull(pull, sha, merge_sha, policy):
    require(pull["state"] == "open" and pull["user"]["login"] in policy["trustedWriters"]
            and pull["head"]["sha"] == sha and pull["merge_commit_sha"] == merge_sha
            and pull["base"]["ref"] in ("main", "album-presentations")
            and all(pull[key]["repo"]["id"] == policy["repositoryId"] for key in ("head", "base")),
            "Pull request, merge revision or base changed")


def validate_jobs(jobs, run_id, attempt):
    names = [job["name"] for job in jobs]
    require(len(names) == len(set(names)), "Unexpected duplicate jobs")
    for job in jobs:
        name = job["name"]
        if name in DEPLOY_JOBS:
            require(job["labels"] == ["ubuntu-latest"], "Deployment routing changed")
        else:
            require(name in JOBS and job["labels"] == [f"{PREFIX}{run_id}-{attempt}-{JOBS.get(name)}"],
                    "Unexpected verification job or runner labels")


def validate_jit(response, name, label):
    runner = response["runner"]
    require(runner["name"] == name and [x["name"] for x in runner["labels"]] == [label],
            "Runner registration has unexpected labels")
    encoded = response["encoded_jit_config"]
    try:
        config = json.loads(base64.b64decode(encoded, validate=True))
        require(set(config) == {".runner", ".credentials", ".credentials_rsaparams"},
                "Unexpected JIT files")
        settings = json.loads(base64.b64decode(config[".runner"], validate=True))
    except (TypeError, KeyError, ValueError):
        raise ValueError("GitHub returned malformed JIT settings") from None
    require(settings.get("Ephemeral") == "True" and settings.get("DisableUpdate") == "True",
            "GitHub did not issue ephemeral, non-updating runner settings")
    require(settings.get("AgentId") == str(runner["id"]) and settings.get("AgentName") == name
            and settings.get("WorkFolder") == "_work", "JIT settings do not identify this runner")
    return encoded


def validate_container(info, slot, image):
    host = info["HostConfig"]
    config = info["Config"]
    memory = slot["memoryMiB"] * MIB
    require(info["Image"] == image and config["User"] == "10001:10001"
            and config["Labels"].get(OWNER_LABEL) == "1", "Unexpected runner image or user")
    require(host["CpusetCpus"] == "0-1" and "LP_NUM_THREADS=1" in config["Env"],
            "Runner CPU affinity or rendering threads changed")
    require(host["NanoCpus"] == slot["cpuMillis"] * 1_000_000 and host["Memory"] == memory
            and host["MemorySwap"] == memory and host["PidsLimit"] == 384
            and host["ShmSize"] == 128 * MIB, "Docker did not apply the resource limits")
    require(host["ReadonlyRootfs"] and not host["Privileged"] and host["CapDrop"] == ["ALL"]
            and host["SecurityOpt"] == ["no-new-privileges"] and host["CgroupnsMode"] == "private"
            and all(host.get(key) in (None, "", "private") for key in ("PidMode", "IpcMode"))
            and host["NetworkMode"] == "bridge"
            and not any(host.get(key) for key in ("Binds", "Mounts", "Devices", "DeviceRequests", "CapAdd"))
            and not info["Mounts"], "Docker runner isolation differs from policy")
    require(host["RestartPolicy"]["Name"] == "no" and host["LogConfig"]["Type"] == "none",
            "Runner restart or log policy differs")
    require(host["Tmpfs"] == scratch_mounts(slot), "Runner writeable storage differs from policy")


def scratch_mounts(slot):
    scratch = min(2200, slot["memoryMiB"] - 160)
    return {
        "/session": f"rw,exec,nosuid,nodev,uid=10001,gid=10001,mode=0700,size={scratch}m",
        "/tmp": "rw,exec,nosuid,nodev,mode=1777,size=128m",
    }
