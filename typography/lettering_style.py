"""Configure a licensed display face from measurable cover letter geometry."""

import math
import re
from statistics import median

from PIL import Image

from catalog import digest, read_local, specimen_mask

STYLE_FONT = "archivo.regular"
NEUTRAL_AXES = (400, 100)


def ink_bands(mask):
    import numpy as np

    ink = np.asarray(mask) >= 128
    columns = np.any(ink, axis=0)
    edges = np.flatnonzero(np.diff(np.pad(columns.astype(np.int8), 1)))
    for left, right in zip(edges[::2], edges[1::2]):
        rows = np.flatnonzero(np.any(ink[:, left:right], axis=1))
        yield left, right, rows[0], rows[-1] + 1


def glyph_run(mask, text):
    bands = list(ink_bands(mask))
    letters = len(text.replace(" ", ""))
    if len(bands) != letters or any(right - left < 2 or bottom - top < .45 * mask.height
                                    for left, right, top, bottom in bands):
        return None
    boundaries = set()
    cursor = 0
    for word in text.split()[:-1]:
        cursor += len(word)
        boundaries.add(cursor - 1)
    heights = [(bottom - top) / mask.height for _, _, top, bottom in bands]
    widths = [(right - left) / mask.height for left, right, _, _ in bands]
    gaps = [(second[0] - first[1]) / mask.height for index, (first, second) in enumerate(zip(bands, bands[1:]))
            if index not in boundaries]
    return widths, gaps, heights


def stroke(mask, width):
    import cv2
    import numpy as np

    sample = mask.resize((max(1, round(mask.width * 64 / mask.height / width)), 64), Image.Resampling.BILINEAR)
    ink = np.uint8(np.asarray(sample) >= 128)
    distance = cv2.distanceTransform(np.pad(ink, 1), cv2.DIST_L2, 5)
    peaks = distance[(distance > 0) & (distance == cv2.dilate(distance, np.ones((3, 3), np.uint8)))]
    return float(np.median(peaks)) if len(peaks) else 0


def fit_style(mask, text, specimens):
    if mask.height < 16 or not (run := glyph_run(mask, text)):
        return None
    widths, gaps, heights = run
    scores = {}
    for axes, (reference, ref_widths, ref_gaps, ref_heights, ref_stroke) in specimens.items():
        ratios = [width / ref for width, ref in zip(widths, ref_widths, strict=True)]
        width = median(ratios)
        if not .52 <= width <= 1.75 or median(abs(ratio / width - 1) for ratio in ratios) > .12:
            continue
        if median(abs(height - ref) for height, ref in zip(heights, ref_heights, strict=True)) > .12:
            continue
        measured_stroke = stroke(mask, width)
        if measured_stroke <= 0 or ref_stroke <= 0:
            continue
        offsets = [(gap / width - ref_gap) * reference.height / 72 for gap, ref_gap in zip(gaps, ref_gaps, strict=True)]
        tracking = median(offsets) if len(offsets) >= 3 else 0
        if abs(tracking) < .035 or median(abs(offset - tracking) for offset in offsets) > .026:
            tracking = 0
        score = abs(math.log(width)) + .45 * abs(math.log(measured_stroke / ref_stroke))
        scores[axes] = (score, max(-.025, min(.075, tracking)))
    if NEUTRAL_AXES not in scores:
        return None
    best = min(scores, key=lambda axes: scores[axes][0])
    if scores[NEUTRAL_AXES][0] - scores[best][0] < .08:
        best = NEUTRAL_AXES
    return best, scores[best][1]


def run_width(mask, reference, text):
    if not text.isupper():
        return None
    bands = list(ink_bands(mask))
    count = len(text.replace(" ", ""))
    if not math.ceil(.8 * count) <= len(bands) <= count:
        return None
    aligned = sum(top <= .18 * mask.height and bottom >= .82 * mask.height for _, _, top, bottom in bands)
    if aligned < math.ceil(.8 * len(bands)):
        return None
    ratio = (mask.width / mask.height) / (reference.width / reference.height)
    return ratio if .45 <= ratio <= 1.8 else None


def cover_style(root, font, title, first, second):
    title = " ".join(title.split())
    if (min(first.height, second.height) < 16 or not re.fullmatch(r"[A-Za-z]+(?: [A-Za-z]+)*", title)
            or not 5 <= len(title.replace(" ", "")) <= 32):
        return None
    analysis = font.get("analysis") if font else None
    if not analysis or not font["license"]["analysis"] or not font["license"]["web"]:
        return None
    ranges = {axis["tag"]: (axis["min"], axis["max"]) for axis in font["axes"]}
    if not all(tag in ranges and ranges[tag][0] <= low <= high <= ranges[tag][1]
               for tag, low, high in (("wght", 300, 600), ("wdth", 75, 125))):
        return None
    data = read_local(root / "private", analysis["file"], 20 * 1024 * 1024)
    if digest(data) != font["sourceHash"]:
        raise ValueError("Style specimen no longer matches the approved font")
    specimens = {}
    for weight in (400, 300, 600):
        for width in (100, 75, 125):
            coordinates = {"wght": weight, "wdth": width}
            sample = specimen_mask(data, title, [coordinates.get(axis["tag"], axis["default"]) for axis in font["axes"]])
            if run := glyph_run(sample, title):
                specimens[weight, width] = (sample, *run, stroke(sample, 1))
    left, right = fit_style(first, title, specimens), fit_style(second, title, specimens)
    if (left is None or right is None) and NEUTRAL_AXES in specimens:
        reference = specimens[NEUTRAL_AXES][0]
        narrow, corroborating = run_width(first, reference, title), run_width(second, reference, title)
        # Touching capitals can still support the overall proportion of a condensed title.
        if narrow is not None and corroborating is not None and max(narrow, corroborating) <= .79 and abs(narrow - corroborating) <= .06:
            return {"fontId": STYLE_FONT, "axes": {"wght": 400, "wdth": 75}, "tracking": 0}
    if left is None or right is None or left[0] != right[0]:
        return None
    [weight, width], tracking = left
    if abs(tracking - right[1]) > .015 or tracking * right[1] <= 0:
        tracking = 0
    else:
        tracking = round((tracking + right[1]) / 2, 3)
    if (weight, width) == NEUTRAL_AXES and tracking == 0:
        return None
    return {"fontId": STYLE_FONT, "axes": {"wght": weight, "wdth": width}, "tracking": tracking}
