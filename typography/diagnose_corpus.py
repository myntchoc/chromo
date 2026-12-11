"""Summarize saved cover recognition and trace retained OCR lines on tuning splits."""

import argparse
import json
import math
from collections import Counter
from pathlib import Path
from unittest.mock import patch

from catalog import canonical, write_atomic
from evaluate_corpus import SPLITS, summarize_scope, validate_cases
from recognize import (
    MIN_MARGIN, MIN_MATCH, analyze, approved_artwork, detect_lines, index_catalog, observed_mask,
    original_bounds, rank_candidates, role_of, text_key,
)


def title_stage(regions):
    if not regions:
        return "no-associated-title"
    if any(region["match"] for region in regions):
        return "accepted"
    if any(region["candidates"] for region in regions):
        return "withheld-after-ranking"
    split_secondary_title = len(regions) in (2, 3) and all(
        region.get("association") == "secondary-ocr" and region["classification"] == "unresolved-lettering"
        for region in regions)
    if split_secondary_title or all(region.get("association") in ("title-fragment", "title-fragment-crop") for region in regions):
        return "fragment-only"
    if all(region["ocrConfidence"] < .80 or len(text_key(region["text"])) < 3 for region in regions):
        return "ranking-ineligible"
    return "no-candidates-after-ocr-eligibility"


def candidate_evidence(region):
    candidates = region["candidates"]
    if not candidates or region["match"]:
        return []
    first = candidates[0]
    other = next((candidate for candidate in candidates if candidate["familyId"] != first["familyId"]), None)
    reasons = []
    if region["classification"] == "connected-lettering":
        reasons.append("connected-lettering-guard")
    if region.get("association") == "secondary-ocr":
        reasons.append("secondary-ocr-cannot-confirm-typeface")
    if first["similarity"] < MIN_MATCH:
        reasons.append("similarity-below-acceptance")
    if other is None:
        reasons.append("no-cross-family-comparator")
    elif first["similarity"] - other["similarity"] < MIN_MARGIN:
        reasons.append("cross-family-margin-below-acceptance")
    return reasons


def trace_case(case, artwork, registry, roles):
    retained = []

    def record_lines(image, languages, title, artist, requested_roles):
        lines = detect_lines(image, languages, title, artist, requested_roles)
        retained.extend({
            "text": line.text,
            "confidence": line.confidence,
            "bounds": original_bounds(line, image.size),
            "orientation": line.orientation,
            "metadataRole": role_of(line.text, title, artist),
        } for line in lines)
        return lines

    with patch("recognize.detect_lines", record_lines):
        replay = analyze(case["artwork"], artwork, registry, case["title"], case["artist"], case["languages"], roles)

    return {"regionsReproduced": replay["regions"] == case["regions"], "retainedOcrLines": retained}


def rank_annotated_title(case, artwork, registry, fonts, descriptors):
    image = approved_artwork(case["artwork"], artwork)
    [(left, top, right, bottom)] = case["titleBounds"]
    box = [math.floor(left * image.width), math.floor(top * image.height),
           math.ceil(right * image.width), math.ceil(bottom * image.height)]
    mask = observed_mask(image, box)
    candidates = rank_candidates(registry, fonts, descriptors, case["printedTitle"], mask) if mask is not None else []
    return {"maskAccepted": mask is not None, "candidates": candidates}


def build_evidence(report, artwork=None, registry=None, *, annotated_titles=False):
    if annotated_titles:
        if artwork is None or registry is None or "album-title" not in report["roles"]:
            raise ValueError("Annotated title replay needs artwork, a registry, and an album-title benchmark")
        validate_cases(report["cases"])
        catalog = json.loads((registry / "registry.json").read_bytes())
        if catalog["version"] != report["catalogVersion"]:
            raise ValueError("Annotated title replay requires the evaluated catalog")
        fonts = catalog["fonts"]
        descriptors = index_catalog(registry, catalog)
    metrics = {}
    predictions = []
    for case in report["cases"]:
        regions = case["regions"]
        titles = [region for region in regions if region["role"] == "album-title"]
        stage = title_stage(titles)
        if case["titleExpectation"] == "printed":
            metrics.setdefault(case["split"], Counter())[stage] += 1
        prediction = {
            "id": case["id"],
            "regions": regions,
            "titleStage": stage,
            "titleCandidateEvidence": [candidate_evidence(region) for region in titles],
        }
        is_tuning_case = case["split"] in ("development", "calibration")
        if not annotated_titles and artwork is not None and is_tuning_case and stage == "no-associated-title":
            prediction["tuningReplay"] = trace_case(case, artwork, registry, report["roles"])
        if (annotated_titles and is_tuning_case and case["titleExpectation"] == "printed"
                and len(case.get("titleBounds", ())) == 1 and len(text_key(case["printedTitle"])) >= 3):
            prediction["annotatedTitleReplay"] = rank_annotated_title(case, artwork, registry, fonts, descriptors)
        predictions.append(prediction)
    return {
        **{key: report[key] for key in ("model", "catalogVersion", "manifestSha256", "roles", "splits", "pooledDescriptive")},
        "componentSha256": report.get("componentSha256", []),
        "printedTitleStagesBySplit": metrics,
        "predictions": predictions,
    }


def compare_reports(baseline, candidate):
    for key in ("manifestSha256", "componentSha256", "roles"):
        if baseline.get(key) != candidate.get(key):
            raise ValueError(f"Matched comparison requires the same {key}")
    initial, current = baseline["cases"], candidate["cases"]
    validate_cases(initial)
    validate_cases(current)

    def inputs(cases):
        return {case["id"]: {key: value for key, value in case.items() if key not in ("regions", "durationMs")}
                for case in cases}

    if inputs(initial) != inputs(current):
        raise ValueError("Matched comparison requires identical case inputs and labels")

    def metrics(report):
        cases, roles = report["cases"], report["roles"]
        return {"model": report["model"], "catalogVersion": report["catalogVersion"],
                "pooled": summarize_scope(cases, roles),
                "splits": {split: summarize_scope([case for case in cases if case["split"] == split], roles) for split in SPLITS}}

    prior = {case["id"]: case["regions"] for case in initial}
    return {"caseCount": len(current), "baseline": metrics(baseline), "candidate": metrics(candidate),
            "changedCases": sorted(case["id"] for case in current if case["regions"] != prior[case["id"]])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--artwork", type=Path)
    parser.add_argument("--registry", type=Path)
    parser.add_argument("--baseline", type=Path, help="Compare against a report from the same audited cases and roles")
    parser.add_argument("--annotated-titles", action="store_true", help="Rank independently annotated single title boxes on tuning splits")
    args = parser.parse_args()
    if (args.artwork is None) != (args.registry is None):
        parser.error("Provide artwork and registry together to trace tuning cases")
    report = json.loads(args.report.read_bytes())
    evidence = build_evidence(report, args.artwork, args.registry, annotated_titles=args.annotated_titles)
    if args.baseline:
        evidence["comparison"] = compare_reports(json.loads(args.baseline.read_bytes()), report)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    write_atomic(args.output, canonical(evidence))


if __name__ == "__main__":
    main()
