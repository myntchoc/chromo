import pytest

from evaluate_knowledge import evaluate


def label(key, roles, edition="album.original", split="held-out"):
    return {"id": key, "split": split, "editionKey": edition, "roles": roles, "evidence": "Independent test source"}


def profile(key, roles, edition="album.original"):
    return {"id": key, "profile": {"edition": {"key": edition}, "roles": roles}}


def verified(font, method="verified-original"):
    return {"identification": {"status": "verified", "fontId": font}, "method": method, "font": {"id": font}}


def test_knowledge_precision_excludes_ocr_and_counts_wrong_edition_and_explicit_negatives():
    expected = [
        label("correct", {"album-title": "font.original"}),
        label("negative", {"album-title": None}),
        label("wrong-edition", {"album-title": "font.original"}),
        label("inference", {"album-title": "font.original"}),
        label("rejected", {}, edition=None, split="development"),
    ]
    observed = [
        profile("correct", {"album-title": verified("font.original")}),
        profile("negative", {"album-title": verified("font.original")}),
        profile("wrong-edition", {"album-title": verified("font.original")}, edition="album.deluxe"),
        profile("inference", {"album-title": {"method": "visual-match", "font": {"id": "font.original"}}}),
        {"id": "rejected", "profile": None},
    ]
    report = evaluate(expected, observed)
    held_out = report["splits"]["held-out"]
    assert held_out["verifiedAttributionPrecision"]["hits"] == 1
    assert held_out["verifiedAttributionPrecision"]["total"] == 3
    assert held_out["verifiedAttributionGate"]["status"] == "failed"
    assert held_out["reviewedCoverageAmongObserved"]["hits"] == 1
    assert held_out["reviewedCoverageAmongObserved"]["total"] == 3
    assert held_out["wrongEditionResolutions"] == 1
    assert held_out["exactOriginalSelections"]["hits"] == 1
    assert report["splits"]["development"]["editionAccuracy"]["hits"] == 1


def test_small_perfect_sample_and_missing_or_unlabeled_observations_stay_inconclusive():
    expected = [label("correct", {"album-title": "font.original"}), label("unlabeled", {}), label("missing", {})]
    observed = [
        profile("correct", {"album-title": verified("font.original")}),
        profile("unlabeled", {"artist-name": verified("font.original")}),
    ]
    small = evaluate(expected[:1], observed[:1])["splits"]["held-out"]
    assert small["verifiedAttributionPrecision"]["hits"] == 1
    assert small["verifiedAttributionGate"]["status"] == "inconclusive"
    partial = evaluate(expected, observed)["splits"]["held-out"]
    assert partial["missingObservations"] == 1
    assert partial["unassessedVerifiedRoles"] == 1
    assert partial["verifiedAttributionGate"]["status"] == "inconclusive"


def test_licensed_base_face_preserves_evidence_without_scoring_exact_rendering():
    expected = [label("modified-cover", {"album-title": "font.original"})]
    observed = [profile("modified-cover", {"album-title": verified("font.original", "licensed-base-face")})]
    result = evaluate(expected, observed)["splits"]["held-out"]
    assert result["verifiedAttributionPrecision"]["hits"] == 1
    assert result["exactOriginalSelections"]["hits"] == 0
    assert result["substituteSelections"]["hits"] == 1


def test_empty_and_mismatched_inputs_do_not_establish_precision():
    empty = evaluate([], [])["pooledDescriptive"]
    assert empty["verifiedAttributionPrecision"] == {"hits": 0, "total": 0, "wilson95": None}
    assert empty["verifiedAttributionGate"]["status"] == "inconclusive"
    with pytest.raises(ValueError, match="Unexpected observed case IDs"):
        evaluate([], [profile("unknown", {})])
    with pytest.raises(ValueError, match="duplicate case ID"):
        evaluate([label("duplicate", {}), label("duplicate", {})], [])


def perfect_sample(pairs):
    return ([label(key, {"album-title": "font.original"}, edition) for key, edition in pairs],
            [profile(key, {"album-title": verified("font.original")}, edition) for key, edition in pairs])


def test_repeated_edition_does_not_inflate_gate_and_cannot_cross_splits():
    for count in (1, 188, 189, 250):
        expected, observed = perfect_sample([(str(i), "album.original") for i in range(count)])
        scored = evaluate(expected, observed)["splits"]["held-out"]
        assert scored["verifiedAttributionPrecision"]["hits"] == count
        assert scored["verifiedAttributionGate"]["byEdition"]["total"] == 1
        assert scored["verifiedAttributionGate"]["status"] == "inconclusive"
        with pytest.raises(ValueError, match="multiple splits"):
            evaluate([*expected, label("leak", {}, split="development")], observed)


@pytest.mark.parametrize(("count", "rounded_lower_bound", "status"), [(188, 0.98, "inconclusive"), (189, 0.9801, "passed")])
def test_gate_uses_unrounded_wilson_lower_bound(count, rounded_lower_bound, status):
    pairs = [(f"edition.{i}", f"edition.{i}") for i in range(count)]
    for sample in (pairs, pairs + [(f"copy.{key}", edition) for key, edition in reversed(pairs)]):
        gate = evaluate(*perfect_sample(sample))["splits"]["held-out"]["verifiedAttributionGate"]
        assert gate["byEdition"]["total"] == count
        assert gate["byEdition"]["wilson95"][0] == rounded_lower_bound
        assert (gate["wilson95Lower"] >= gate["target"]) == (status == "passed")
        assert gate["status"] == status
