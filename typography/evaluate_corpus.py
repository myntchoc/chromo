"""Evaluate title detection and independently documented typeface labels on local cover art."""

import argparse
import io
import json
import math
import os
import re
import time
from concurrent.futures import ProcessPoolExecutor
from contextlib import nullcontext
from functools import partial
from multiprocessing import get_context
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from urllib.request import Request, build_opener

from PIL import Image, ImageOps

from bootstrap import NoRedirect
from catalog import ASSET_ID, canonical, digest, read_local, write_atomic
from ocr_models import language_names
from recognize import MAX_ARTWORK_BYTES, analyze, index_catalog

SPLITS = ("development", "calibration", "held-out")
RECOGNITION_ROLES = ("album-title", "artist-name")
LICENSES = {"CC0-1.0", "CC-BY-4.0", "CC-BY-SA-3.0", "CC-BY-SA-4.0"}
MAX_PREPARATION_PIXELS = 20_000_000
CONFIDENT_TITLE_OCR = .80


def validate_cases(cases):
    groups, images, ids, files = {}, set(), set(), set()
    if not cases:
        raise ValueError("The corpus must include at least one audited cover")
    for case in cases:
        identifier, group, split = (case[field] for field in ("id", "group", "split"))
        if identifier in ids or not ASSET_ID.fullmatch(identifier) or not ASSET_ID.fullmatch(group) or split not in SPLITS:
            raise ValueError(f"Invalid or duplicate corpus case: {identifier}")
        ids.add(identifier)
        if groups.setdefault(group, split) != split:
            raise ValueError(f"A release or artist group crosses dataset splits: {group}")
        artwork = case["artwork"]
        proof = urlsplit(artwork["evidence"])
        original = artwork.get("original", artwork)
        media = urlsplit(original["url"])
        parameters = parse_qs(proof.query)
        source_name = unquote(media.path.rsplit("/", 1)[-1])
        if (artwork["source"] != "licensed" or artwork["analyze"] is not True or artwork["license"] not in LICENSES
                or artwork["permission"] not in ("VRT", "creator") or not artwork["creator"].strip()
                or (proof.scheme, proof.netloc, proof.path) != ("https", "commons.wikimedia.org", "/w/index.php")
                or parameters.get("title") != ["File:" + source_name]
                or not re.fullmatch(r"[1-9][0-9]*", parameters.get("oldid", [""])[0])
                or (media.scheme, media.netloc) != ("https", "upload.wikimedia.org")
                or not re.fullmatch(r"/wikipedia/commons/[a-f0-9]/[a-f0-9]{2}/[^/]+", media.path)
                or media.query or media.fragment):
            raise ValueError(f"Missing reviewed rights evidence: {identifier}")
        file = artwork["file"]
        if not re.fullmatch(r"[a-z0-9][a-z0-9.-]*\.(?:png|jpg|webp|avif)", file) or file in files:
            raise ValueError(f"Invalid or duplicate local artwork filename: {identifier}")
        files.add(file)
        if "original" in artwork and (artwork.get("preparation") != "png-lanczos-960" or not artwork.get("modification")):
            raise ValueError(f"Prepared artwork requires a reproducible transformation: {identifier}")
        for source in (original, artwork):
            if not re.fullmatch(r"[a-f0-9]{64}", source["sha256"]) or not 0 < source["bytes"] <= MAX_ARTWORK_BYTES:
                raise ValueError(f"Invalid artwork lock: {identifier}")
        checksums = {original["sha256"], artwork["sha256"]}
        if images & checksums:
            raise ValueError(f"An identical image already has a corpus entry: {identifier}")
        images.update(checksums)
        language_names(case["languages"])
        if not case["title"].strip() or not case["artist"].strip():
            raise ValueError(f"Missing release title or artist: {identifier}")
        expected = case["titleExpectation"]
        if expected not in ("printed", "absent", "unreviewed"):
            raise ValueError(f"Invalid title annotation: {identifier}")
        if expected == "printed" and not case.get("printedTitle", "").strip():
            raise ValueError(f"Printed title requires a transcription: {identifier}")
        boxes = case.get("titleBounds", [])
        if boxes and expected != "printed":
            raise ValueError(f"Only a printed title can have a region annotation: {identifier}")
        for left, top, right, bottom in boxes:
            if not (0 <= left < right <= 1 and 0 <= top < bottom <= 1):
                raise ValueError(f"Invalid normalized title box: {identifier}")
        if "typeface" in case:
            label = case["typeface"]
            if (expected != "printed" or not isinstance(label, dict) or label.get("kind") not in ("indexed", "outside-catalog")
                    or not label.get("evidence", "").strip()
                    or (label["kind"] == "indexed" and not ASSET_ID.fullmatch(label.get("fontId", "")))):
                raise ValueError(f"Typeface ground truth requires independent evidence: {identifier}")


