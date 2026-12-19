import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from catalog import digest
from diagnose_corpus import build_evidence, compare_reports
from evaluate_corpus import load_corpus, run, stage_assets, summarize, validate_cases


def cover(id, group="artist", split="held-out", *, data=None):
    return {
        "id": id, "group": group, "split": split, "title": "Morning Light", "artist": "Fixture Artist",
        "languages": "eng", "titleExpectation": "printed",
        "printedTitle": "MORNING LIGHT", "titleBounds": [[0.1, 0.2, 0.9, 0.4]],
        "artwork": {"source": "licensed", "analyze": True, "license": "CC0-1.0", "permission": "VRT",
                    "file": id + ".png", "sha256": digest(data) if data is not None else "a" * 64, "creator": "Example",
                    "url": "https://upload.wikimedia.org/wikipedia/commons/1/11/Example.png",
                    "evidence": "https://commons.wikimedia.org/w/index.php?title=File:Example.png&oldid=123",
                    "bytes": len(data) if data is not None else 100},
    }


def region(text, role="album-title", match=None, candidates=(), confidence=.90):
    return {"role": role, "text": text, "bounds": [0.1, 0.2, 0.9, 0.4], "match": match, "candidates": candidates,
            "ocrConfidence": confidence}


def diagnosis(*cases):
    return dict(model="fixture", catalogVersion="fixture", manifestSha256="fixture", roles=["album-title"],
                splits={}, pooledDescriptive={}, cases=list(cases))


