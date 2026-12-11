import tempfile
import unittest
from pathlib import Path

from catalog import canonical, digest
from review import article, corpus_findings, image_path, licensed_cases, licensed_comparisons, licensed_reference, load_corpus_reports, read_json, render, review_for_capture, unresolved_edition_article


class ReviewTest(unittest.TestCase):
    def test_licensed_covers_are_links_with_attribution(self):
        source = "https://commons.wikimedia.org/w/index.php?title=File:Cover.jpg&oldid=1"
        artwork = {"evidence": source, "creator": "A & B", "license": "CC-BY-SA-4.0"}
        markup = licensed_reference(artwork)
        self.assertIn("Cover.jpg&amp;oldid=1", markup)
        self.assertIn("A &amp; B", markup)
        self.assertNotIn("<img", markup)
        with self.assertRaises(ValueError):
            licensed_reference(dict(artwork, evidence="https://commons.wikimedia.org.example.org/w/index.php"))

    def test_screenshots_cannot_resolve_outside_the_review_folder(self):
        with tempfile.TemporaryDirectory() as directory:
            parent = Path(directory)
            root = parent / "report"
            root.mkdir()
            external = parent / "other.png"
            external.touch()
            (root / "linked.png").symlink_to(external)
            for filename in ("../other.png", "linked.png"):
                with self.subTest(filename=filename), self.assertRaises(ValueError):
                    image_path(root, root, filename)

    def test_uncaptured_profile_is_distinct_from_neutral_fallback(self):
        record = article("<script>album</script>", "Licensed", [], None, ["Missed title"], "")
        facets, _ = record
        self.assertEqual(facets["method"], ["Profile not captured"])
        self.assertEqual(facets["outcome"], ["Needs review"])
        document = render([record], "v10")
        self.assertNotIn("<script>album</script>", document)
        self.assertIn("&lt;script&gt;album&lt;/script&gt;", document)

    def test_review_distinguishes_documented_evidence_rendering_and_conflicts(self):
        claim = {"fontId": "arial", "tier": "documented", "status": "reviewed",
                 "source": "https://example.org/interview", "note": "Family only & modified."}
        role = {"method": "neutral-fallback", "originalDelivery": "no-delivery-asset", "identification": {
            "status": "verified", "fontId": "arial", "claims": [claim],
        }}
        profile = {"edition": {"edition": "Original UK", "key": "album.uk"},
                   "direction": dict.fromkeys(("material", "width", "slant", "tracking",
                                               "texture", "composition", "motion"), "normal"),
                   "roles": {"album-title": role, "artist-name": {"method": "neutral-fallback",
                             "identification": {"status": "conflicting", "claims": [
                                 dict(claim, source="javascript:alert(1)"),
                             ]}}}}
        facets, markup = article("Album", "Licensed", [], profile, [], "")
        self.assertEqual(facets["method"], ["neutral-fallback"])
        self.assertEqual(facets["knowledge"], ["Conflicting evidence", "Documented original", "Verified attribution"])
        self.assertEqual(facets["delivery"], ["Authorized original delivery unavailable"])
        self.assertIn("Original UK", markup)
        self.assertIn('href="https://example.org/interview"', markup)
        self.assertIn("Family only &amp; modified.", markup)
        self.assertNotIn('href="javascript:', markup)

    def test_rejected_edition_lookup_distinguishes_conflicting_and_missing_references(self):
        original = {"provider": "apple", "id": "1", "editionKey": "album.original"}
        expanded = {"provider": "apple", "id": "2", "editionKey": "album.expanded"}
        for reference, label in (
            (expanded, "Conflicting edition references"),
            (dict(expanded, editionKey=None), "Unresolved edition reference"),
        ):
            with self.subTest(label=label):
                facets, markup = unresolved_edition_article({"profile": None, "editionLookup": [original, reference]})
                self.assertEqual(facets["edition"], [label])
                self.assertIn("The combined request returned no profile.", markup)
                self.assertIn("album.original", markup)

    def test_human_review_status_is_independent_of_automated_findings(self):
        facets, pending = article("Album", "Licensed", [], None, [], "")
        summary = {"pairedScores": 0, "pairedJudgments": 2, "baselineBuild": "old", "candidateBuild": "new"}
        reviews = {"album": summary}
        captures = [{"build": "old", "version": "before"}, {"build": "new", "version": "after"}]
        self.assertIsNone(review_for_capture(reviews, "album", []))
        self.assertIsNone(review_for_capture(reviews, "album", [*captures, {"build": "other", "version": "after"}]))
        _, reviewed = article("Album", "Licensed", [], None, ["Missed title"], "",
                              human_review=review_for_capture(reviews, "album", captures))
        self.assertEqual(facets["outcome"], ["No automated finding"])
        self.assertIn("Human review pending", pending)
        self.assertIn("0 complete score pairs · 2 compatibility pairs", reviewed)

    def test_resolution_filter_includes_artist_rendering_when_title_uses_fallback(self):
        profile = {"edition": {"edition": "Original", "key": "album.first"},
                   "direction": dict.fromkeys(("material", "width", "slant", "tracking",
                                               "texture", "composition", "motion"), "normal"),
                   "roles": {"album-title": {"method": "neutral-fallback"},
                             "artist-name": {"method": "verified-original"}}}
        record = article("Album", "Licensed", [], profile, [], "")
        self.assertEqual(record[0]["method"], ["neutral-fallback", "verified-original"])
        document = render([record], "v13")
        self.assertIn('<option value="verified-original">verified original</option>', document)

    def test_corpus_annotations_are_bound_to_the_reviewed_manifest(self):
        manifest = read_json(Path(__file__).with_name("corpus-independent.json"))
        report = {
            "manifestSha256": digest(canonical(manifest)),
            "cases": [dict(case, regions=[], durationMs=12) for case in manifest["cases"]],
        }
        self.assertEqual(licensed_cases(report, manifest), report["cases"])
        report["cases"][0]["artwork"] = dict(report["cases"][0]["artwork"], creator="Changed credit")
        with self.assertRaisesRegex(ValueError, "changed the reviewed artwork"):
            licensed_cases(report, manifest)

    def test_corpus_reports_share_one_split_and_artwork_boundary(self):
        base = Path(__file__).with_name("corpus-independent.json")
        pilot = Path(__file__).with_name("corpus-sain-pilot.json")
        expansion = Path(__file__).with_name("corpus-sain-expansion-1.json")
        second_batch = Path(__file__).with_name("corpus-sain-expansion-2.json")
        third_batch = Path(__file__).with_name("corpus-sain-expansion-3.json")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def write_report(manifest, filename):
                report = {"model": "v11", "catalogVersion": "b" * 64, "manifestSha256": digest(canonical(manifest)),
                          "cases": [dict(case, regions=[], durationMs=12) for case in manifest["cases"]]}
                report_path = root / filename
                report_path.write_bytes(canonical(report))
                return report_path

            inputs = []
            for manifest_path in (base, pilot, expansion, second_batch, third_batch):
                inputs.append((manifest_path, write_report(read_json(manifest_path), manifest_path.name)))
            cases, models = load_corpus_reports(inputs)
            self.assertEqual(len(cases), 45)
            self.assertEqual(models, ["v11"])
            with self.assertRaisesRegex(ValueError, "duplicate corpus case"):
                load_corpus_reports([*inputs, inputs[1]])

            case = read_json(expansion)["cases"][0]
            edition = dict(case, id="different-id", artwork=dict(case["artwork"], file="different-artwork.jpg"))
            for error, conflict in (
                ("identical image", dict(edition, group="different-artist")),
                ("crosses dataset splits", dict(edition, split="held-out", artwork=dict(edition["artwork"], sha256="a" * 64))),
            ):
                with self.subTest(error=error):
                    conflicting_manifest = {"version": 1, "cases": [conflict]}
                    manifest_path = root / "conflict-manifest.json"
                    manifest_path.write_bytes(canonical(conflicting_manifest))
                    report_path = write_report(conflicting_manifest, "conflict-report.json")
                    with self.assertRaisesRegex(ValueError, error):
                        load_corpus_reports([*inputs, (manifest_path, report_path)])

    def test_associated_title_can_still_have_a_localization_defect(self):
        case = {
            "titleExpectation": "printed",
            "titleBounds": [[0.3, 0.3, 0.9, 0.6]],
            "regions": [
                {"role": "album-title", "bounds": [0.1, 0.1, 0.2, 0.2], "match": None},
                {"role": "other", "bounds": [0.3, 0.3, 0.9, 0.6], "match": None},
            ],
        }
        self.assertEqual(corpus_findings(case), [
            "No associated title region overlapped at least one annotated box at 50% intersection over union."
        ])

    def test_licensed_comparisons_require_masked_bytes_and_a_matching_profile(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            report = root / "compare.json"
            artwork_hash = "a" * 64
            cases = [({"id": "sample", "title": "Album", "artwork": {"sha256": artwork_hash}}, "v12", "b" * 64)]
            profiles = {artwork_hash: {"id": "profile", "status": "resolved", "roles": {"album-title": {"method": "neutral-fallback"}}}}
            views = []
            for device in ("desktop", "mobile"):
                for version in ("before", "after"):
                    filename = f"{device}-{version}.png"
                    (root / filename).write_bytes(filename.encode())
                    views.append({
                        "fixture": "sample", "album": "Album", "device": device, "version": version,
                        "file": filename, "artworkSha256": artwork_hash, "build": ("b" if version == "before" else "c") * 40,
                        "servedBundleSha256": ("d" if version == "before" else "e") * 64,
                        "screenshotSha256": digest(filename.encode()), "coverMasked": True,
                        "profileId": "profile", "albumMethod": "neutral-fallback",
                    })
            report.write_bytes(canonical(views))
            self.assertEqual(len(licensed_comparisons(root, [report], cases, profiles)["sample"]), 4)
            with self.assertRaisesRegex(ValueError, "no matching resolved profile"):
                licensed_comparisons(root, [report], cases, {})
            for changed in ({"coverMasked": False}, {"screenshotSha256": "c" * 64}, {"artworkSha256": "c" * 64}):
                report.write_bytes(canonical([dict(views[0], **changed), *views[1:]]))
                with self.subTest(changed=changed), self.assertRaisesRegex(ValueError, "differs from"):
                    licensed_comparisons(root, [report], cases, profiles)
            report.write_bytes(canonical(views[:-1]))
            with self.assertRaisesRegex(ValueError, "one previous and updated player view"):
                licensed_comparisons(root, [report], cases, profiles)
            report.write_bytes(canonical([dict(views[0], servedBundleSha256="f" * 64), *views[1:]]))
            with self.assertRaisesRegex(ValueError, "one distinct served build"):
                licensed_comparisons(root, [report], cases, profiles)