def matches_lock(data, record):
    return len(data) == record["bytes"] and digest(data) == record["sha256"]


def prepare_png(data):
    with Image.open(io.BytesIO(data), formats=["PNG", "JPEG", "WEBP", "AVIF"]) as image:
        if image.width * image.height > MAX_PREPARATION_PIXELS or getattr(image, "n_frames", 1) != 1:
            raise ValueError("Corpus original exceeds preparation limits")
        rgb = ImageOps.exif_transpose(image).convert("RGB")
        rgb.thumbnail((960, 960), Image.Resampling.LANCZOS)
        output = io.BytesIO()
        rgb.save(output, format="PNG")
        return output.getvalue()


def stage_assets(cases, artwork_root):
    artwork_root.mkdir(parents=True, exist_ok=True)
    opener = build_opener(NoRedirect)
    for case in cases:
        artwork = case["artwork"]
        file = artwork["file"]
        if (artwork_root / file).exists():
            if matches_lock(read_local(artwork_root, file, MAX_ARTWORK_BYTES), artwork):
                continue
            raise ValueError(f"Existing corpus asset differs from its lock: {file}")
        original = artwork.get("original", artwork)
        request = Request(original["url"], headers={"User-Agent": "ChromoTypographyResearch/1.0 (pinned corpus staging)"})
        with opener.open(request, timeout=30) as response:
            data = response.read(original["bytes"] + 1)
        if not matches_lock(data, original):
            raise ValueError(f"Downloaded artwork differs from its lock: {file}")
        if "original" in artwork:
            data = prepare_png(data)
            if not matches_lock(data, artwork):
                raise ValueError(f"Prepared artwork differs from its lock: {file}")
        write_atomic(artwork_root / file, data)


def overlaps(first, second):
    left, top, right, bottom = first
    a, b, c, d = second
    intersection = max(0, min(right, c) - max(left, a)) * max(0, min(bottom, d) - max(top, b))
    union = (right - left) * (bottom - top) + (c - a) * (d - b) - intersection
    return intersection >= 0.5 * union and intersection > 0


def wilson_interval(hits, total):
    rate = hits / total
    z = 1.96
    center = (rate + z * z / (2 * total)) / (1 + z * z / total)
    margin = z * math.sqrt((rate * (1 - rate) + z * z / (4 * total)) / total) / (1 + z * z / total)
    return max(0, center - margin), min(1, center + margin)


def proportion(hits, total):
    interval = [round(bound, 4) for bound in wilson_interval(hits, total)] if total else None
    return {"hits": hits, "total": total, "wilson95": interval}


def title_regions(regions):
    return [region for region in regions if region["role"] == "album-title"]


