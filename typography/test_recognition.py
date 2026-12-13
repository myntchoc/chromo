from statistics import median
from time import monotonic
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image, ImageDraw

from catalog import digest
from lettering import normalize
from recognize import DetectedLine, approved_artwork, compatible_fonts, detect_lines, index_catalog, ocr_line, parse_ocr_lines, role_of, select_match, shortlist_candidates, specimen_text, split_shared_credit, title_fragments


class RecognitionTest(unittest.TestCase):
    def test_cold_index_uses_new_descriptors_before_cache_is_visible(self):
        font = {"analysis": {"specimen": "sample.png", "text": "ABC"}, "license": {"analysis": True},
                "sourceHash": "a" * 64, "coverage": []}
        registry = {"version": "catalog", "fonts": {"example": font}}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            private = root / "private"
            private.mkdir()
            Image.new("L", (24, 24), 255).save(private / "sample.png")
            read_bytes = Path.read_bytes

            def cache_still_missing(path):
                if path.name.endswith(".features.json"):
                    raise FileNotFoundError(path)
                return read_bytes(path)

            with patch.object(Path, "read_bytes", cache_still_missing):
                cold = index_catalog(root, registry)
            self.assertEqual(index_catalog(root, registry), cold)
            self.assertEqual(len(list(private.glob("*.features.json"))), 1)
            self.assertIn("general", cold["example"])

    def test_ranking_disables_non_ascii_specimens_without_raqm(self):
        font = {"scripts": ["Latn"], "coverage": [[65, 255]]}
        vector = {"general": [0.2]}
        fonts, index = {"example": font}, {"example": vector}
        with patch("recognize.features.check_feature", return_value=False):
            self.assertEqual(list(compatible_fonts(fonts, index, "AV")), [("example", font, vector)])
            self.assertEqual(list(compatible_fonts(fonts, index, "ÉTÉ")), [])
        with patch("recognize.features.check_feature", return_value=True):
            self.assertEqual(list(compatible_fonts(fonts, index, "ÉTÉ")), [("example", font, vector)])

    def test_shortlist_limits_family_variants_and_keeps_distance_order(self):
        nearest_family = [(variant / 1000, f"family-a.{variant}", {"familyId": "family-a"}) for variant in range(30)]
        other_families = [(1 + family, f"family-{family}.regular", {"familyId": f"family-{family}"})
                          for family in range(30)]
        selected = shortlist_candidates(reversed([*nearest_family, *other_families]))
        self.assertEqual(selected, nearest_family[:2] + other_families[:22])

    def test_faint_title_on_gradient_has_original_bounds(self):
        from PIL import ImageDraw, ImageFont
        from recognize import observed_mask

        image = Image.new("L", (640, 420))
        image.putdata([int(86 + .16 * x + .06 * y) for y in range(420) for x in range(640)])
        mask = Image.new("L", image.size)
        title = "DUSK OVER WATER"
        ImageDraw.Draw(mask).text((85, 225), title, font=ImageFont.load_default(size=35), fill=255)
        blank = image.convert("RGB")
        image.paste(image.point(lambda value: value + 4), mask=mask)
        source = image.convert("RGB")
        original_pixels = source.tobytes()
        lines = detect_lines(source, "eng", title, "Fixture Artist")
        [recovery] = [line for line in lines if getattr(line, "association", None) == "contrast-recovery"]
        self.assertIs(recovery.normalized, source)
        self.assertEqual(recovery.normalized.tobytes(), original_pixels)
        self.assertIsNone(observed_mask(recovery.normalized, recovery.rect))
        self.assertEqual(recovery.text, title)
        self.assertEqual(recovery.orientation, 0)
        self.assertGreaterEqual(recovery.confidence, .90)
        self.assertLess(abs(recovery.rect[0] - mask.getbbox()[0]), 5)
        self.assertLess(abs(recovery.rect[3] - mask.getbbox()[3]), 5)
        self.assertFalse(any(role_of(line.text, title, "Fixture Artist") == "album-title"
                             for line in detect_lines(blank, "eng", title, "Fixture Artist")))

    def test_deskew_timeouts_leave_one_bounded_contrast_attempt(self):
        from subprocess import TimeoutExpired

        image = Image.new("RGB", (300, 300), "white")
        image.putpixel((100, 100), (0, 0, 0))
        enhanced = image.convert("L")
        elapsed = 0.0

        def ocr(frame, languages, segmentation=11, timeout=20):
            nonlocal elapsed
            if timeout == 20:
                elapsed += 11
                return []
            elapsed += timeout
            if frame is enhanced:
                return [ocr_line([("TITLE", 96, (30, 50, 115, 74))])]
            raise TimeoutExpired("tesseract", timeout)

        with (patch("recognize.time.monotonic", side_effect=lambda: elapsed),
              patch("recognize.tesseract", side_effect=ocr),
              patch("recognize.flat_lettering_regions", return_value=[(20, 20, 120, 50), (30, 100, 130, 130)]),
              patch("recognize.local_contrast", return_value=enhanced)):
            [recovery] = detect_lines(image, "eng", "Title", "Fixture Artist")
        self.assertEqual(recovery.association, "contrast-recovery")
        self.assertEqual(elapsed, 32)

    def test_sharpening_recovers_one_exact_title_with_original_geometry(self):
        image = Image.new("RGB", (300, 300), "#aaaaaa")
        ImageDraw.Draw(image).rectangle((40, 55, 100, 70), fill="#666666")
        gray_pixels = image.convert("L").tobytes()
        imperfect = ocr_line([("NORTHLING", 93, (30, 50, 140, 74))])
        correct = ocr_line([("NORTHLINE", 91, (30, 50, 140, 74))])
        duplicate = ocr_line([("NORTHLINE", 93, (30, 150, 140, 174))])
        weak = ocr_line([("NORTHLINE", 89, (30, 50, 140, 74))])
        weaker_duplicate = ocr_line([("NORTHLINE", 89, (30, 150, 140, 174))])
        for reads, expected in (([correct], True), ([correct, duplicate], False), ([correct, weaker_duplicate], False),
                                ([imperfect], False), ([weak], False)):
            with self.subTest(reads=reads):
                def retry(frame, *_args):
                    if frame.mode != "L":
                        return []
                    self.assertNotEqual(frame.tobytes(), gray_pixels)
                    self.assertEqual(frame.size, image.size)
                    return reads

                with (patch("recognize.tesseract", return_value=[imperfect]),
                      patch("recognize.retry_lines", return_value=[]),
                      patch("recognize.local_contrast", return_value=None),
                      patch("recognize.recover_title_stripe", return_value=None),
                      patch("recognize.bounded_ocr", side_effect=retry)):
                    lines = detect_lines(image, "eng", "Northline", "Fixture Artist")
                recovered = [line for line in lines if line.association == "sharpening-recovery"]
                self.assertEqual(len(recovered), int(expected))
                if recovered:
                    self.assertIs(recovered[0].normalized, image)
                    self.assertEqual(recovered[0].rect, [30, 50, 140, 74])
                    self.assertEqual(recovered[0].text, "NORTHLINE")

    def test_stripe_read_projects_the_title_back_to_source_pixels(self):
        from recognize import recover_title_stripe

        image = Image.new("RGB", (400, 500), "white")
        read = ocr_line([("NORTHLINE", 94, (90, 120, 300, 180))])
        with patch("recognize.bounded_ocr", side_effect=[[], [], [read]]):
            line = recover_title_stripe(image, "eng", monotonic() + 5, "Northline", "Fixture Artist")
        self.assertIsNotNone(line)
        self.assertIs(line.normalized, image)
        self.assertEqual(line.rect, [30, 185, 100, 205])
        self.assertEqual(line.association, "stripe-recovery")

    def test_shared_credit_line_recovers_title_and_artist_word_bounds(self):
        header = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext"
        rows = [
            "5\t1\t1\t1\t1\t1\t20\t90\t70\t30\t98\tFIXTURE",
            "5\t1\t1\t1\t1\t2\t99\t90\t64\t30\t97\tARTIST",
            "5\t1\t1\t1\t1\t3\t165\t90\t60\t30\t96\tFIELD",
            "5\t1\t1\t1\t1\t4\t233\t90\t55\t30\t95\tNOTES",
        ]
        image = Image.new("RGB", (320, 200), "white")
        reading = parse_ocr_lines("\n".join([header, *rows]), image.size)
        with patch("recognize.tesseract", return_value=reading), patch("recognize.estimated_rotation", return_value=0):
            lines = detect_lines(image, "eng", "Field Notes", "Fixture Artist")
        self.assertEqual([(line.text, line.rect, line.association) for line in lines], [
            ("FIXTURE ARTIST", [20, 90, 163, 120], "shared-ocr-line"),
            ("FIELD NOTES", [165, 90, 288, 120], "shared-ocr-line"),
        ])
        self.assertAlmostEqual(lines[1].confidence, .955)

    def test_shared_credit_requires_complete_distinct_roles_and_separate_boxes(self):
        title = ("TITLE", 98, (20, 20, 96, 50))
        delimiter = ("|", 91, (99, 20, 102, 50))
        artist = ("ARTIST", 96, (104, 20, 170, 50))
        groups = split_shared_credit(ocr_line([title, delimiter, artist]), "Title", "Artist")
        self.assertEqual([(item["text"], item["rect"]) for item in groups],
                         [("TITLE", [20, 20, 96, 50]), ("ARTIST", [104, 20, 170, 50])])
        for queue, album, performer in (
            ([title, ("OTHER", 90, (98, 20, 140, 50)), artist], "Title", "Artist"),
            ([title, ("ARTIST", 99, (92, 20, 170, 50))], "Title", "Artist"),
            ([title, ("ARTIST", 99, (104, 60, 170, 89))], "Title", "Artist"),
            ([title, ("ARTIST", 79, artist[2])], "Title", "Artist"),
            ([title, title], "Title", "Title"),
        ):
            with self.subTest(queue=queue):
                self.assertEqual(split_shared_credit(ocr_line(queue), album, performer), ())
        repeated = [("NIGHT", 99, (x, 20, x + 40, 50)) for x in (20, 65, 110)]
        self.assertEqual(split_shared_credit(ocr_line(repeated), "Night Night", "Night"), ())

    def test_shared_credit_keeps_both_roles_at_the_region_limit(self):
        image = Image.new("RGB", (320, 400), "white")
        rows = [ocr_line([(f"Detail {i}", 99, (20, i * 20, 100, i * 20 + 15))]) for i in range(11)]
        rows.append(ocr_line([("ARTIST", 97, (30, 340, 110, 370)), ("TITLE", 97, (118, 340, 230, 370))]))
        with patch("recognize.tesseract", return_value=rows), patch("recognize.estimated_rotation", return_value=0):
            detected = detect_lines(image, "eng", "Title", "Artist")
        self.assertEqual(len(detected), 12)
        self.assertEqual({line.text for line in detected if line.association}, {"TITLE", "ARTIST"})

    def test_retry_crop_keeps_shared_credit_boxes_in_artwork_coordinates(self):
        from recognize import retry_lines

        image = Image.new("RGB", (320, 200), "white")
        cropped = ocr_line([("ARTIST", 97, (12, 14, 66, 34)), ("TITLE", 98, (70, 14, 120, 34))])
        with (patch("recognize.flat_lettering_regions", return_value=[(56, 90, 220, 120)]),
              patch("recognize.bounded_ocr", side_effect=[[], [cropped]])):
            [row] = retry_lines(image, "eng", 10)
        groups = split_shared_credit(row, "Title", "Artist")
        self.assertEqual([item["rect"] for item in groups], [[58, 94, 112, 114], [116, 94, 166, 114]])

    def test_shared_credit_mask_excludes_adjacent_artist_ink(self):
        from PIL import ImageDraw
        from recognize import observed_mask

        image = Image.new("RGB", (130, 70), "white")
        draw = ImageDraw.Draw(image)
        draw.rectangle((20, 22, 33, 41), fill="black")
        draw.rectangle((50, 22, 59, 41), fill="black")
        draw.rectangle((61, 22, 68, 41), fill="black")
        bounds = [20, 22, 60, 42]
        regular = observed_mask(image, bounds)
        shared = observed_mask(image, bounds, tight_horizontal=True)
        self.assertEqual(regular.size, (42, 20))
        self.assertEqual(shared.size, (40, 20))
        self.assertEqual(shared.getpixel((39, 0)), 255)

    def test_split_title_requires_a_single_ordered_reading(self):
        image = Image.new("RGB", (300, 300))
        first = DetectedLine("THE WINTER", .94, [48, 15, 242, 45], image)
        last = DetectedLine("GARDEN LIGHTS", .96, [38, 245, 261, 277], image)
        repeat = DetectedLine(last.text, .90, [39, 246, 262, 278], image)
        artist = DetectedLine("FIXTURE ARTIST", .99, [92, 100, 211, 119], image)
        title = "The Winter Garden Lights"
        self.assertEqual(title_fragments([last, first, repeat, artist], title, artist.text), {0, 1})
        wrong_order = DetectedLine(last.text, .97, [38, 0, 261, 12], image)
        self.assertEqual(title_fragments([first, wrong_order], title, artist.text), set())
        self.assertEqual(title_fragments([first, last], title, first.text), set())
        duplicate_heading = DetectedLine(first.text, .93, [48, 65, 242, 95], image)
        self.assertEqual(title_fragments([first, last, duplicate_heading], title, artist.text), set())
        other_frame = DetectedLine(last.text, .96, last.rect, image.copy())
        self.assertEqual(title_fragments([first, other_frame], title, artist.text), set())
        weak_full = DetectedLine(title, .25, [25, 123, 278, 156], image)
        self.assertEqual(title_fragments([first, last, weak_full], title, artist.text), {0, 1})
        self.assertEqual(title_fragments([first, last], "The WinterGarden Lights", artist.text), set())

    def test_rotation_recovery_retains_aligned_title_fragments(self):
        image = Image.new("RGB", (300, 300))
        image.putpixel((50, 50), (255, 255, 255))
        rows = [{"text": "FIELD NOTES", "ocrConfidence": .95, "rect": [30, 30, 290, 65]},
                {"text": "AT DAWN", "ocrConfidence": .94, "rect": [64, 230, 244, 260]}]
        with (patch("recognize.tesseract", return_value=[]),
              patch("recognize.retry_lines", return_value=[]),
              patch("recognize.bounded_ocr", side_effect=[rows] + [[]] * 6)):
            lines = detect_lines(image, "eng", "Field Notes at Dawn", "Fixture Artist")
        self.assertEqual(title_fragments(lines, "Field Notes at Dawn", "Fixture Artist"), {0, 1})
        self.assertTrue(all(line.orientation == 15 for line in lines))

    def test_fragment_evidence_keeps_ocr_text_and_skips_font_matching(self):
        from recognize import analyze

        image = Image.new("RGB", (300, 300))
        lines = [DetectedLine("FIELD NOTES", .95, [30, 20, 270, 55], image),
                 DetectedLine("AT DAWN", .94, [58, 230, 244, 260], image)]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "registry.json").write_text('{"version":"fixture","fonts":{}}')
            with (patch("recognize.approved_artwork", return_value=image),
                  patch("recognize.detect_lines", return_value=lines),
                  patch("recognize.rank_candidates") as rank):
                result = analyze({"sha256": "fixture"}, root, root, "Field Notes at Dawn", "Fixture Artist")
            self.assertEqual([entry["text"] for entry in result["regions"]], ["FIELD NOTES", "AT DAWN"])
            self.assertTrue(all(entry["role"] == "album-title" and entry["association"] == "title-fragment"
                                and entry["match"] is None and not entry["candidates"] for entry in result["regions"]))
            rank.assert_not_called()

    def test_secondary_ocr_requires_one_exact_title_and_leaves_identity_unverified(self):
        from recognize import analyze

        image = Image.new("RGB", (300, 300))
        bounds = [30, 20, 270, 55]
        title_read = ("REVIEWED TITLE", .98, bounds)
        rival_read = ("ANOTHER TITLE", .99, bounds)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "registry.json").write_text('{"version":"fixture","fonts":{}}')
            with (patch.dict("os.environ", {"TYPOGRAPHY_TESSDATA_DIR": "fixture"}),
                  patch("recognize.approved_artwork", return_value=image),
                  patch("recognize.detect_lines", return_value=[]) as primary,
                  patch("recognize.read_secondary_regions", return_value=[rival_read, title_read]) as secondary,
                  patch("recognize.observed_mask", return_value=Image.new("L", (120, 24), 255)),
                  patch("recognize.rank_candidates", return_value=[]),
                  patch("recognize.select_match", return_value="fixture.regular") as match):
                result = analyze({"sha256": "fixture"}, root, root, "Reviewed Title", "Fixture Artist")
                [region] = result["regions"]
                self.assertEqual(region["association"], "secondary-ocr")
                self.assertEqual(region["text"], "REVIEWED TITLE")
                self.assertIsNone(region["match"])
                match.assert_not_called()

                secondary.return_value = [title_read, title_read]
                ambiguous = analyze({"sha256": "fixture"}, root, root, "Reviewed Title", "Fixture Artist")
                self.assertEqual(ambiguous["regions"], [])

                secondary.reset_mock()
                match.return_value = None
                primary.return_value = [DetectedLine("REVIEWED TITLE", .98, bounds, image)]
                original = analyze({"sha256": "fixture"}, root, root, "Reviewed Title", "Fixture Artist")
                self.assertEqual(original["regions"][0]["text"], "REVIEWED TITLE")
                secondary.assert_not_called()

                weak = DetectedLine("REVIEWED TITLE", .58, bounds, image)
                primary.return_value = [weak]
                secondary.return_value = [rival_read, title_read]
                recovered = analyze({"sha256": "fixture"}, root, root, "Reviewed Title", "Fixture Artist")
                [region] = recovered["regions"]
                self.assertEqual(region["association"], "secondary-ocr")
                self.assertEqual(region["ocrConfidence"], .98)
                self.assertIsNone(region["match"])

                secondary.return_value = [rival_read]
                unsupported = analyze({"sha256": "fixture"}, root, root, "Reviewed Title", "Fixture Artist")
                [region] = unsupported["regions"]
                self.assertEqual(region["ocrConfidence"], .58)
                self.assertFalse(region["candidates"])

    def test_secondary_fragments_use_recovered_bounds_without_guessing_one_font(self):
        from recognize import analyze

        image = Image.new("RGB", (300, 300))
        readings = [
            [],
            [("FIELD NOTES", .97, [72, 108, 443, 216]), ("AT DAWN", .98, [540, 108, 972, 216])],
        ]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "registry.json").write_text('{"version":"fixture","fonts":{}}')
            with (patch.dict("os.environ", {"TYPOGRAPHY_TESSDATA_DIR": "fixture"}),
                  patch("recognize.approved_artwork", return_value=image),
                  patch("recognize.detect_lines", return_value=[]),
                  patch("recognize.read_secondary_regions", side_effect=readings),
                  patch("recognize.rank_candidates") as rank):
                result = analyze({"sha256": "fixture"}, root, root, "Field Notes at Dawn", "Fixture Artist")
        regions = {region["text"]: region for region in result["regions"]}
        self.assertEqual(set(regions), {"FIELD NOTES", "AT DAWN"})
        self.assertEqual(regions["AT DAWN"]["bounds"], [0.5, 0.1, 0.9, 0.2])
        for region in regions.values():
            self.assertEqual(region["role"], "album-title")
            self.assertEqual(region["association"], "secondary-ocr")
            self.assertEqual(region["classification"], "unresolved-lettering")
            self.assertIsNone(region["match"])
        rank.assert_not_called()

    def test_secondary_layout_keeps_exact_bilingual_reads_and_rejects_competing_boxes(self):
        image = Image.new("RGB", (300, 300))
        upper = DetectedLine("Afternoon Light", .99, [50, 25, 250, 78], image)
        lower = DetectedLine("Golau Prynhawn", .99, [45, 74, 245, 130], image)
        title = "Golau Prynhawn / Afternoon Light"
        self.assertEqual(title_fragments([upper, lower], title, "Fixture Artist", secondary=True), {0, 1})
        self.assertEqual(title_fragments([upper, lower], title, upper.text, secondary=True), set())
        duplicate = DetectedLine(lower.text, .98, [45, 170, 245, 223], image)
        self.assertEqual(title_fragments([upper, lower, duplicate], title, "Fixture Artist", secondary=True), set())

    def test_artist_scoped_analysis_keeps_artist_font_evidence_without_title_regions(self):
        from recognize import analyze

        image = Image.new("RGB", (300, 300))
        lines = [DetectedLine("REVIEWED TITLE", .99, [30, 20, 270, 55], image),
                 DetectedLine("FIXTURE ARTIST", .99, [30, 230, 270, 260], image)]
        candidate = {"fontId": "fixture.regular", "familyId": "fixture", "similarity": .99,
                     "retrievalRank": 1, "axes": {}, "joinedRun": 0}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "registry.json").write_text('{"version":"fixture","fonts":{}}')
            with (patch("recognize.approved_artwork", return_value=image),
                  patch("recognize.detect_lines", return_value=lines),
                  patch("recognize.observed_mask", return_value=Image.new("L", (120, 24), 255)),
                  patch("recognize.longest_joined_run", return_value=1),
                  patch("recognize.rank_candidates", return_value=[candidate]),
                  patch("recognize.select_match", return_value="fixture.regular")):
                result = analyze({"sha256": "fixture"}, root, root, "Reviewed Title", "Fixture Artist",
                                 roles=("artist-name",))

        self.assertEqual([region["role"] for region in result["regions"]], ["artist-name"])
        self.assertEqual(result["regions"][0]["text"], "FIXTURE ARTIST")
        self.assertEqual(result["regions"][0]["match"], "fixture.regular")
        self.assertEqual(result["regions"][0]["candidates"], [candidate])

    def test_local_retry_requires_source_grounding_and_a_unique_title_pair(self):
        image = Image.new("RGB", (400, 397), "#aaaaaa")
        anchor = ocr_line([("MEMORIES", 94, (261, 347, 379, 369))])
        weak = ocr_line([("THOUGHTS", 38, (244, 323, 358, 352))])
        same_weak_region = ocr_line([("Thoughts", 42, (245, 324, 359, 353))])
        other_weak_region = ocr_line([("Thoughts", 65, (220, 322, 300, 345))])
        strong = ocr_line([("Thoughts", 96, (81, 12, 432, 78))])
        duplicate = ocr_line([("Thoughts", 85, (80, 45, 430, 80))])
        overlap = ocr_line([("Thoughts", 96, (81, 65, 432, 118))])
        for upright, crop, expected_passes, expected in (
            ([anchor, weak], [strong], 1, True),
            ([anchor, weak, same_weak_region], [strong], 1, True),
            ([anchor, weak, other_weak_region], [strong], 0, False),
            ([anchor], [strong], 0, False),
            ([anchor, weak], [strong, duplicate], 1, False),
            ([anchor, weak], [overlap], 1, False),
        ):
            with self.subTest(upright=upright, crop=crop):
                crop_frames = []

                def retry(frame, _languages, _deadline, segmentation=11):
                    if segmentation == 6:
                        crop_frames.append(frame.size)
                        return crop
                    return []

                with (patch("recognize.tesseract", return_value=upright),
                      patch("recognize.retry_lines", return_value=[]),
                      patch("recognize.bounded_ocr", side_effect=retry)):
                    lines = detect_lines(image, "eng", "Thoughts & Memories", "Fixture Artist")
                self.assertEqual(crop_frames, [(549, 216)] * expected_passes)
                fragments = title_fragments(lines, "Thoughts & Memories", "Fixture Artist")
                if expected:
                    self.assertEqual(fragments, {0, 1})
                    self.assertEqual(lines[0].association, "title-fragment-crop")
                    self.assertEqual(lines[0].rect, [244, 323, 361, 345])
                    self.assertIs(lines[0].normalized, image)
                else:
                    self.assertFalse(fragments)

    def test_role_resolution_excludes_artist_wordmarks_and_ambiguous_metadata(self):
        self.assertEqual(role_of("FIXTURE ARTIST", "Field Notes", "Fixture Artist"), "artist-name")
        self.assertEqual(role_of("共同", "共同", "共同"), "ambiguous")
        self.assertEqual(role_of("FieLD   NOTES", "Field Notes", "Fixture Artist"), "album-title")

    def test_specimen_recovers_verified_spacing_and_keeps_ocr_evidence(self):
        self.assertEqual(specimen_text("แส ง ย า ม เช ้ า", "แสงยามเช้า", ["Thai"]), "แสงยามเช้า")
        self.assertEqual(specimen_text("朝 の 光 Aurora", "朝の光 Aurora", ["Hani", "Hira", "Latn"]), "朝の光 Aurora")
        self.assertEqual(specimen_text("ضوء الصباح \u200eDawn\u200f", "ضوء الصباح Dawn", ["Arab", "Latn"]), "ضوء الصباح Dawn")
        self.assertEqual(specimen_text("朝 の 光 AURORA", "朝の光 Aurora", ["Hani", "Hira", "Latn"]), "朝 の 光 AURORA")
        self.assertEqual(specimen_text("SIG NAL ROOM", "Signal Room", ["Latn"]), "SIG NAL ROOM")
        self.assertEqual(specimen_text("朝 の 光 Now here", "朝の光 Nowhere", ["Hani", "Hira", "Latn"]), "朝 の 光 Now here")
        self.assertEqual(specimen_text("朝 の 光!", "朝の光", ["Hani", "Hira"]), "朝 の 光!")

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
            youtube = dict(grant, source="youtube-music", evidence="https://music.youtube.com/browse/MPREfixture",
                           publishEvidence=False, remote={"license": None, "source": "https://music.youtube.com/browse/MPREfixture"},
                           sha256=digest(asset.read_bytes()))
            self.assertEqual(approved_artwork(youtube, root).size, (16, 16))
            with self.assertRaises(PermissionError):
                approved_artwork(dict(youtube, publishEvidence=True), root)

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


