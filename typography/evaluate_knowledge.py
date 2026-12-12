"""Evaluate saved resolver responses against independent edition and role labels."""

import argparse
import json
from pathlib import Path

from evaluate_corpus import proportion, wilson_interval

SPLITS = ("development", "held-out")
TARGET_PRECISION = .98


def by_id(rows):
    records = {}
    for record in rows:
        key = record["id"]
        if not isinstance(key, str) or not key.strip() or key in records:
            raise ValueError(f"Invalid or duplicate case ID: {key!r}")
        records[key] = record
    return records


def valid_key(value):
    return value is None or isinstance(value, str) and bool(value.strip())


def evaluate_cases(cases, observations):
    observed = eligible = correct_editions = wrong_editions = covered = 0
    correct = assessed = accepted = exact = substitutes = neutral = 0
    edition_outcomes = {}
    for case in cases:
        expected_edition = case["editionKey"]
        labels = case["roles"]
        if case["id"] not in observations:
            continue
        observed += 1
        profile = observations[case["id"]]["profile"]
        edition = profile["edition"]["key"] if profile is not None else None
        roles = profile["roles"] if profile is not None else {}
        if profile is not None and (not valid_key(edition) or edition is None or not isinstance(roles, dict)):
            raise ValueError(f"Invalid profile for {case['id']}")
        correct_editions += edition == expected_edition
        wrong_editions += edition is not None and edition != expected_edition
        eligible += any(font is not None for font in labels.values())
        verified = {role: value["identification"].get("fontId") for role, value in roles.items()
                    if (value.get("identification") or {}).get("status") == "verified"}
        matching = {role for role, font in verified.items() if edition == expected_edition and font is not None
                    and labels.get(role) == font}
        covered += bool(matching)
        accepted += len(verified)
        assessed += sum(edition != expected_edition or role in labels or not font for role, font in verified.items())
        correct += len(matching)
        if verified and expected_edition is not None:
            edition_outcomes[expected_edition] = edition_outcomes.get(expected_edition, True) and len(matching) == len(verified)
        exact += any(roles[role]["method"] == "verified-original" and (roles[role].get("font") or {}).get("id") == verified[role]
                     for role in matching)
        substitutes += any(roles[role]["method"] in ("licensed-base-face", "same-family-variant", "knowledge-based-substitute")
                           and (roles[role].get("font") or {}).get("id") for role in matching)
        neutral += roles.get("album-title", {}).get("method") == "neutral-fallback"
    precision = proportion(correct, assessed)
    correct_editions_with_verified_roles = sum(edition_outcomes.values())
    editions_with_verified_roles = len(edition_outcomes)
    edition_precision = proportion(correct_editions_with_verified_roles, editions_with_verified_roles)
    lower_bound = (wilson_interval(correct_editions_with_verified_roles, editions_with_verified_roles)[0]
                   if editions_with_verified_roles else None)
    missing = len(cases) - observed
    unassessed = accepted - assessed
    if missing or unassessed or not assessed:
        gate = "inconclusive"
    elif correct / assessed < TARGET_PRECISION:
        gate = "failed"
    elif lower_bound is not None and lower_bound >= TARGET_PRECISION:
        gate = "passed"
    else:
        gate = "inconclusive"
    return {
        "cases": len(cases),
        "observedCases": observed,
        "missingObservations": missing,
        "editionAccuracy": proportion(correct_editions, observed),
        "wrongEditionResolutions": wrong_editions,
        "reviewedCoverageAmongObserved": proportion(covered, eligible),
        "acceptedVerifiedRoles": accepted,
        "unassessedVerifiedRoles": unassessed,
        "verifiedAttributionPrecision": precision,
        "verifiedAttributionGate": {"target": TARGET_PRECISION, "status": gate, "byEdition": edition_precision,
                                    "wilson95Lower": lower_bound},
        "exactOriginalSelections": proportion(exact, observed),
        "substituteSelections": proportion(substitutes, observed),
        "neutralAlbumTitleSelections": proportion(neutral, observed),
    }


def evaluate(expected, observed):
    expected = by_id(expected)
    observed = by_id(observed)
    if unknown := observed.keys() - expected.keys():
        raise ValueError(f"Unexpected observed case IDs: {', '.join(sorted(unknown))}")
    edition_splits = {}
    for case in expected.values():
        if (case["split"] not in SPLITS or not valid_key(case["editionKey"])
                or not isinstance(case["evidence"], str) or not case["evidence"].strip()
                or not isinstance(case["roles"], dict)
                or any(not valid_key(font) for font in case["roles"].values())
                or case["editionKey"] is None and case["roles"]):
            raise ValueError(f"Invalid expected label for {case['id']}")
        edition = case["editionKey"]
        if edition is not None and edition_splits.setdefault(edition, case["split"]) != case["split"]:
            raise ValueError(f"Edition appears in multiple splits: {edition}")
    return {
        "splits": {split: evaluate_cases([case for case in expected.values() if case["split"] == split], observed)
                   for split in SPLITS},
        "pooledDescriptive": evaluate_cases(list(expected.values()), observed),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("expected", type=Path,
                        help="JSON array of id, split, editionKey, evidence and roles (role keys to font IDs or null)")
    parser.add_argument("observed", type=Path, help="JSON array of id and saved profile (null for a rejected lookup)")
    args = parser.parse_args()
    try:
        print(json.dumps(evaluate(json.loads(args.expected.read_text()), json.loads(args.observed.read_text())), indent=2))
    except (KeyError, TypeError, ValueError, OSError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