def summarize(results):
    printed = [case for case in results if case["titleExpectation"] == "printed"]
    absent = [case for case in results if case["titleExpectation"] == "absent"]
    annotated = [(case, box) for case in printed for box in case.get("titleBounds", [])]

    def title_matches(case):
        return {region["match"] for region in title_regions(case["regions"]) if region["match"]}

    def correct_match(case):
        label = case.get("typeface", {})
        return label.get("kind") == "indexed" and title_matches(case) == {label["fontId"]}

    indexed = [case for case in printed if case.get("typeface", {}).get("kind") == "indexed"]
    outside = [case for case in printed if case.get("typeface", {}).get("kind") == "outside-catalog"]
    def candidate_lists(case):
        return [region["candidates"] for region in title_regions(case["regions"]) if region["candidates"]]

    def target_in_reranked(case, limit):
        expected = case["typeface"]["fontId"]
        return any(candidate["fontId"] == expected for ranked in candidate_lists(case) for candidate in ranked[:limit])

    def target_in_shortlist(case, limit):
        expected = case["typeface"]["fontId"]
        return any(candidate["fontId"] == expected and candidate["retrievalRank"] <= limit
                   for ranked in candidate_lists(case) for candidate in ranked)

    ranked_outside = [case for case in outside if candidate_lists(case)]
    accepted = [case for case in results if title_matches(case)]
    verifiable = [case for case in accepted if case.get("typeface") or case["titleExpectation"] == "absent"]
    return {
        "releases": len(results),
        "artistGroups": len({case["group"] for case in results}),
        "independentLabelCoverage": proportion(len(indexed) + len(outside), len(printed)),
        "acceptedTitleMatches": len(accepted),
        "titleAssociation": proportion(sum(bool(title_regions(case["regions"])) for case in printed), len(printed)),
        "confidentTitleAssociation": proportion(sum(any(region["ocrConfidence"] >= CONFIDENT_TITLE_OCR for region in title_regions(case["regions"]))
                                                     for case in printed), len(printed)),
        "literalTitleTranscription": proportion(sum(any(region["text"] == case["printedTitle"] for region in case["regions"])
                                                    for case in printed), len(printed)),
        "titleRegionOverlap": proportion(sum(any(overlaps(region["bounds"], box) for region in case["regions"])
                                             for case, box in annotated), len(annotated)),
        "associatedTitleRegionOverlap": proportion(sum(any(overlaps(region["bounds"], box) for region in title_regions(case["regions"]))
                                                       for case, box in annotated), len(annotated)),
        "noTitleFalseAssociations": proportion(sum(bool(title_regions(case["regions"])) for case in absent), len(absent)),
        "titleCandidateCoverage": proportion(sum(bool(candidate_lists(case)) for case in printed), len(printed)),
        "titleStyleEvidenceCoverage": proportion(sum(any(region.get("style") for region in title_regions(case["regions"]))
                                                   for case in printed), len(printed)),
        "indexedCandidateCoverage": proportion(sum(bool(candidate_lists(case)) for case in indexed), len(indexed)),
        "topOneRetrieval": proportion(sum(target_in_shortlist(case, 1) for case in indexed), len(indexed)),
        "topFiveRetrieval": proportion(sum(target_in_shortlist(case, 5) for case in indexed), len(indexed)),
        "topOneReranking": proportion(sum(target_in_reranked(case, 1) for case in indexed), len(indexed)),
        "topFiveReranking": proportion(sum(target_in_reranked(case, 5) for case in indexed), len(indexed)),
        "matchPrecision": proportion(sum(correct_match(case) for case in verifiable), len(verifiable)),
        "outsideCatalogRejection": proportion(sum(not title_matches(case) for case in ranked_outside), len(ranked_outside)),
        "outsideCatalogWithheld": proportion(sum(len(title_matches(case)) != 1 for case in outside), len(outside)),
        "unverifiedAcceptedMatches": len(accepted) - len(verifiable),
        "conflictingTitleMatches": sum(len(title_matches(case)) > 1 for case in results),
    }


def summarize_scope(results, roles):
    metrics = summarize(results) if "album-title" in roles else {
        "releases": len(results),
        "artistGroups": len({case["group"] for case in results}),
    }
    if "artist-name" in roles:
        artist_regions = [[region for region in case["regions"] if region["role"] == "artist-name"] for case in results]
        metrics["coversWithArtistAssociation"] = sum(bool(regions) for regions in artist_regions)
        metrics["coversWithArtistCandidate"] = sum(any(region["candidates"] for region in regions) for regions in artist_regions)
        metrics["coversWithArtistMatch"] = sum(any(region["match"] for region in regions) for regions in artist_regions)
    return metrics


def load_corpus(manifests):
    documents = [json.loads(manifest.read_bytes()) for manifest in manifests]
    if any(document["version"] != 1 for document in documents):
        raise ValueError("Unsupported corpus manifest version")
    cases = [case for document in documents for case in document["cases"]]
    validate_cases(cases)
    if len(documents) == 1:
        return documents[0]
    return {
        "version": 1, "cases": cases,
        "componentSha256": [digest(canonical(document)) for document in documents],
    }