class CorpusTest(unittest.TestCase):
    def assert_rates(self, measures, **expected):
        for field, counts in expected.items():
            self.assertEqual((measures[field]["hits"], measures[field]["total"]), counts, field)

    def test_disallows_group_or_image_leakage_across_splits(self):
        for split in ("calibration", "held-out"):
            with self.assertRaisesRegex(ValueError, "image"):
                validate_cases([cover("one"), cover("two", group="another", split=split)])
        self.assertRaisesRegex(ValueError, "group", validate_cases, [cover("one"), cover("two", split="calibration")])
        first, second = cover("one"), cover("two", group="another")
        second["artwork"].update(file=first["artwork"]["file"], sha256="b" * 64)
        self.assertRaisesRegex(ValueError, "filename", validate_cases, [first, second])

    def test_rejects_unapproved_artwork_and_unsubstantiated_font_labels(self):
        artwork = cover("one")["artwork"]
        for change in ({"analyze": False}, {"url": artwork["url"].replace("Example", "Different")}):
            with self.assertRaisesRegex(ValueError, "rights"):
                validate_cases([dict(cover("one"), artwork=artwork | change)])
        for label in ({"kind": "indexed", "fontId": "archivo.regular"}, None, {}):
            self.assertRaisesRegex(ValueError, "evidence", validate_cases, [dict(cover("one"), typeface=label)])

    def test_keeps_detection_separate_from_font_ground_truth(self):
        candidate = {"fontId": "archivo.regular", "retrievalRank": 3}
        unknown = {"kind": "outside-catalog", "evidence": "Independent source"}
        indexed = {"kind": "indexed", "fontId": "archivo.regular", "evidence": "Designer source"}
        results = [
            dict(cover("one"), regions=[region("MORNING LIGHT", match="another.regular")]),
            dict(cover("two"), titleExpectation="absent", regions=[region("Noise", "other")]),
            dict(cover("three"), typeface=unknown, regions=[region("MORNING LIGHT", candidates=[candidate])]),
            dict(cover("four"), typeface=indexed, regions=[region("MORNING LIGHT", match=candidate["fontId"], candidates=[candidate])]),
        ]
        measures = summarize(results)
        self.assert_rates(measures, literalTitleTranscription=(3, 3), titleRegionOverlap=(3, 3), topFiveRetrieval=(1, 1),
                          matchPrecision=(1, 1), outsideCatalogRejection=(1, 1), independentLabelCoverage=(2, 3),
                          noTitleFalseAssociations=(0, 1))
        self.assertEqual(measures["unverifiedAcceptedMatches"], 1)
        self.assertEqual(measures["acceptedTitleMatches"], 2)

    def test_matched_comparison_recomputes_scores_and_rejects_changed_case_inputs(self):
        case = cover("one")
        baseline = {"model": "v21", "catalogVersion": "catalog", "manifestSha256": "manifest", "roles": ["album-title"],
                    "cases": [dict(case, regions=[], durationMs=500)]}
        candidate = {**baseline, "model": "v22", "cases": [dict(case, regions=[region("MORNING LIGHT")], durationMs=1000)]}
        report = compare_reports(baseline, candidate)
        self.assertEqual(report["changedCases"], ["one"])
        self.assertEqual(report["baseline"]["pooled"]["confidentTitleAssociation"]["hits"], 0)
        self.assertEqual(report["candidate"]["splits"]["held-out"]["confidentTitleAssociation"]["hits"], 1)
        candidate["cases"][0]["printedTitle"] = "ALTERED LABEL"
        self.assertRaisesRegex(ValueError, "identical case inputs and labels", compare_reports, baseline, candidate)

    def test_style_coverage_counts_printed_titles_once_without_a_face_match(self):
        style = {"fontId": "archivo.regular", "axes": {"wght": 400, "wdth": 75}, "tracking": 0}
        styled_title = dict(region("MORNING LIGHT"), style=style)
        results = [
            dict(cover("one"), regions=[styled_title, styled_title]),
            dict(cover("two"), regions=[dict(region("Artist", role="artist-name"), style=style)]),
            dict(cover("three"), titleExpectation="unreviewed", regions=[styled_title]),
            dict(cover("four"), regions=[region("MORNING LIGHT", match="archivo.regular")]),
        ]
        measures = summarize(results)
        self.assert_rates(measures, titleStyleEvidenceCoverage=(1, 3))
        self.assertEqual(measures["acceptedTitleMatches"], 1)

    def test_reports_shortlist_and_reranking_ranks_without_removing_missed_titles(self):
        label = {"kind": "indexed", "fontId": "archivo.regular", "evidence": "Designer attribution"}
        expected = {"fontId": "archivo.regular", "retrievalRank": 3}
        distractor = {"fontId": "another.regular", "retrievalRank": 1}
        ranked = region("MORNING LIGHT", candidates=[expected, distractor])
        results = [
            dict(cover("one"), typeface=label, regions=[ranked]),
            dict(cover("two"), typeface=label, regions=[]),
            dict(cover("three"), regions=[ranked]),
        ]
        self.assert_rates(summarize(results), titleCandidateCoverage=(2, 3), indexedCandidateCoverage=(1, 2),
                          topOneRetrieval=(0, 2), topFiveRetrieval=(1, 2), topOneReranking=(1, 2), topFiveReranking=(1, 2))

    def test_diagnostics_distinguish_split_ocr_and_single_region_without_candidates(self):
        first = dict(region("Morning"), association="secondary-ocr", classification="unresolved-lettering")
        second = dict(region("Light"), association="secondary-ocr", classification="unresolved-lettering")
        one = dict(region("MORNING LIGHT"), association="secondary-ocr", classification="unclassified")
        candidate = {"fontId": "other.regular", "familyId": "other", "similarity": .78}
        ranked = dict(one, candidates=[candidate], classification="unresolved-lettering")
        result = build_evidence(diagnosis(dict(cover("one"), regions=[first, second]),
                                          dict(cover("two"), regions=[one]), dict(cover("three"), regions=[ranked])))
        self.assertEqual(result["printedTitleStagesBySplit"]["held-out"], {
            "fragment-only": 1, "no-candidates-after-ocr-eligibility": 1, "withheld-after-ranking": 1,
        })
        self.assertIn("secondary-ocr-cannot-confirm-typeface", result["predictions"][2]["titleCandidateEvidence"][0])

    def test_annotated_title_replay_keeps_held_out_images_unopened(self):
        development = dict(cover("one", split="development"), regions=[])
        held_out = dict(cover("two", group="second"), regions=[])
        held_out["artwork"]["sha256"] = "b" * 64
        report = diagnosis(development, held_out)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "registry.json").write_text('{"version":"fixture","fonts":{}}')
            with (patch("diagnose_corpus.index_catalog", return_value={}),
                  patch("diagnose_corpus.rank_annotated_title", return_value={"maskAccepted": False}) as replay):
                evidence = build_evidence(report, root, root, annotated_titles=True)
        replay.assert_called_once_with(development, root, root, {}, {})
        self.assertIn("annotatedTitleReplay", evidence["predictions"][0])
        self.assertNotIn("annotatedTitleReplay", evidence["predictions"][1])

    def test_conflicting_wrong_matches_are_failed_rejections(self):
        output = [region("MORNING LIGHT", match=font_id, candidates=[{"fontId": font_id, "retrievalRank": 1}])
                  for font_id in ("archivo.regular", "oswald.regular")]
        result = dict(cover("one"), typeface={"kind": "outside-catalog", "evidence": "Designer source"}, regions=output)
        measures = summarize([result])
        self.assert_rates(measures, outsideCatalogRejection=(0, 1), matchPrecision=(0, 1), outsideCatalogWithheld=(1, 1))
        self.assertEqual(measures["conflictingTitleMatches"], 1)

    def test_low_confidence_association_and_unassigned_boxes_are_measured_separately(self):
        weak_title = region("MORNING LIGHT", confidence=.63)
        weak_title["bounds"] = [0.1, 0.6, 0.9, 0.8]
        unrelated = region("Noise", role="other")
        measures = summarize([dict(cover("one"), regions=[weak_title, unrelated])])
        self.assert_rates(measures, titleAssociation=(1, 1), confidentTitleAssociation=(0, 1),
                          titleRegionOverlap=(1, 1), associatedTitleRegionOverlap=(0, 1))

    def test_staging_reuses_verified_bytes_and_rejects_a_changed_download(self):
        case = cover("one", data=b"good")
        with tempfile.TemporaryDirectory() as temporary, patch("evaluate_corpus.build_opener") as opener:
            root = Path(temporary)
            file = root / "one.png"
            file.write_bytes(b"good")
            stage_assets([case], root)
            opener.return_value.open.assert_not_called()
            file.unlink()
            opener.return_value.open.return_value.__enter__.return_value.read.return_value = b"evil"
            self.assertRaisesRegex(ValueError, "differs from its lock", stage_assets, [case], root)
            self.assertFalse(file.exists())
            opener.return_value.open.return_value.__enter__.return_value.read.return_value = b"good"
            stage_assets([case], root)
            self.assertEqual(file.read_bytes(), b"good")

    def test_combined_manifests_cannot_split_one_artist_across_cohorts(self):
        first, second = cover("one"), cover("two", split="development")
        second["artwork"]["sha256"] = "b" * 64
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        held_out = self.manifest(root / "held-out.json", [first])
        development = self.manifest(root / "development.json", [second])
        self.assertRaisesRegex(ValueError, "crosses dataset splits", load_corpus, (held_out, development))
        second["group"] = "another"
        combined = load_corpus((held_out, self.manifest(development, [second])))
        self.assertEqual(combined["cases"], [first, second])
        self.assertEqual(len(combined["componentSha256"]), 2)

    def manifest(self, path, cases):
        path.write_text(json.dumps({"version": 1, "cases": cases}))
        return path

    def local_evaluation(self, cases, registry=None):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict("os.environ", {"TYPOGRAPHY_TESSDATA_DIR": "/pinned"}))
        manifest = self.manifest(root / "corpus.json", cases)
        (root / "registry.json").write_text(json.dumps(registry or {"version": "catalog", "fonts": {}}))
        return manifest, root, root / "result.json"

    def test_artist_scope_excludes_title_measures_and_rejects_leaked_title_regions(self):
        case = cover("one", data=b"good")
        case["typeface"] = {"kind": "indexed", "fontId": "archivo.regular", "evidence": "Designer source"}
        manifest, root, output = self.local_evaluation([case])
        (root / "one.png").write_bytes(b"good")
        with patch("evaluate_corpus.analyze") as analyze:
            analyze.return_value = {"model": "fixture", "catalogVersion": "catalog", "artworkHash": digest(b"good"), "regions": [
                region("Fixture Artist", role="artist-name", candidates=[{"fontId": "archivo.regular"}]),
            ]}
            report = run(manifest, root, root, output, roles=("artist-name",))
            self.assertEqual(analyze.call_args.args[-1], ("artist-name",))
            self.assertEqual(json.loads(output.read_text())["roles"], ["artist-name"])
            self.assertEqual(report["pooledDescriptive"]["coversWithArtistAssociation"], 1)
            self.assertEqual(report["pooledDescriptive"]["coversWithArtistCandidate"], 1)
            self.assertNotIn("titleAssociation", report["pooledDescriptive"])
            analyze.return_value["regions"].append(region("Leaked title"))
            self.assertRaisesRegex(ValueError, "outside the requested scope", run, manifest, root, root, output, roles=("artist-name",))

    def test_evaluation_cannot_publish_mixed_recognition_results(self):
        cases = [cover(name, data=name.encode()) for name in ("one", "two")]
        results = [dict(model="fixed", catalogVersion="catalog", artworkHash=digest(case["id"].encode()), regions=[])
                   for case in cases]
        manifest, root, output = self.local_evaluation(cases)
        for case in cases:
            (root / case["artwork"]["file"]).write_bytes(case["id"].encode())
        for field, error in (("model", "Recognition model"), ("catalogVersion", "Catalog version"), ("artworkHash", "artwork hash")):
            with self.subTest(field=field), patch("evaluate_corpus.analyze", side_effect=[results[0], {**results[1], field: "other"}]):
                self.assertRaisesRegex(ValueError, f"{error}.*two", run, manifest, root, root, output)
                self.assertFalse(output.exists())

    def test_local_evaluation_checks_the_declared_byte_count_before_ocr(self):
        case = cover("one", data=b"four")
        case["artwork"]["bytes"] = 5
        manifest, root, output = self.local_evaluation([case], {"fonts": {}})
        (root / "one.png").write_bytes(b"four")
        with patch("evaluate_corpus.analyze") as analyze:
            self.assertRaisesRegex(ValueError, "Local corpus artwork differs", run, manifest, root, root, output)
            analyze.assert_not_called()
