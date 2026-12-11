import unittest

from PIL import Image, ImageDraw

from lettering_style import NEUTRAL_AXES, fit_style, glyph_run, run_width, stroke


def cap_mask(positions):
    image = Image.new("L", (positions[-1] + 18, 40))
    draw = ImageDraw.Draw(image)
    for left in positions:
        draw.rectangle((left, 0, left + 3, 39), fill=255)
        draw.rectangle((left + 14, 0, left + 17, 39), fill=255)
        draw.rectangle((left, 18, left + 17, 21), fill=255)
    return image


class LetteringStyleTest(unittest.TestCase):
    def test_spacing_uses_letter_gaps_without_counting_word_spaces(self):
        text = "HH HH HH"
        normal = cap_mask((0, 22, 62, 84, 124, 146))
        tracked = cap_mask((0, 26, 74, 100, 136, 162))
        self.assertEqual(glyph_run(normal, text)[1], [.1, .1, .1])
        self.assertEqual(glyph_run(tracked, text)[1], [.2, .2, .2])
        baseline = {NEUTRAL_AXES: (normal, *glyph_run(normal, text), stroke(normal, 1))}
        self.assertEqual(fit_style(normal, text, baseline), (NEUTRAL_AXES, 0))
        axes, tracking = fit_style(tracked, text, baseline)
        self.assertEqual(axes, NEUTRAL_AXES)
        self.assertAlmostEqual(tracking, .1 * 40 / 72)

    def test_joined_glyphs_abstain(self):
        image = cap_mask((0, 22, 44, 66, 88))
        ImageDraw.Draw(image).line((0, 20, image.width - 1, 20), fill=255)
        self.assertIsNone(glyph_run(image, "HHHHH"))
        self.assertIsNone(run_width(image, image, "HHHHH"))

    def test_one_joined_pair_can_support_the_overall_capital_line_proportion(self):
        reference = cap_mask((0, 24, 48, 72, 96, 120))
        narrow = reference.resize((94, 40), Image.Resampling.NEAREST)
        ImageDraw.Draw(narrow).line((10, 20, 17, 20), fill=255)
        self.assertIsNone(glyph_run(narrow, "HHHHHH"))
        self.assertAlmostEqual(run_width(narrow, reference, "HHHHHH"), 94 / reference.width)