class GeometryTest(unittest.TestCase):
    def test_rotated_title_has_original_artwork_bounds(self):
        from PIL import ImageDraw, ImageFont
        from recognize import detect_lines, original_bounds

        image = Image.new("RGB", (480, 320), "white")
        draw = ImageDraw.Draw(image)
        draw.text((85, 130), "SIGNAL ROOM", font=ImageFont.load_default(size=41), fill="black")
        rotated = image.rotate(15, fillcolor="white", resample=Image.Resampling.BICUBIC)
        lines = detect_lines(rotated, "eng", "Signal Room", "Fixture Artist")
        title = next(line for line in lines if role_of(line.text, "Signal Room", "Fixture Artist") == "album-title")
        self.assertGreater(title.orientation, 5)
        self.assertLess(title.orientation, 25)
        bounds = original_bounds(title, rotated.size)
        self.assertLess(bounds[0], .29)
        self.assertGreater(bounds[2], .70)
        self.assertGreater(bounds[3] - bounds[1], .15)

    def test_connected_latin_display_letters_have_explicit_evidence(self):
        from PIL import ImageDraw
        from recognize import longest_joined_run

        ink = Image.new("L", (140, 24))
        draw = ImageDraw.Draw(ink)
        for x in range(0, 140, 20):
            draw.rectangle((x, 0, x + 12, 22), fill=255)
        self.assertLess(longest_joined_run(ink), 1)
        draw.line((1, 15, 132, 15), fill=255, width=3)
        self.assertGreater(longest_joined_run(ink), 4)

    def test_overlapping_horizontal_projections_do_not_count_as_joined_ink(self):
        from PIL import ImageDraw
        from recognize import longest_joined_run

        ink = Image.new("L", (120, 30))
        draw = ImageDraw.Draw(ink)
        draw.rectangle((0, 0, 64, 9), fill=255)
        draw.rectangle((59, 20, 119, 29), fill=255)
        self.assertAlmostEqual(longest_joined_run(ink), 65 / 30)

    def test_rotated_artist_remains_distinct_from_album_title(self):
        from PIL import ImageDraw, ImageFont
        from recognize import detect_lines

        image = Image.new("RGB", (480, 320), "white")
        ImageDraw.Draw(image).text((80, 135), "SIGNAL ROOM", font=ImageFont.load_default(size=40), fill="black")
        rotated = image.rotate(-30, fillcolor="white", resample=Image.Resampling.BICUBIC)
        lines = detect_lines(rotated, "eng", "West Wind", "Signal Room")
        self.assertTrue(any(role_of(line.text, "West Wind", "Signal Room") == "artist-name"
                            and line.orientation == -30 for line in lines))
        self.assertFalse(any(role_of(line.text, "West Wind", "Signal Room") == "album-title" for line in lines))

    def test_ocr_excludes_border_rules_but_retains_title_punctuation(self):
        from recognize import parse_ocr_lines

        header = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext"
        rows = [
            "5\t1\t1\t1\t1\t1\t2\t0\t3\t80\t95\t|",
            "5\t1\t1\t1\t1\t2\t30\t16\t235\t48\t96\tMORNING",
            "5\t1\t1\t1\t1\t3\t270\t13\t4\t52\t93\t|",
            "5\t1\t1\t1\t1\t4\t280\t16\t165\t48\t96\tLIGHT",
            "5\t1\t1\t1\t1\t5\t470\t0\t3\t80\t95\t|",
        ]
        [line] = parse_ocr_lines("\n".join([header, *rows]), (500, 81))
        self.assertEqual(line["text"], "MORNING | LIGHT")
        self.assertEqual(line["rect"], [30, 13, 445, 65])

    def test_perspective_normalization_requires_consistent_glyph_edges(self):
        from PIL import ImageDraw
        from evaluate_perspective import project
        from recognize import normalize_perspective

        mask = Image.new("L", (310, 60))
        draw = ImageDraw.Draw(mask)
        for x in range(0, 310, 39):
            draw.rectangle((x, 0, x + 18, 59), fill=255)
        self.assertIsNone(normalize_perspective(mask))
        projected = project(mask, .65)
        result = normalize_perspective(projected.crop(projected.getbbox()))
        self.assertIsNotNone(result)
        corrected, geometry = result
        self.assertAlmostEqual(geometry["rightHeightRatio"], .65, delta=.08)
        self.assertGreaterEqual(geometry["supportingGlyphs"], 6)
        left = corrected.crop((0, 0, corrected.width // 4, corrected.height)).getbbox()
        right = corrected.crop((corrected.width * 3 // 4, 0, corrected.width, corrected.height)).getbbox()
        self.assertLessEqual(abs((left[3] - left[1]) - (right[3] - right[1])), 4)

    def test_perspective_normalization_rejects_irregular_decorative_extents(self):
        from PIL import ImageDraw
        from recognize import normalize_perspective

        mask = Image.new("L", (310, 75))
        draw = ImageDraw.Draw(mask)
        for x, height in enumerate((15, 60, 20, 53, 15, 47, 20, 33)):
            draw.rectangle((x * 38, 30 - height // 2, x * 38 + 14, 30 + height // 2), fill=255)
        self.assertIsNone(normalize_perspective(mask))

    def test_perspective_normalization_preserves_ink_outside_the_fitted_envelopes(self):
        from PIL import ImageDraw
        from evaluate_perspective import project
        from recognize import glyph_bands, normalize_perspective

        mask = Image.new("L", (340, 94))
        draw = ImageDraw.Draw(mask)
        for x in range(0, 340, 38):
            draw.rectangle((x, 24, x + 18, 83), fill=255)
        draw.rectangle((77, 2, 91, 16), fill=255)
        projected = project(mask, .65)
        result = normalize_perspective(projected.crop(projected.getbbox()))
        self.assertIsNotNone(result)
        corrected, _ = result
        caps = [top for _, top, _ in glyph_bands(corrected)]
        self.assertGreater(median(caps) - min(caps), 14)
