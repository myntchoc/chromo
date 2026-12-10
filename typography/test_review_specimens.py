import tempfile
import unittest
from pathlib import Path

from PIL import Image

from catalog import canonical, digest, ingest
from review_specimens import approved_specimen, specimen_catalogs
from test_catalog import fixture_font


class ReviewSpecimensTest(unittest.TestCase):
    def test_only_renders_hash_verified_fonts_with_reviewed_delivery(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source"
            source.mkdir()
            font_path = source / "fixture.ttf"
            fixture_font(font_path)
            (source / "OFL.txt").write_text("Synthetic fixture notice for the review test.", encoding="utf-8")
            font = dict(id="fixture.regular", family_id="fixture", file=font_path.name,
                        sha256=digest(font_path.read_bytes()), adapter="independent",
                        source="https://example.org/font", license="OFL-1.1", notice="OFL.txt",
                        analyze=True, web=True, convert=True, specimen="AB")
            registry = root / "registry"
            review_root = root / "review"
            review_root.mkdir()
            catalog = ingest([font, dict(font, id="fixture.private", web=False)], source, registry)
            approved = specimen_catalogs([registry])[catalog["version"]]
            candidate = {"fontId": "fixture.regular", "axes": {}}
            specimen = approved_specimen(review_root, approved, "AB", candidate)
            with Image.open(specimen) as image:
                self.assertEqual(image.format, "PNG")
                self.assertGreater(len(image.getcolors()), 1)
            self.assertIsNone(approved_specimen(review_root, approved, "AB", dict(candidate, fontId="fixture.private")))
            self.assertIsNone(approved_specimen(review_root, approved, "AC", candidate))
            asset = registry / "private" / catalog["fonts"]["fixture.regular"]["analysis"]["file"]
            asset.write_bytes(b"forged")
            with self.assertRaisesRegex(ValueError, "font source hash"):
                approved_specimen(review_root, approved, "AB", candidate)
            changed = dict(catalog, version="a" * 64)
            (registry / "registry.json").write_bytes(canonical(changed))
            with self.assertRaisesRegex(ValueError, "catalog hash"):
                specimen_catalogs([registry])
