"""Replay the reviewed typography corpus on one executor and publish aggregate evidence."""

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
BASELINE = "4b8592d8853072b3242ac12e6ae87513d05f3f2d"
BASELINE_MODEL = "tesseract-ppocr-glyph-shape-v22"
MANIFESTS = (
    "corpus-independent.json",
    "corpus-sain-pilot.json",
    "corpus-sain-expansion-1.json",
    "corpus-sain-expansion-2.json",
    "corpus-sain-expansion-3.json",
    "corpus-allison-crowe.json",
    "corpus-sain-source-audit.json",
    "corpus-sain-development-100.json",
)


def load_json(path):
    return json.loads(path.read_bytes())


def run(*args, env=None):
    subprocess.run(args, cwd=ROOT, check=True, env=env)


def download_catalog(workspace):
    url = os.environ.get("CHROMO_BENCHMARK_CATALOG_URL", "")
    expected = os.environ.get("CHROMO_BENCHMARK_CATALOG_SHA256", "")
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password:
        raise ValueError("Supply the approved private HTTPS catalog URL through the benchmark context")
    if not re.fullmatch(r"[a-f0-9]{64}", expected):
        raise ValueError("Supply the pinned catalog archive SHA-256")
    archive = workspace / "catalog.tar"
    # Read the signed URL from stdin so it does not appear in a failed subprocess command.
    subprocess.run(
        ["curl", "--config", "-", "--fail", "--silent", "--show-error", "--location", "--proto", "=https",
         "--proto-redir", "=https", "--retry", "2", "--max-time", "600", "--output", str(archive)],
        input=f"url = {json.dumps(url)}\n", text=True, check=True, cwd=ROOT,
    )
    with archive.open("rb") as handle:
        actual = hashlib.file_digest(handle, "sha256").hexdigest()
    if actual != expected:
        raise ValueError("Catalog archive differs from its pin")
    with tarfile.open(archive) as source:
        source.extractall(workspace, filter="data")
    catalog = workspace / "catalog"
    if len(load_json(catalog / "registry.json")["fonts"]) != 4201:
        raise ValueError("The matched benchmark requires the reviewed 4,201-face catalog")
    return catalog, actual


def evaluate(code, catalog, artwork, output, env, *, stage=False):
    manifests = [ROOT / "typography" / name for name in MANIFESTS]
    args = [word for manifest in manifests[1:] for word in ("--include", str(manifest))]
    run(sys.executable, str(code / "evaluate_corpus.py"), str(manifests[0]), str(artwork),
        str(catalog), str(output), "--workers", "2", *args, *(["--stage"] if stage else []), env=env)


def association(metrics):
    return metrics["titleAssociation"]["hits"]


def compare(baseline, candidate, qualified):
    if baseline["model"] != BASELINE_MODEL:
        raise ValueError("The baseline did not report the approved V22 model")
    for key in ("manifestSha256", "componentSha256"):
        if baseline[key] != qualified[key] or candidate[key] != qualified[key]:
            raise ValueError(f"Corpus differs from the 100-cover input lock ({key})")
    if candidate["catalogVersion"] != baseline["catalogVersion"] or candidate["roles"] != baseline["roles"]:
        raise ValueError("Candidate and baseline must use the same catalog and roles")
    if len(baseline["cases"]) != 100 or len(candidate["cases"]) != 100:
        raise ValueError("Expected 100 matched benchmark cases")
    initial = {case["id"]: case["regions"] for case in baseline["cases"]}
    changed = sorted(case["id"] for case in candidate["cases"] if case["regions"] != initial[case["id"]])
    absent = [case for case in candidate["cases"] if case["titleExpectation"] == "absent"]
    if len(absent) != 2:
        raise ValueError("Expected both known title-absent cases")
    failures = [f'Title association regressed in {split}' for split, metrics in candidate["splits"].items()
                if association(metrics) < association(baseline["splits"][split])]
    for case in absent:
        if any(region["role"] == "album-title" for region in case["regions"]):
            failures.append(f'Unexpected title association in {case["id"]}')
    return {"passed": not failures, "failures": failures, "caseCount": 100, "changedCaseIds": changed,
            **{label: {key: report[key] for key in ("model", "manifestSha256", "catalogVersion", "splits")}
               for label, report in (("baseline", baseline), ("candidate", candidate))}}


def main():
    qualified = load_json(ROOT / "docs/typography/benchmark/recognition-v13-100-input.json")
    with tempfile.TemporaryDirectory(prefix="chromo-typography-benchmark-") as temporary:
        workspace = Path(temporary)
        catalog, archive_sha = download_catalog(workspace)
        source = workspace / "baseline.tar"
        run("git", "archive", "--format=tar", f"--output={source}", BASELINE, "typography")
        with tarfile.open(source) as archive:
            archive.extractall(workspace / "baseline", filter="data")
        pinned_ocr = workspace / "tessdata"
        baseline_code = workspace / "baseline" / "typography"
        baseline_env = {"PATH": os.environ["PATH"], "TYPOGRAPHY_TESSDATA_DIR": str(pinned_ocr)}
        run(sys.executable, str(baseline_code / "ocr_models.py"), str(pinned_ocr), env=baseline_env)
        reports = [workspace / name for name in ("baseline.json", "candidate.json")]
        artwork = workspace / "artwork"
        evaluate(baseline_code, catalog, artwork, reports[0], baseline_env, stage=True)
        candidate_ocr = workspace / "candidate-tessdata"
        candidate_env = {**baseline_env, "TYPOGRAPHY_TESSDATA_DIR": str(candidate_ocr)}
        run(sys.executable, "typography/ocr_models.py", str(candidate_ocr), env=candidate_env)
        evaluate(ROOT / "typography", catalog, artwork, reports[1], candidate_env)
        result = compare(*(load_json(report) for report in reports), qualified)
        result["baselineCommit"] = BASELINE
        result["candidateCommit"] = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
        result["catalogArchiveSha256"] = archive_sha
        output = ROOT / "output" / "typography-benchmark.json"
        output.parent.mkdir(exist_ok=True)
        output.write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps({"passed": result["passed"], "failures": result["failures"]}))
        return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
