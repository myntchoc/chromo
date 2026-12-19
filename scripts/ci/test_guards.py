import base64
import json
import subprocess
import unittest
from unittest.mock import patch

import control
from guards import (
    MIB, OWNER_LABEL, scratch_mounts, validate_container, validate_jit,
    validate_jobs, validate_policy, validate_pull, validate_repository, validate_workflow,
)


class Guards(unittest.TestCase):
    @patch("control.time.monotonic", return_value=1)
    def test_controller_budget(self, _clock):
        # 5c8d1617. The controller has 125 CPU milliseconds per wall second.
        for provisioning, limit in [(True, 30), (False, 8)]:
            options = {"provisioning": True} if provisioning else {}
            for debt in (0, 1, 8, 9, 17, 30, 31):
                budget = control.HostBudget()
                memory = (180 if provisioning else 256) * MIB
                with self.subTest(provisioning=provisioning, debt=debt), patch("control.time.sleep") as wait:
                    if debt > limit:
                        with self.assertRaisesRegex(ValueError, "CPU reserve"):
                            budget.enforce(debt / 8, memory, **options)
                        wait.assert_not_called()
                        continue
                    budget.enforce(debt / 8, memory, **options)
                    if debt:
                        wait.assert_called_once_with(debt)
                    else:
                        wait.assert_not_called()
                    for extra in [limit + 1, limit + 2]:
                        with self.assertRaisesRegex(ValueError, "CPU reserve"):
                            budget.enforce((debt + extra) / 8, memory, **options)
                    with self.assertRaisesRegex(ValueError, "memory reserve"):
                        budget.enforce(debt / 8, 256 * MIB + 1, **options)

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
        policy = control.POLICY
        profiles = policy["profiles"]
        slot = profiles["single"][0]
        for mutation in ({"cpuMillis": 1900}, {"memoryMiB": 4000}, {"workers": True}):
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                validate_policy(dict(policy, profiles=dict(profiles, single=[slot | mutation, *profiles["single"][1:]])))
        aggregate = policy["aggregate"]
        with self.assertRaises(ValueError):
            validate_policy(dict(policy, aggregate=dict(aggregate, cpuMillis=aggregate["cpuMillis"] + 1)))
        with self.assertRaises(ValueError):
            validate_policy(dict(policy, profiles=dict(profiles, single=profiles["single"] * 3)))

    def test_retired_runner_rejects_the_post_cutover_workflow(self):
        # 51776b0e moved the production deployment to CircleCI.
        with self.assertRaisesRegex(ValueError, "Deployment jobs changed"):
            validate_workflow((control.ROOT / control.POLICY["workflow"]).read_bytes())

    def test_no_hosted_fallback_or_deployment_change(self):
        approved = "1a2395eeedd1846625f5941eee4635683b4bebe9"
        source = subprocess.check_output(["git", "show", f"{approved}:{control.POLICY['workflow']}"], cwd=control.ROOT)
        validate_workflow(source)
        for mutation in [
            source.replace(b"chromo-ci-", b"ubuntu-latest-", 1),
            source.replace(b"preview.pages.dev", b"invalid.example") + b"# changed deployment\n",
            source.replace(b"contents: read", b"contents: write"),
            source.replace(b"contents: read", b"contents: read\n  actions: write"),
            source.replace(b'      - run: npm run lint', b'      - run: echo ${{ secrets.SOMETHING }}'),
        ]:
            self.assertNotEqual(mutation, source)
            self.assertRaises(ValueError, validate_workflow, mutation)

    def test_only_approved_job(self):
        job = {"name": "checks", "labels": ["chromo-ci-1-2-checks"]}
        validate_jobs([job], 1, 2)
        for jobs, attempt in [([job], 3), ([job, job], 2), ([dict(job, name="Other workflow")], 2)]:
            with self.subTest(jobs=jobs, attempt=attempt), self.assertRaises(ValueError):
                validate_jobs(jobs, 1, attempt)

    def test_jit_only(self):
        def encode(value):
            return base64.b64encode(json.dumps(value).encode()).decode()
        def response(**settings):
            return {
                "runner": {"id": 2, "name": "one", "labels": [{"name": "label"}]},
                "encoded_jit_config": encode({
                    ".runner": encode({
                        "Ephemeral": "True", "DisableUpdate": "True",
                        "AgentId": "2", "AgentName": "one", "WorkFolder": "_work",
                        **settings,
                    }),
                    ".credentials": encode({}),
                    ".credentials_rsaparams": encode({}),
                }),
            }
        # af24d0d5. Vary one issued setting at a time.
        valid = response()
        self.assertEqual(validate_jit(valid, "one", "label"), valid["encoded_jit_config"])
        for key, value in dict(Ephemeral="False", DisableUpdate="False", AgentId="3",
                               AgentName="other", WorkFolder="other").items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                validate_jit(response(**{key: value}), "one", "label")
        self.assertRaises(ValueError, validate_jit, valid, "one", "other")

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
        # ff7fd44e. An absent or larger rendering pool cannot satisfy the thread limit.
        for env in ([], ["LP_NUM_THREADS=2"], ["LP_NUM_THREADS=8"]):
            with self.subTest(env=env), self.assertRaisesRegex(ValueError, "rendering threads"):
                validate_container(dict(info, Config=dict(info["Config"], Env=env)), slot, image)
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
            self.assertRaises(ValueError, validate_repository, *args, policy)

    def test_fork_and_changed_merge_rejected(self):
        policy = control.POLICY
        origin = {"id": policy["repositoryId"]}
        pull = {"state": "open", "user": {"login": "myntchoc"},
                "head": {"sha": "head", "repo": origin},
                "base": {"ref": "main", "repo": origin}, "merge_commit_sha": "merge"}
        validate_pull(pull, "head", "merge", policy)
        self.assertRaises(ValueError, validate_pull, pull, "head", "changed", policy)
        with self.assertRaises(ValueError):
            validate_pull(dict(pull, head=dict(pull["head"], repo={"id": 2})), "head", "merge", policy)


if __name__ == "__main__":
    unittest.main()
