"""Summarize saved cover recognition and trace retained OCR lines on tuning splits."""

import argparse
import json
from collections import Counter
from pathlib import Path
from unittest.mock import patch

from catalog import canonical, write_atomic
from recognize import MIN_MARGIN, MIN_MATCH, analyze, detect_lines, original_bounds, role_of, text_key


def title_stage(regions):
    if not regions:
        return "no-associated-title"
    if any(region["match"] for region in regions):
        return "accepted"
    if any(region["candidates"] for region in regions):
        return "withheld-after-ranking"
    if all(region.get("association") in ("title-fragment", "title-fragment-crop") for region in regions):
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


def build_evidence(report, artwork=None, registry=None):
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
        if artwork is not None and case["split"] in ("development", "calibration") and stage == "no-associated-title":
            prediction["tuningReplay"] = trace_case(case, artwork, registry, report["roles"])
        predictions.append(prediction)
    return {
        **{key: report[key] for key in ("model", "catalogVersion", "manifestSha256", "roles", "splits", "pooledDescriptive")},
        "componentSha256": report.get("componentSha256", []),
        "printedTitleStagesBySplit": metrics,
        "predictions": predictions,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--artwork", type=Path)
    parser.add_argument("--registry", type=Path)
    args = parser.parse_args()
    if (args.artwork is None) != (args.registry is None):
        parser.error("Provide artwork and registry together to trace tuning cases")
    evidence = build_evidence(json.loads(args.report.read_bytes()), args.artwork, args.registry)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    write_atomic(args.output, canonical(evidence))


if __name__ == "__main__":
    main()
