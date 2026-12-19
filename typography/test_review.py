import tempfile
import unittest
from itertools import product
from pathlib import Path

from catalog import canonical, digest
from review import (article, corpus_findings, image_path, licensed_cases, licensed_comparisons, licensed_reference,
                    load_corpus_reports, player_comparison, read_json, render, review_for_capture, unresolved_edition_article)


class ReviewTest(unittest.TestCase):
    def test_licensed_covers_are_links_with_attribution(self):
        source = "https://commons.wikimedia.org/w/index.php?title=File:Cover.jpg&oldid=1"
        artwork = {"evidence": source, "creator": "A & B", "license": "CC-BY-SA-4.0"}
        markup = licensed_reference(artwork)
        self.assertIn("Cover.jpg&amp;oldid=1", markup)
        self.assertIn("A &amp; B", markup)
        self.assertNotIn("<img", markup)
        spoof = dict(artwork, evidence="https://commons.wikimedia.org.example.org/w/index.php")
        self.assertRaises(ValueError, licensed_reference, spoof)

    def test_screenshots_cannot_resolve_outside_the_review_folder(self):
        parent = Path(self.enterContext(tempfile.TemporaryDirectory()))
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
        for version in ("before", "after"):
            self.assertIsNone(review_for_capture(reviews, "album", [*captures, {"build": "other", "version": version}]))
        self.assertIsNone(review_for_capture(reviews, "album", []))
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
        for roles in (profile["roles"], dict(reversed(profile["roles"].items()))):
            record = article("Album", "Licensed", [], dict(profile, roles=roles), [], "")
            self.assertEqual(record[0]["method"], ["neutral-fallback", "verified-original"])
            self.assertIn('<option value="verified-original">verified original</option>', render([record], "v13"))

    def test_corpus_annotations_are_bound_to_the_reviewed_manifest(self):
        manifest = read_json(Path(__file__).with_name("corpus-independent.json"))
        report = {
            "manifestSha256": digest(canonical(manifest)),
            "cases": [dict(case, regions=[], durationMs=12) for case in manifest["cases"]],
        }
        self.assertEqual(licensed_cases(report, manifest), report["cases"])
        report["cases"][0]["artwork"] = dict(report["cases"][0]["artwork"], creator="Changed credit")
        self.assertRaisesRegex(ValueError, "changed the reviewed artwork", licensed_cases, report, manifest)

    def test_corpus_reports_share_one_split_and_artwork_boundary(self):
        batches = ["independent", "sain-pilot", *(f"sain-expansion-{n}" for n in range(1, 4))]
        manifests = [Path(__file__).with_name(f"corpus-{name}.json") for name in batches]
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        def write_report(manifest, filename):
            report = {"model": "v11", "catalogVersion": "b" * 64, "manifestSha256": digest(canonical(manifest)),
                      "cases": [dict(case, regions=[], durationMs=12) for case in manifest["cases"]]}
            report_path = root / filename
            report_path.write_bytes(canonical(report))
            return report_path
        inputs = [(path, write_report(read_json(path), path.name)) for path in manifests]
        cases, models = load_corpus_reports(inputs)
        self.assertEqual(len(cases), 45)
        self.assertEqual(models, ["v11"])
        self.assertRaisesRegex(ValueError, "duplicate corpus case", load_corpus_reports, [*inputs, inputs[1]])
        case = read_json(manifests[2])["cases"][0]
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
                self.assertRaisesRegex(ValueError, error, load_corpus_reports, [*inputs, (manifest_path, report_path)])

    def test_associated_title_can_still_have_a_localization_defect(self):
        box = [0.3, 0.3, 0.9, 0.6]
        title = dict(role="album-title", bounds=[0.1, 0.1, 0.2, 0.2], match=None)
        for role in ("other", "artist-name", "album-title"):
            case = dict(titleExpectation="printed", titleBounds=[box], regions=[title, dict(role=role, bounds=box, match=None)])
            missed = "No associated title region overlapped at least one annotated box at 50% intersection over union."
            self.assertEqual(corpus_findings(case), [] if role == "album-title" else [missed])

    def test_licensed_comparisons_require_masked_bytes_and_a_matching_profile(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        report = root / "compare.json"
        artwork_hash = "a" * 64
        cases = [({"id": "sample", "title": "Album", "artwork": {"sha256": artwork_hash}}, "v12", "b" * 64)]
        profiles = {artwork_hash: {"id": "profile", "status": "resolved", "roles": {"album-title": {"method": "neutral-fallback"}}}}
        views = []
        for device, version in product(("desktop", "mobile"), ("before", "after")):
            filename = f"{device}-{version}.png"
            (root / filename).write_bytes(filename.encode())
            views.append({
                "fixture": "sample", "album": "Album", "device": device, "version": version,
                "file": filename, "artworkSha256": artwork_hash, "build": ("b" if version == "before" else "c") * 40,
                "servedBundleSha256": ("d" if version == "before" else "e") * 64,
                "screenshotSha256": digest(filename.encode()), "coverMasked": True,
                "profileId": "profile", "albumMethod": "neutral-fallback",
            })
        captures = [(dict(view, albumFont="Album Sans", clips=False, overflow=False), root) for view in views]
        for licensed in (False, True):
            markup, defects = player_comparison(root, captures, licensed)
            self.assertEqual((markup.count("Album heading · Album Sans"), defects), (4, []))
        report.write_bytes(canonical(views))
        self.assertEqual(len(licensed_comparisons(root, [report], cases, profiles)["sample"]), 4)
        self.assertRaisesRegex(ValueError, "no matching resolved profile", licensed_comparisons, root, [report], cases, {})
        for change, error in (
            ({"coverMasked": False}, "differs from"), ({"screenshotSha256": "c" * 64}, "differs from"),
            ({"artworkSha256": "c" * 64}, "differs from"), (None, "one previous and updated player view"),
            ({"servedBundleSha256": "f" * 64}, "one distinct served build"),
        ):
            altered = [dict(views[0], **change), *views[1:]] if change else views[:-1]
            report.write_bytes(canonical(altered))
            with self.subTest(changed=change), self.assertRaisesRegex(ValueError, error):
                licensed_comparisons(root, [report], cases, profiles)