def evaluate_case(case, artwork_root, registry_root, roles):
    start = time.monotonic()
    result = analyze(case["artwork"], artwork_root, registry_root, case["title"], case["artist"], case["languages"], roles)
    return result, round((time.monotonic() - start) * 1000)


def run(manifest, artwork_root, registry_root, output, stage=False, include=(), roles=RECOGNITION_ROLES, workers=1):
    roles = tuple(roles)
    if not roles or len(set(roles)) != len(roles) or any(role not in RECOGNITION_ROLES for role in roles):
        raise ValueError("Select distinct supported recognition roles")
    if workers < 1:
        raise ValueError("Select at least one recognition worker")
    document = load_corpus((manifest, *include))
    cases = document["cases"]
    if not os.environ.get("TYPOGRAPHY_TESSDATA_DIR"):
        raise ValueError("Use the pinned TYPOGRAPHY_TESSDATA_DIR for an auditable evaluation")
    registry = json.loads((registry_root / "registry.json").read_bytes())
    for case in cases:
        label = case.get("typeface", {})
        if "album-title" in roles and label.get("kind") == "indexed" and label["fontId"] not in registry["fonts"]:
            raise ValueError(f"Expected indexed variant is absent from the catalog: {case['id']}")
    if stage:
        stage_assets(cases, artwork_root)
    else:
        for case in cases:
            artwork = case["artwork"]
            if not matches_lock(read_local(artwork_root, artwork["file"], MAX_ARTWORK_BYTES), artwork):
                raise ValueError(f"Local corpus artwork differs from its lock: {artwork['file']}")
    reports = []
    model = None
    count = min(workers, len(cases))
    evaluate = partial(evaluate_case, artwork_root=artwork_root, registry_root=registry_root, roles=roles)
    if count > 1:
        index_catalog(registry_root, registry)
    pool = ProcessPoolExecutor(count, mp_context=get_context("spawn")) if count > 1 else nullcontext()
    with pool as executor:
        outputs = executor.map(evaluate, cases) if executor else map(evaluate, cases)
        for case, (result, elapsed_ms) in zip(cases, outputs, strict=True):
            if result["catalogVersion"] != registry["version"]:
                raise ValueError(f"Catalog version changed during evaluation: {case['id']}")
            if model is None:
                model = result["model"]
            elif result["model"] != model:
                raise ValueError(f"Recognition model changed during evaluation: {case['id']}")
            if result["artworkHash"] != case["artwork"]["sha256"]:
                raise ValueError(f"Recognition returned a different artwork hash: {case['id']}")
            if any(region["role"] not in roles for region in result["regions"]):
                raise ValueError(f"Recognition returned a role outside the requested scope: {case['id']}")
            reports.append(dict(case, regions=result["regions"], durationMs=elapsed_ms))
            print(case["id"], len(result["regions"]), flush=True)
    report = {"model": model, "catalogVersion": registry["version"], "manifestSha256": digest(canonical(document)),
              "roles": roles, "recognitionWorkers": count,
              "splits": {split: summarize_scope([case for case in reports if case["split"] == split], roles) for split in SPLITS},
              "pooledDescriptive": summarize_scope(reports, roles), "cases": reports}
    if "componentSha256" in document:
        report["componentSha256"] = document["componentSha256"]
    output.parent.mkdir(parents=True, exist_ok=True)
    write_atomic(output, canonical(report))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("artwork", type=Path)
    parser.add_argument("registry", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--stage", action="store_true", help="Fetch reviewed originals and verify their pinned bytes before evaluation")
    parser.add_argument("--include", action="append", default=[], type=Path, help="Add an audited manifest to the same evaluation")
    parser.add_argument("--roles", nargs="+", choices=RECOGNITION_ROLES, default=RECOGNITION_ROLES)
    parser.add_argument("--workers", type=int, default=1, help="Number of offline recognition processes")
    args = parser.parse_args()
    report = run(args.manifest, args.artwork, args.registry, args.output, args.stage, args.include, args.roles, args.workers)
    print(json.dumps(report["splits"], indent=2))
