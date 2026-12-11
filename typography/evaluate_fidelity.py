"""Summarize independent human ratings for paired typography captures."""

import argparse
import csv
import json
import math
from collections import defaultdict
from statistics import mean

WEIGHTS = {
    "letterform": 25,
    "aesthetic": 20,
    "readability": 20,
    "material": 10,
    "composition": 10,
    "motion": 10,
    "technical": 5,
}
IDENTITY = ("edition", "reviewer", "browser", "viewport")
COLUMNS = (*IDENTITY, "build", "compatible", "reason", *WEIGHTS)


def parse_rating(row):
    if any(row.get(column) is None for column in COLUMNS):
        raise ValueError("Rating has missing columns")
    if not all(row[column].strip() for column in (*IDENTITY, "build", "reason")):
        raise ValueError("Edition, reviewer, browser, viewport, build and reason are required")
    compatible = row["compatible"].strip().lower()
    if compatible not in ("yes", "no", ""):
        raise ValueError("Compatibility must be yes, no or blank")
    scores = {name: float(row[name]) for name in WEIGHTS if row[name].strip()}
    if any(not math.isfinite(score) or not 0 <= score <= 100 for score in scores.values()):
        raise ValueError("Criterion scores must be between 0 and 100")
    return {
        "score": sum(scores[name] * weight / 100 for name, weight in WEIGHTS.items()) if len(scores) == len(WEIGHTS) else None,
        "compatible": compatible == "yes" if compatible else None,
    }


def summarize(rows, baseline, candidate):
    if not baseline or not candidate or baseline == candidate:
        raise ValueError("Specify two distinct builds")
    pairs = defaultdict(dict)
    for line, row in enumerate(rows, start=2):
        try:
            rating = parse_rating(row)
            key = tuple(row[column].strip() for column in IDENTITY)
            build = row["build"].strip()
            if build not in (baseline, candidate):
                raise ValueError("Unexpected build")
            if build in pairs[key]:
                raise ValueError("Duplicate rating for the same edition, reviewer, browser, viewport and build")
            pairs[key][build] = rating
        except ValueError as error:
            raise ValueError(f"Line {line}: {error}") from error

    editions = defaultdict(list)
    for key, pair in sorted(pairs.items()):
        editions[key[0]].append(pair)

    cases = []
    for edition, ratings in editions.items():
        scored = [pair for pair in ratings if len(pair) == 2 and all(item["score"] is not None for item in pair.values())]
        judged = [pair for pair in ratings if len(pair) == 2 and all(item["compatible"] is not None for item in pair.values())]

        def group(build):
            return {
                "score": round(mean(pair[build]["score"] for pair in scored), 4) if scored else None,
                "compatibleVotes": sum(pair[build]["compatible"] for pair in judged),
            }

        cases.append({"edition": edition, "pairedScores": len(scored), "pairedJudgments": len(judged),
                      "baseline": group(baseline), "candidate": group(candidate)})

    scored_editions = [case for case in cases if case["pairedScores"]]
    judged_editions = [case for case in cases if case["pairedJudgments"]]

    def totals(side):
        compatible = sum(case[side]["compatibleVotes"] * 2 > case["pairedJudgments"] for case in judged_editions)
        ties = sum(case[side]["compatibleVotes"] * 2 == case["pairedJudgments"] for case in judged_editions)
        return {
            "meanEditionScore": round(mean(case[side]["score"] for case in scored_editions), 4) if scored_editions else None,
            "compatibleEditions": compatible,
            "tiedEditions": ties,
            "compatibilityShare": round(compatible / len(judged_editions), 4) if judged_editions else None,
        }

    baseline_summary = totals("baseline")
    candidate_summary = totals("candidate")
    return {
        "baselineBuild": baseline,
        "candidateBuild": candidate,
        "completeEditions": len(scored_editions),
        "compatibilityEditions": len(judged_editions),
        "incompleteScorePairs": len(pairs) - sum(case["pairedScores"] for case in cases),
        "incompleteCompatibilityPairs": len(pairs) - sum(case["pairedJudgments"] for case in cases),
        "baseline": baseline_summary,
        "candidate": candidate_summary,
        "meanScoreDifference": round(candidate_summary["meanEditionScore"] - baseline_summary["meanEditionScore"], 4)
        if scored_editions else None,
        "editions": cases,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ratings", help="CSV with columns: " + ", ".join(COLUMNS))
    parser.add_argument("baseline")
    parser.add_argument("candidate")
    args = parser.parse_args()
    try:
        with open(args.ratings, encoding="utf-8", newline="") as file:
            rows = csv.DictReader(file)
            if not set(COLUMNS).issubset(rows.fieldnames or []):
                raise ValueError("CSV must contain the documented rating columns")
            print(json.dumps(summarize(rows, args.baseline, args.candidate), indent=2))
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
