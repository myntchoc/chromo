import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from PIL import ImageFont

from bootstrap import discover
from catalog import ingest, specimen_face


def fixture_font(path, *, blank=False, family="Fixture Display"):
    font = FontBuilder(1000, isTTF=True)
    font.setupGlyphOrder([".notdef", "A", "B"])
    font.setupCharacterMap({65: "A", 66: "B"})
    pen = TTGlyphPen(None)
    pen.moveTo((20, 0))
    pen.lineTo((280, 700))
    pen.lineTo((540, 0))
    pen.closePath()
    glyph = TTGlyphPen(None).glyph() if blank else pen.glyph()
    font.setupGlyf({".notdef": TTGlyphPen(None).glyph(), "A": glyph, "B": glyph})
    font.setupHorizontalMetrics({key: (560, 0) for key in [".notdef", "A", "B"]})
    font.setupHorizontalHeader(ascent=800, descent=-200)
    font.setupNameTable({"familyName": family, "styleName": "Regular", "version": "Version 1.0"})
    font.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200, fsType=0)
    font.setupPost()
    font.save(path)


class CatalogTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        fixture_font(self.root / "fixture.ttf")
        (self.root / "OFL.txt").write_text("Synthetic test fixture notice", encoding="utf-8")
        self.source = dict(id="fixture.regular", family_id="fixture", file="fixture.ttf",
                           sha256=hashlib.sha256((self.root / "fixture.ttf").read_bytes()).hexdigest(),
                           adapter="independent", source="https://example.org/font",
                           license="OFL-1.1", notice="OFL.txt", analyze=True, web=True,
                           convert=True, specimen="AB", classification="display")

    def test_discovery_quarantines_a_bad_checksum_and_keeps_the_next_font(self):
        checkout = self.root / "checkout"
        family = checkout / "ofl" / "fixture"
        family.mkdir(parents=True)
        valid = (self.root / "fixture.ttf").read_bytes()
        (family / "Fixture-Regular.ttf").write_bytes(valid)
        damaged = bytearray(valid)
        # The first table record begins at byte 12, followed by its checksum.
        damaged[16] ^= 1
        (family / "Fixture-Bad.ttf").write_bytes(damaged)
        (family / "OFL.txt").write_text("SIL Open Font License, Version 1.1\n", encoding="utf-8")
        (family / "METADATA.pb").write_text('category: "SANS_SERIF"\n', encoding="utf-8")
        self.commit_google_checkout(checkout)
        target = self.root / "discovery"
        entries = discover(checkout, target, [], "google-fonts")
        self.assertEqual([entry["sha256"] for entry in entries], [hashlib.sha256(valid).hexdigest()])
        self.assertEqual(entries[0]["classification"], "sans")
        report = json.loads((target / "google-fonts-discovery.json").read_bytes())
        self.assertIn("bad checksum", report["quarantined"]["ofl/fixture/Fixture-Bad.ttf"])

    def commit_google_checkout(self, checkout):
        for command in (
            ("init", "-q"),
            ("remote", "add", "origin", "https://github.com/google/fonts"),
            ("add", "."),
            ("-c", "user.name=Chromo", "-c", "user.email=chromo@example.org", "commit", "-qm", "Fixture"),
        ):
            subprocess.run(["git", "-C", str(checkout), *command], check=True)

    def test_full_discovery_requires_staged_fonts_and_preserves_reviewed_license_boundaries(self):
        checkout = self.root / "checkout"
        for section, notice, license_title in (
            ("apache", "LICENSE.txt", "Apache License\nVersion 2.0"),
            ("ofl", "OFL.txt", "SIL Open Font License, Version 1.1"),
            ("ufl", "LICENCE.txt", "Ubuntu Font Licence Version 1.0"),
        ):
            family = checkout / section / section
            family.mkdir(parents=True)
            fixture_font(family / "Fixture.ttf", family=section)
            (family / notice).write_text(license_title, encoding="utf-8")
        (checkout / "ufl" / "ufl" / "Fixture.ttf").chmod(0o755)
        self.commit_google_checkout(checkout)
        target = self.root / "discovery"
        entries = discover(checkout, target, [], "google-fonts")
        self.assertEqual(entries, discover(checkout, target, [], "google-fonts"))
        self.assertEqual({entry["license"]: entry["web"] for entry in entries},
                         {"Apache-2.0": False, "OFL-1.1": True, "Ubuntu-font-1.0": False})
        (checkout / "ufl" / "ufl" / "Fixture.ttf").unlink()
        with self.assertRaisesRegex(ValueError, "1 of 3 font files missing"):
            discover(checkout, target, [], "google-fonts")
        rehearsal = discover(checkout, target, [], "google-fonts", allow_sparse=True)
        self.assertEqual(rehearsal, entries[:2])

    def test_ingest_quarantines_a_discovered_face_without_visible_ink(self):
        blank = self.root / "discovered" / "blank.ttf"
        blank.parent.mkdir()
        fixture_font(blank, blank=True)
        entry = dict(self.source, id="fixture.blank", adapter="google-fonts",
                     file="discovered/blank.ttf", sha256=hashlib.sha256(blank.read_bytes()).hexdigest(),
                     source="https://github.com/google/fonts/blob/" + "a" * 40 + "/ofl/fixture/blank.ttf")
        out = self.root / "out"
        registry = ingest([entry, self.source], self.root, out, defer_discovered_delivery=True)
        self.assertEqual(set(registry["fonts"]), {"fixture.regular"})
        report = json.loads((out / "private" / "catalog-quarantine.json").read_bytes())
        self.assertEqual(report["fixture.blank"]["source"], entry["source"])

    def test_ingest_publishes_only_authorized_font_and_reuses_existing_asset(self):
        private = dict(self.source, id="fixture.private", web=False)
        first = ingest([self.source, private], self.root, self.root / "out")
        self.assertEqual(first["fonts"]["fixture.regular"]["coverage"], [[65, 66]])
        self.assertEqual(first["fonts"]["fixture.regular"]["scripts"], ["Latn"])
        self.assertIsNone(first["fonts"]["fixture.private"]["delivery"])
        delivery = first["fonts"]["fixture.regular"]["delivery"]
        asset = self.root / "out" / "delivery" / delivery["file"]
        self.assertEqual(asset.read_bytes()[:4], b"wOF2")
        stamp = asset.stat().st_mtime_ns
        self.assertEqual(ingest([private, self.source], self.root, self.root / "out"), first)
        self.assertEqual(asset.stat().st_mtime_ns, stamp)
        self.assertEqual(len(list((self.root / "out" / "private").glob("*.ttf"))), 1)

    def test_ascii_specimen_explicitly_uses_basic_layout_even_with_raqm(self):
        with patch("catalog.features.check_feature", return_value=True), patch("catalog.ImageFont.truetype") as load:
            specimen_face((self.root / "fixture.ttf").read_bytes(), "AB")
        self.assertEqual(load.call_args.kwargs["layout_engine"], ImageFont.Layout.BASIC)

    def test_rejects_unapproved_source_hash_and_embedding_restriction(self):
        for change in ({"sha256": "0" * 64}, {"web": True, "convert": False},
                       {"adapter": "google-fonts", "source": "https://example.org/font"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                ingest([dict(self.source, **change)], self.root, self.root / "out")
        self.assertFalse((self.root / "out" / "registry.json").exists())

    def test_subset_requires_web_permission_and_keeps_its_own_coverage_and_family(self):
        request = {"family": "Chromo Fixture", "characters": "A"}
        with self.assertRaises(ValueError):
            ingest([dict(self.source, web=False, subset=request)], self.root, self.root / "out")
        entry = ingest([dict(self.source, subset=request)], self.root, self.root / "out")["fonts"]["fixture.regular"]
        self.assertEqual(entry["coverage"], [[65, 66]])
        asset = entry["subset"]
        self.assertEqual(asset["coverage"], [[65, 65]])
        self.assertNotEqual(asset["sha256"], entry["delivery"]["sha256"])
        with TTFont(self.root / "out" / "delivery" / asset["file"]) as font:
            self.assertEqual(font["name"].getDebugName(1), "Chromo Fixture")
            self.assertEqual(set(font.getBestCmap()), {65})

    def test_metadata_only_entry_requires_no_font_bytes(self):
        entry = {key: value for key, value in self.source.items()
                 if key not in {"file", "sha256", "notice", "specimen"}}
        entry.update(analyze=False, web=False, convert=False, family="Unavailable Face", variant="Regular")
        result = ingest([entry], self.root, self.root / "out")
        self.assertIsNone(result["fonts"]["fixture.regular"]["delivery"])
        self.assertIsNone(result["fonts"]["fixture.regular"]["analysis"])


if __name__ == "__main__":
    unittest.main()
