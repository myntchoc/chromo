import tempfile
import unittest
from pathlib import Path

from catalog import canonical, digest
from review import article, corpus_findings, image_path, licensed_cases, licensed_reference, read_json, render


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
        document = render([record], "v10", "v10")
        self.assertNotIn("<script>album</script>", document)
        self.assertIn("&lt;script&gt;album&lt;/script&gt;", document)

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
