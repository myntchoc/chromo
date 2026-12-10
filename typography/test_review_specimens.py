import tempfile
import unittest
from pathlib import Path

from PIL import Image

from catalog import canonical, digest, ingest
from review_specimens import approved_specimen, player_specimens, specimen_catalogs
from test_catalog import fixture_font


class ReviewSpecimensTest(unittest.TestCase):
    def test_player_specimens_crop_only_the_recorded_title_pixels(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "masked-capture.png"
            capture = Image.new("RGB", (40, 20), "black")
            capture.paste("white", (10, 5, 30, 15))
            capture.save(source)
            crops = player_specimens(root, source, {"album": [10, 5, 30, 15], "track": None})
            self.assertEqual(list(crops), ["album"])
            path, size = crops["album"]
            self.assertEqual(size, (20, 10))
            with Image.open(path) as crop:
                self.assertEqual(crop.tobytes(), capture.crop((10, 5, 30, 15)).tobytes())
            with self.assertRaisesRegex(ValueError, "outside its capture"):
                player_specimens(root, source, {"album": [-1, 5, 30, 15]})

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
