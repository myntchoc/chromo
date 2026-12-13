"""Summarize sampled resource use and authoritative job times."""
from datetime import datetime
import json

GIB = 1024 ** 3


def timestamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def summarize(path):
    events = [json.loads(line) for line in path.read_text().splitlines()]
    start = next((event for event in events if event["event"] == "session-start"), None)
    if start is None:
        raise ValueError(f"No authorized session in {path}")
    jobs = [event for event in events if event["event"] == "job-complete"]
    samples = [event for event in events if event["event"] == "sample"]
    stops = [event for event in events if event["event"] == "runner-stop"]
    controller = [event for event in events if event["event"] == "controller"]
    latest = {}
    memory_seconds = peak = peak_scratch = 0
    for sample in samples:
        sample_time = sample["time"]
        peak = max(peak, sample["aggregateMemoryBytes"])
        peak_scratch = max(peak_scratch, sum(runner["scratchKiB"] for runner in sample["runners"]))
        for runner in sample["runners"]:
            runner_id = runner["runner"]
            prior = latest.get(runner_id)
            if prior:
                previous_time, previous = prior
                memory_seconds += (sample_time - previous_time) * (runner["memory.current"] + previous["memory.current"]) / 2
            latest[runner_id] = (sample_time, runner)
    durations = {}
    queue = {}
    setup = {}
    browser = {}
    for job in jobs:
        if job.get("runner_id") and job.get("started_at") and job.get("completed_at"):
            name = job["name"]
            durations[name] = timestamp(job["completed_at"]) - timestamp(job["started_at"])
            queue[name] = max(0, timestamp(job["started_at"]) - timestamp(job["created_at"]))
            for step in job["steps"]:
                if not step["started_at"] or not step["completed_at"]:
                    continue
                seconds = timestamp(step["completed_at"]) - timestamp(step["started_at"])
                if step["name"] == "Verify browser behavior":
                    browser[name] = seconds
                if step["name"] in {"Run npm ci --no-audit --no-fund", "Install locked npm dependencies", "Install the shard browser",
                                    "Test typography catalog, recognition, and scoring"}:
                    setup[name] = setup.get(name, 0) + seconds
    oom_counts = {runner_id: runner["memory.events"].get("oom_kill", 0)
                  for runner_id, (_, runner) in latest.items()}
    for event in stops:
        oom_counts[event["runner"]] = max(oom_counts.get(event["runner"], 0), int(event["oom"]))

    def io_bytes(field):
        return sum(device.get(field, 0) for _, runner in latest.values() for device in runner["io.stat"])

    mains = [value for key, value in durations.items() if key != "verify" and key != "repo-security"]
    end = max((timestamp(job["completed_at"]) for job in jobs if job["completed_at"]), default=None)
    return {
        **{key: start[key] for key in ("run", "attempt", "sha", "merge", "profile", "mode", "imageBytes")},
        "success": any(event["event"] == "verification-success" for event in events),
        "workflowSeconds": round(end - min(timestamp(job["created_at"]) for job in jobs)) if end else None,
        "activeSessionSeconds": round(events[-1]["time"] - start["time"], 1),
        "criticalPathJobSeconds": max(max(mains, default=0) + durations.get("verify", 0),
                                      durations.get("repo-security", 0)),
        "controllerCpuSeconds": controller[-1]["cpuSeconds"] if controller else None,
        "controllerPeakEstimateBytes": max((x["memoryEstimateBytes"] for x in controller), default=None),
        "cpuSecondsSampled": round(sum(runner["cpu.stat"]["usage_usec"] for _, runner in latest.values()) / 1e6, 2),
        "throttledSecondsSampled": round(sum(runner["cpu.stat"].get("throttled_usec", 0)
                                              for _, runner in latest.values()) / 1e6, 2),
        "memoryGiBSecondsSampled": round(memory_seconds / GIB, 2),
        "peakAggregateGiBSampled": round(peak / GIB, 3),
        "hostMemoryFreeMinPct": min((sample["hostMemoryFreePercent"] for sample in samples), default=None),
        "blockReadBytesSampled": io_bytes("rbytes"),
        "blockWriteBytesSampled": io_bytes("wbytes"),
        "peakScratchMiBSampled": round(peak_scratch / 1024, 1),
        "maxActiveRunners": max((sample["activeRunners"] for sample in samples), default=0),
        "ooms": sum(oom_counts.values()),
        "jobSeconds": durations,
        "queueSeconds": queue,
        "dependencyAndTypographyStepSeconds": setup,
        "browserTestSeconds": browser,
    }
