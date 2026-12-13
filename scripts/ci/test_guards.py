import base64
from copy import deepcopy
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import control
from guards import (
    MIB, OWNER_LABEL, scratch_mounts, validate_container, validate_jit,
    validate_jobs, validate_policy, validate_pull, validate_repository, validate_workflow,
)


class Guards(unittest.TestCase):
    def test_controller_budget(self):
        with patch("control.time.monotonic", return_value=1), patch("control.time.sleep") as wait:
            budget = control.HostBudget()
            budget.enforce(0.125, 256 * MIB)
            wait.assert_called_once_with(1)
            with self.assertRaisesRegex(ValueError, "CPU reserve"):
                budget.enforce(1.25, 256 * MIB)
            with self.assertRaisesRegex(ValueError, "memory reserve"):
                budget.enforce(0.125, 256 * MIB + 1)

    def test_cold_start_pays_cpu_debt_before_admission(self):
        with patch("control.time.monotonic", return_value=1), patch("control.time.sleep") as wait:
            budget = control.HostBudget()
            budget.enforce(2.125, 180 * MIB, provisioning=True)
            wait.assert_called_once_with(17)
            with self.assertRaisesRegex(ValueError, "CPU reserve"):
                budget.enforce(6.125, 180 * MIB, provisioning=True)

    def test_mixed_allocation(self):
        browser = "Browser tests (shard 3/4)"
        scan = control.allocate_slot("mixed", 1, {}, "repo-security", False)
        checking = control.allocate_slot("mixed", 0, {1: {"slot": scan}}, "checks", False)
        self.assertEqual(scan["cpuMillis"] + checking["cpuMillis"], 1875)
        self.assertEqual(control.allocate_slot("mixed", 0, {}, browser, False)["cpuMillis"], 1625)
        solo = control.allocate_slot("mixed", 0, {}, browser, True)
        self.assertEqual((solo["cpuMillis"], solo["memoryMiB"]), (1875, 3072))
        with self.assertRaisesRegex(ValueError, "aggregate cpuMillis"):
            control.allocate_slot("mixed", 1, {0: {"slot": solo}}, "verify", True)

    def test_policy(self):
        validate_policy(control.POLICY)
        for mutation in ("overspend", "memory", "ceiling", "concurrency", "invalid"):
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                policy = deepcopy(control.POLICY)
                slot = policy["profiles"]["single"][0]
                if mutation == "overspend":
                    slot["cpuMillis"] = 1900
                elif mutation == "memory":
                    slot["memoryMiB"] = 4000
                elif mutation == "ceiling":
                    policy["aggregate"]["cpuMillis"] += 1
                elif mutation == "concurrency":
                    policy["profiles"]["single"] *= 3
                else:
                    slot["workers"] = True
                validate_policy(policy)

    def test_no_hosted_fallback_or_deployment_change(self):
        source = (control.ROOT / control.POLICY["workflow"]).read_bytes()
        validate_workflow(source)
        for mutation in [
            source.replace(b"chromo-ci-", b"ubuntu-latest-", 1),
            source.replace(b"preview.pages.dev", b"invalid.example") + b"# changed deployment\n",
            source.replace(b"contents: read", b"contents: write"),
            source.replace(b"contents: read", b"contents: read\n  actions: write"),
            source.replace(b'      - run: npm run lint', b'      - run: echo ${{ secrets.SOMETHING }}'),
        ]:
            with self.assertRaises(ValueError):
                validate_workflow(mutation)

    def test_only_approved_job(self):
        job = {"name": "checks", "labels": ["chromo-ci-1-2-checks"]}
        validate_jobs([job], 1, 2)
        with self.assertRaises(ValueError):
            validate_jobs([job], 1, 3)
        with self.assertRaises(ValueError):
            validate_jobs([job, job], 1, 2)
        with self.assertRaises(ValueError):
            validate_jobs([dict(job, name="Other workflow")], 1, 2)

    def test_jit_only(self):
        def encode(value):
            return base64.b64encode(json.dumps(value).encode()).decode()
        def response(ephemeral):
            return {
                "runner": {"id": 2, "name": "one", "labels": [{"name": "label"}]},
                "encoded_jit_config": encode({
                    ".runner": encode({
                        "Ephemeral": str(ephemeral), "DisableUpdate": "True",
                        "AgentId": "2", "AgentName": "one", "WorkFolder": "_work",
                    }),
                    ".credentials": encode({}),
                    ".credentials_rsaparams": encode({}),
                }),
            }
        validate_jit(response(True), "one", "label")
        with self.assertRaises(ValueError):
            validate_jit(response(False), "one", "label")
        with self.assertRaises(ValueError):
            validate_jit(response(True), "one", "other")

    def test_docker_isolation(self):
        slot = control.POLICY["profiles"]["single"][0]
        memory = slot["memoryMiB"] * MIB
        host = {
            "NanoCpus": 1_000_000_000, "Memory": memory, "MemorySwap": memory,
            "PidsLimit": 384, "ShmSize": 128 * MIB, "ReadonlyRootfs": True,
            "Privileged": False, "CapDrop": ["ALL"], "SecurityOpt": ["no-new-privileges"],
            "CgroupnsMode": "private", "NetworkMode": "bridge", "RestartPolicy": {"Name": "no"},
            "LogConfig": {"Type": "none"}, "Tmpfs": scratch_mounts(slot),
        }
        image = "sha256:example"
        info = {"HostConfig": host, "Image": image, "Mounts": [],
                "Config": {"Env": ["LP_NUM_THREADS=1"], "User": "10001:10001", "Labels": {OWNER_LABEL: "1"}}}
        validate_container(info, slot, image)
        for key, value in {
            "Privileged": True, "Binds": ["/var/run/docker.sock:/var/run/docker.sock"],
            "RestartPolicy": {"Name": "always"}, "MemorySwap": -1,
            "ReadonlyRootfs": False, "Tmpfs": {}, "LogConfig": {"Type": "json-file"},
            "NanoCpus": 3_000_000_000, "PidsLimit": -1,
        }.items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                validate_container(dict(info, HostConfig=dict(host, **{key: value})), slot, image)

    def test_private_repo_and_trusted_writers(self):
        policy = control.POLICY
        repo = {"id": policy["repositoryId"], "full_name": policy["repository"],
                "visibility": "private", "private": True}
        forks = {"run_workflows_from_fork_pull_requests": False}
        writers = ["myntchoc", "R1T000"]
        secrets = {"total_count": 0}
        validate_repository(repo, forks, writers, secrets, policy)
        for args in [
            (dict(repo, visibility="public"), forks, writers, secrets),
            (repo, {"run_workflows_from_fork_pull_requests": True}, writers, secrets),
            (repo, forks, writers + ["unexpected-writer"], secrets),
            (repo, forks, writers, {"total_count": 1}),
        ]:
            with self.assertRaises(ValueError):
                validate_repository(*args, policy)

    def test_fork_and_changed_merge_rejected(self):
        policy = control.POLICY
        origin = {"id": policy["repositoryId"]}
        pull = {"state": "open", "user": {"login": "myntchoc"},
                "head": {"sha": "head", "repo": origin},
                "base": {"ref": "main", "repo": origin}, "merge_commit_sha": "merge"}
        validate_pull(pull, "head", "merge", policy)
        validate_pull(dict(pull, base={"ref": "dev", "repo": origin}), "head", "merge", policy)
        with self.assertRaises(ValueError):
            validate_pull(pull, "head", "changed", policy)
        with self.assertRaises(ValueError):
            validate_pull(dict(pull, head=dict(pull["head"], repo={"id": 2})), "head", "merge", policy)


if __name__ == "__main__":
    unittest.main()
