import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from catalog import digest
from lettering import normalize
from recognize import approved_artwork, role_of, select_match


class RecognitionTest(unittest.TestCase):
    def test_role_resolution_excludes_artist_wordmarks_and_ambiguous_metadata(self):
        self.assertEqual(role_of("FIXTURE ARTIST", "Field Notes", "Fixture Artist"), "artist-name")
        self.assertEqual(role_of("共同", "共同", "共同"), "ambiguous")
        self.assertEqual(role_of("FieLD   NOTES", "Field Notes", "Fixture Artist"), "album-title")

    def test_rejects_ambiguous_or_dissimilar_results(self):
        first = {"fontId": "a.regular", "familyId": "a", "similarity": .95}
        duplicate = {"fontId": "a.light", "familyId": "a", "similarity": .94}
        runner_up = {"fontId": "b.regular", "familyId": "b", "similarity": .83}
        self.assertEqual(select_match([first, duplicate, runner_up]), first["fontId"])
        self.assertIsNone(select_match([first, dict(runner_up, similarity=.91)]))
        self.assertIsNone(select_match([dict(first, similarity=.83), dict(runner_up, similarity=.62)]))
        self.assertIsNone(select_match([first, duplicate]))

    def test_restricted_provenance_cannot_open_a_file(self):
        for record in ({"source": "spotify", "analyze": True, "evidence": "fixture"},
                       {"source": "owned", "analyze": False, "evidence": "fixture"},
                       {"source": "owned", "analyze": True}):
            with self.subTest(record=record), patch("recognize.read_local") as read:
                with self.assertRaises(PermissionError):
                    approved_artwork(record, Path("/"))
                read.assert_not_called()

    def test_requires_the_exact_granted_artwork(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            asset = root / "cover.png"
            Image.new("RGB", (16, 16), "navy").save(asset)
            grant = {"source": "owned", "analyze": True, "file": asset.name, "evidence": "Original fixture"}
            with self.assertRaises(PermissionError):
                approved_artwork(dict(grant, sha256="0" * 64), root)
            image = approved_artwork(dict(grant, sha256=digest(asset.read_bytes())), root)
            self.assertEqual(image.size, (16, 16))

    def test_static_outline_and_transparent_raster_boundary(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            asset = root / "mark.svg"
            target = root / "approved"
            prefix = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 20">'
            valid = prefix + b'<path fill="#fff" d="M0 0 L50 20 L60 0 Z"/></svg>'
            asset.write_bytes(valid)
            self.assertEqual(normalize(asset, digest(valid), target)["contentType"], "image/svg+xml")
            invalid = prefix + b'<image href="https://example.org/external.png"/></svg>'
            asset.write_bytes(invalid)
            with self.assertRaises(ValueError):
                normalize(asset, digest(invalid), target)
            rgba = Image.new("RGBA", (30, 20))
            rgba.putpixel((5, 5), (10, 20, 30, 255))
            asset = root / "mark.png"
            rgba.save(asset)
            self.assertEqual(normalize(asset, digest(asset.read_bytes()), target)["contentType"], "image/png")
