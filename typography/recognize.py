"""Analyze approved album artwork with CPU OCR and catalog retrieval."""

import argparse
import csv
import io
import json
import math
import os
import re
import subprocess
import time
import unicodedata as ud
from bisect import bisect_left
from collections import Counter, defaultdict
from dataclasses import dataclass
from itertools import accumulate, chain, combinations, pairwise
from operator import itemgetter, sub
from pathlib import Path
from statistics import median

from fontTools import unicodedata
from PIL import Image, ImageChops, ImageEnhance, ImageFilter, ImageOps, features

from catalog import ASSET_ID, UnusableSpecimen, canonical, digest, read_local, specimen_face, specimen_mask, specimen_rasterizer, write_atomic
from lettering_style import STYLE_FONT, cover_style
from ocr_models import language_names, verify_packs
from secondary_ocr import read_regions as read_secondary_regions

MODEL = "tesseract-ppocr-glyph-shape-v22"
DESCRIPTOR_VERSION = "tesseract-glyph-shape-v18"
MAX_ARTWORK_BYTES = 16 * 1024 * 1024
MAX_PIXELS = 12_000_000
MAX_REGIONS = 12
CANDIDATE_LIMIT = 12
RERANK_LIMIT = 24
FAMILY_VARIANT_LIMIT = 2
MIN_MATCH = 0.84
MIN_MARGIN = 0.065


def approved_artwork(record, root):
    evidence = record.get("evidence")
    source = record.get("source")
    remote = record.get("remote")
    youtube = (source == "youtube-music" and record.get("publishEvidence") is False and
               isinstance(remote, dict) and remote.get("source") == evidence and
               "license" in remote and remote["license"] is None)
    if ((source not in ("owned", "licensed") and not youtube) or record.get("analyze") is not True or
            not isinstance(evidence, str) or not evidence.strip()):
        raise PermissionError("Artwork requires an explicit analysis grant")
    raw = read_local(root, record.get("file"), MAX_ARTWORK_BYTES)
    if digest(raw) != record.get("sha256"):
        raise PermissionError("Artwork bytes do not match the grant")
    with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG", "WEBP", "AVIF"]) as image:
        if image.width * image.height > MAX_PIXELS or getattr(image, "n_frames", 1) != 1:
            raise ValueError("Artwork dimensions or frame count exceed the worker limit")
        rgb = ImageOps.exif_transpose(image).convert("RGBA")
        rgb.thumbnail((960, 960))
        background = Image.new("RGBA", rgb.size, "white")
        return Image.alpha_composite(background, rgb).convert("RGB")


def tesseract(image, languages, segmentation=11, timeout=20):
    language_names(languages)
    options = []
    if configured := os.environ.get("TYPOGRAPHY_TESSDATA_DIR"):
        directory = Path(configured).resolve()
        verify_packs(directory, languages)
        options = ["--tessdata-dir", str(directory)]
    raw = io.BytesIO()
    image.save(raw, format="PNG")
    env = dict(os.environ, OMP_THREAD_LIMIT="1")
    result = subprocess.run(["tesseract", "stdin", "stdout", *options, "-l", languages, "--psm", str(segmentation), "-c", "tessedit_create_tsv=1"],
                            input=raw.getvalue(), check=True, timeout=timeout, capture_output=True, env=env)
    if b"Failed loading language" in result.stderr:
        raise ValueError("An explicitly requested OCR language pack could not be loaded")
    return parse_ocr_lines(result.stdout.decode("utf-8"), image.size)


def ocr_line(words):
    boxes = [box for _, _, box in words]
    return dict(text=" ".join(text for text, _, _ in words),
                ocrConfidence=sum(confidence for _, confidence, _ in words) / (100 * len(words)),
                rect=[min(box[0] for box in boxes), min(box[1] for box in boxes),
                      max(box[2] for box in boxes), max(box[3] for box in boxes)], words=words)


def parse_ocr_lines(tsv, size):
    words = defaultdict(list)
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        text = (row.get("text") or "").strip()
        if row["level"] != "5" or not text:
            continue
        confidence = float(row["conf"])
        x, y, width, height = (int(row[key]) for key in ("left", "top", "width", "height"))
        if confidence < 0 or width < 1 or height < 4 or x < 0 or y < 0 or x + width > size[0] or y + height > size[1]:
            continue
        key = tuple(row[part] for part in ("block_num", "par_num", "line_num"))
        words[key].append((text, confidence, (x, y, x + width, y + height)))
    lines = []
    for line in words.values():
        lexical_boxes = [box for token, _, box in line if text_key(token)]
        if lexical_boxes and len(line) > 1:
            top = min(box[1] for box in lexical_boxes)
            bottom = max(box[3] for box in lexical_boxes)
            left = min(box[0] for box in lexical_boxes)
            right = max(box[2] for box in lexical_boxes)
            excess = (bottom - top) * .13
            line = [(token, confidence, box) for token, confidence, box in line if not (
                token in ("|", "│", "┃", "｜") and (box[2] <= left or box[0] >= right)
                and box[2] - box[0] <= (bottom - top) * .12
                and box[1] <= top - excess and box[3] >= bottom + excess
            )]
        reading = ocr_line(line)
        if len(reading["text"]) <= 100:
            lines.append(reading)
    return sorted(lines, key=lambda line: -line["ocrConfidence"])[:MAX_REGIONS]


def runs(values):
    """Half-open intervals of consecutive nonzero bytes."""
    return (match.span() for match in re.finditer(rb"[^\0]+", bytes(values)))


def flat_lettering_regions(image):
    """Find flat-background bands for a second, tighter OCR pass."""
    gray = ImageOps.grayscale(image)
    edge = gray.crop((0, 0, image.width, 3)).tobytes()
    background = median(edge)
    if median(abs(value - background) for value in edge) > 12:
        return []
    mask = gray.point(lambda value: 255 if abs(value - background) > 45 else 0)
    data = mask.tobytes()
    row_counts = [data.count(255, i, i + image.width) for i in range(0, len(data), image.width)]
    minimum = max(6, image.width // 25)
    bands = []
    for start, y in runs(count >= minimum for count in row_counts):
        if 8 <= y - start <= image.height * .23:
            region = mask.crop((0, start, image.width, y))
            islands = sum(1 for _ in runs(region.getprojection()[0]))
            bounds = region.getbbox()
            if bounds and islands >= 4 and bounds[2] - bounds[0] >= 2 * region.height:
                bands.append((sum(row_counts[start:y]), (bounds[0], start, bounds[2], y)))
    return [rect for _, rect in sorted(bands, reverse=True)[:2]]


def bounded_ocr(image, languages, deadline, segmentation=11):
    remaining = deadline - time.monotonic()
    if remaining < .4:
        return []
    try:
        return tesseract(image, languages, segmentation, min(4, remaining))
    except subprocess.TimeoutExpired:
        return []


def local_contrast(gray):
    background = gray.filter(ImageFilter.GaussianBlur(10))
    detail = ImageChops.subtract(gray, background, offset=128)
    low, high = detail.getextrema()
    if high - low < 4:
        return None
    return detail.point(lambda value: min(255, max(0, 128 + (value - 128) * 5)))


def retry_lines(image, languages, deadline):
    retries = bounded_ocr(image, languages, deadline, 6)
    for left, top, right, bottom in flat_lettering_regions(image):
        padding = max(7, (bottom - top) // 3)
        x, y = max(0, left - padding), max(0, top - padding)
        crop = image.crop((x, y, min(image.width, right + padding), min(image.height, bottom + padding)))
        for line in bounded_ocr(crop, languages, deadline, 7):
            retries.append(ocr_line([(text, confidence, (a + x, b + y, c + x, d + y))
                                     for text, confidence, (a, b, c, d) in line["words"]]))
    return retries


def text_key(text):
    return "".join(char for char in ud.normalize("NFKC", text).casefold() if ud.category(char)[0] in ("L", "N", "M"))


def role_of(text, title, artist):
    key = text_key(text)
    if not key:
        return "other"
    if key == text_key(artist):
        return "artist-name" if key != text_key(title) else "ambiguous"
    if key == text_key(title):
        return "album-title"
    return "other"


def unique_title_recovery(lines, title, artist):
    expected = text_key(title)
    if len(expected) < 8 or expected == text_key(artist):
        return None
    scripts = {unicodedata.script(char) for char in expected} - {"Zyyy", "Zinh", "Zzzz"}
    if not scripts:
        return None
    candidates = []
    for line in lines:
        if line.confidence < .92 or role_of(line.text, title, artist) != "other":
            continue
        observed = text_key(line.text)
        observed_scripts = {unicodedata.script(char) for char in observed} - {"Zyyy", "Zinh", "Zzzz"}
        if observed_scripts != scripts or abs(len(expected) - len(observed)) > 1:
            continue
        if len(expected) == len(observed):
            close = sum(a != b for a, b in zip(expected, observed)) == 1
        else:
            longer, shorter = sorted((expected, observed), key=len, reverse=True)
            mismatch = next((index for index, (a, b) in enumerate(zip(longer, shorter)) if a != b), len(shorter))
            close = longer[:mismatch] + longer[mismatch + 1:] == shorter
        if close:
            candidates.append(line)
    # Several plausible reads do not identify one cover region.
    return candidates[0] if len(candidates) == 1 else None


def split_shared_credit(row, title, artist):
    title_key, artist_key = text_key(title), text_key(artist)
    if (min(len(title_key), len(artist_key)) < 3 or title_key == artist_key
            or text_key(row["text"]) not in (title_key + artist_key, artist_key + title_key)):
        return ()
    words = row.get("words", ())
    keys = [text_key(word[0]) for word in words]
    partitions = []
    for cut in range(1, len(words)):
        if not keys[cut]:
            continue
        left_key, right_key = "".join(keys[:cut]), "".join(keys[cut:])
        if {left_key, right_key} != {title_key, artist_key}:
            continue
        end = max(index for index in range(cut) if keys[index]) + 1
        first, second = ocr_line(words[:end]), ocr_line(words[cut:])
        a, b = first["rect"], second["rect"]
        vertical_overlap = min(a[3], b[3]) - max(a[1], b[1])
        if (min(first["ocrConfidence"], second["ocrConfidence"]) >= .80
                and (a[2] <= b[0] or b[2] <= a[0])
                and vertical_overlap >= .5 * min(a[3] - a[1], b[3] - b[1])):
            partitions.append((first, second))
    return partitions[0] if len(partitions) == 1 else ()


UNSPACED_SCRIPTS = {"Hani", "Hira", "Kana", "Thai"}
OCR_BIDI_MARKS = str.maketrans("", "", "\u061c\u200e\u200f")


def specimen_text(text, reference, scripts):
    if not set(scripts).difference({"Latn", "Grek", "Cyrl"}):
        return text
    unspaced = UNSPACED_SCRIPTS.intersection(scripts)

    def comparable(value):
        words = value.translate(OCR_BIDI_MARKS).split()
        if not words:
            return ""
        parts = [words[0]]
        for previous, current in zip(words, words[1:]):
            if unicodedata.script(previous[-1]) not in unspaced or unicodedata.script(current[0]) not in unspaced:
                parts.append(" ")
            parts.append(current)
        return ud.normalize("NFC", "".join(parts))

    return reference if comparable(text) == comparable(reference) else text


def observed_mask(image, rect, tight_horizontal=False, contrast_fraction=.44):
    left, top, right, bottom = rect
    padding = max(2, (bottom - top) // 7)
    side = 0 if tight_horizontal else padding
    crop = ImageOps.grayscale(image.crop((max(0, left - side), max(0, top - padding),
                                         min(image.width, right + side), min(image.height, bottom + padding))))
    width, height = crop.size
    pixels = crop.tobytes()
    inner = memoryview(pixels)[width:-width]
    edges = pixels[:width] + pixels[-width:] + bytes(inner[::width]) + bytes(inner[width - 1::width])
    background = median(edges)
    if median(abs(pixel - background) for pixel in edges) > 16:
        return None
    polarity = 1 if background < 128 else -1
    # Traverse the histogram in increasing contrast order, including duplicate values.
    rank = int(.95 * (len(pixels) - 1))
    histogram = crop.histogram()
    distances = [(value - background) * polarity for value in range(256)]
    counts = accumulate(histogram[::polarity])
    contrast = next(d for d, count in zip(distances[::polarity], counts) if count > rank)
    if contrast < 38:
        return None
    threshold = max(30, contrast * contrast_fraction)
    table = [255 if d >= threshold else 0 for d in distances]
    area = sum(count for count, ink in zip(histogram, table) if ink)
    if not area or area / len(pixels) > .65:
        return None
    mask = crop.point(table)
    return mask.crop(mask.getbbox())


@dataclass
class DetectedLine:
    text: str
    confidence: float
    rect: list[int]
    normalized: Image.Image
    correction: int = 0
    association: str | None = None

    @property
    def orientation(self):
        return -self.correction


def original_bounds(line, size):
    """Project the normalized OCR rectangle back onto the source artwork."""
    width, height = size
    left, top, right, bottom = line.rect
    radians = math.radians(line.correction)
    cosine, sine = math.cos(radians), math.sin(radians)
    points = []
    for x, y in ((left, top), (right, top), (right, bottom), (left, bottom)):
        x -= line.normalized.width / 2
        y -= line.normalized.height / 2
        points.append((width / 2 + x * cosine - y * sine, height / 2 + x * sine + y * cosine))
    xs, ys = zip(*points)
    return [round(max(0, min(1, value / length)), 5)
            for value, length in zip((min(xs), min(ys), max(xs), max(ys)), (width, height) * 2)]


def title_word_ends(title):
    return set(accumulate(len(text_key(word)) for word in title.split()))


def same_ocr_box(first, second):
    a, b, c, d = first
    x, y, right, bottom = second
    overlap = max(0, min(c, right) - max(a, x)) * max(0, min(d, bottom) - max(b, y))
    return overlap >= .8 * max((c - a) * (d - b), (right - x) * (bottom - y))


def title_fragments(lines, title, artist, *, secondary=False):
    """Associate distinct OCR rows without inventing a single font specimen."""
    expected, artist_key = text_key(title), text_key(artist)
    if not expected or expected == artist_key:
        return set()
    keys = [text_key(line.text) for line in lines]
    if any(key == expected and line.confidence >= .80 for key, line in zip(keys, lines)):
        return set()
    # Spaced alphabetic titles must break between authored words. A title in
    # an unspaced writing system may instead wrap between individual glyphs.
    spaced = any(unicodedata.script(char) in {"Latn", "Grek", "Cyrl", "Arab", "Hebr"} for char in expected)
    word_ends = title_word_ends(title)

    def same_reading(first, second):
        return (keys[first] == keys[second] and lines[first].normalized is lines[second].normalized
                and same_ocr_box(lines[first].rect, lines[second].rect))

    def rows_align(first, second):
        a, b, c, d = lines[first].rect
        x, y, right, bottom = lines[second].rect
        overlap = .20 * min(d - b, bottom - y) if secondary else 0
        return (lines[first].normalized is lines[second].normalized and b < y and d <= y + overlap
                and min(c, right) - max(a, x) >= .25 * min(c - a, right - x)
                and max(d - b, bottom - y) <= 3 * min(d - b, bottom - y))

    def same_row(first, second):
        a, b, c, d = lines[first].rect
        x, y, right, bottom = lines[second].rect
        return (x >= c and x - c <= max(d - b, bottom - y)
                and min(d, bottom) - max(b, y) >= .75 * min(d - b, bottom - y))

    candidates = []
    for index in sorted(range(len(lines)), key=lambda index: -lines[index].confidence):
        key = keys[index]
        if (lines[index].confidence >= .80 and len(key) >= 4 and key != artist_key and key in expected
                and not any(same_reading(index, earlier) for earlier in candidates)):
            candidates.append(index)
    def matches_layout(order, position, count):
        candidates_in_order = sorted(candidates, key=lambda index: lines[index].rect[order])
        return (sequence for sequence in combinations(candidates_in_order, count)
                if all(position(first, second) for first, second in pairwise(sequence)))

    translated = [text_key(part) for part in title.split("/")]
    matches = set()
    for count in (2, 3):
        for sequence in matches_layout(1, rows_align, count):
            parts = [keys[index] for index in sequence]
            if ("".join(parts) == expected
                    and (not spaced or all(end in word_ends for end in accumulate(map(len, parts[:-1]))))):
                matches.add(frozenset(sequence))
            elif secondary and count == 2 and len(translated) == 2 and parts == translated[::-1]:
                matches.add(frozenset(sequence))
    if secondary:
        for sequence in matches_layout(0, same_row, 2):
            first, second = (keys[index] for index in sequence)
            if first + second == expected and len(first) in word_ends:
                matches.add(frozenset(sequence))
    return set(matches.pop()) if len(matches) == 1 else set()


def estimated_rotation(mask):
    if mask.width < 1.7 * mask.height:
        return 0
    scores = {}
    for angle in (0, -6, 6, -12, 12, -18, 18, -24, 24):
        rotated = mask.rotate(angle, expand=True, resample=Image.Resampling.BILINEAR)
        pixels = rotated.get_flattened_data()
        rows = [sum(pixels[start:start + rotated.width]) for start in range(0, len(pixels), rotated.width)]
        scores[angle] = sum(value * value for value in rows) / max(1, sum(rows) ** 2)
    angle = max(scores, key=scores.get)
    return angle if scores[angle] > scores[0] * 1.13 else 0


def unique_credible_reading(rows, matches_title):
    matches = [row for row in rows if row["ocrConfidence"] >= .80 and matches_title(row["text"])]
    if len(matches) == 1 and matches[0]["ocrConfidence"] >= .90:
        return matches[0]
    return None


def recover_enhanced_title(enhanced, original, languages, deadline, title, artist, association):
    row = unique_credible_reading(
        bounded_ocr(enhanced, languages, deadline),
        lambda text: len(text_key(text)) >= 3 and role_of(text, title, artist) == "album-title",
    )
    if row:
        return DetectedLine(row["text"], row["ocrConfidence"], row["rect"], original, association=association)
    return None


def recover_title_prefix(image, lines, languages, deadline, title, artist):
    """Retry one weak title prefix near a credible suffix on the upright cover."""
    if deadline - time.monotonic() < .4:
        return None
    expected, artist_key = text_key(title), text_key(artist)
    if expected == artist_key:
        return None
    word_ends = title_word_ends(title)
    anchors = []
    for index, line in enumerate(lines):
        suffix = text_key(line.text)
        boundary = len(expected) - len(suffix)
        if (line.normalized is image and line.confidence >= .90 and suffix != artist_key and len(suffix) >= 4
                and boundary >= 4 and boundary in word_ends and expected.endswith(suffix)):
            anchors.append((index, line, expected[:boundary]))
    if len(anchors) != 1:
        return None
    index, anchor, prefix = anchors[0]
    if prefix == artist_key:
        return None
    left, top, right, bottom = anchor.rect
    height = bottom - top
    left, top = max(0, left - 2 * height), max(0, top - round(1.25 * height))
    right, bottom = min(image.width, right + height), min(image.height, bottom + height)

    def contains_center(box, rect):
        a, b, c, d = rect
        return box[0] <= (a + c) / 2 <= box[2] and box[1] <= (b + d) / 2 <= box[3]

    crop_box = (left, top, right, bottom)
    weak = [line for line in lines if line.normalized is image and .25 <= line.confidence < .80
            and text_key(line.text) == prefix and contains_center(crop_box, line.rect)]
    if not weak or any(not same_ocr_box(weak[0].rect, line.rect) for line in weak[1:]):
        return None
    width, height = right - left, bottom - top
    scale = min(3, 960 // max(width, height))
    if scale < 2:
        return None
    crop = image.crop(crop_box).resize((width * scale, height * scale), Image.Resampling.LANCZOS)
    row = unique_credible_reading(bounded_ocr(crop, languages, deadline, 6), lambda text: text_key(text) == prefix)
    if row is None:
        return None
    a, b, c, d = row["rect"]
    rect = [left + a // scale, top + b // scale, left + math.ceil(c / scale), top + math.ceil(d / scale)]
    if not any(contains_center(rect, line.rect) for line in weak):
        return None
    recovered = DetectedLine(row["text"], row["ocrConfidence"], rect, image, association="title-fragment-crop")
    if title_fragments([recovered, *lines], title, artist) != {0, index + 1}:
        return None
    return recovered, anchor


def recover_title_stripe(image, languages, deadline, title, artist):
    gray = ImageOps.grayscale(image)
    width, height = gray.size
    scale = max(1, min(3, 1200 / width))
    # Overlapping stripes preserve complete words near a crop boundary.
    measure = min(deadline, time.monotonic() + 5)
    for fraction in (0., .29, .58):
        top, bottom = int(height * fraction), int(height * (fraction + .42))
        stripe = gray.crop((0, top, width, bottom))
        stripe = stripe.resize((round(stripe.width * scale), round(stripe.height * scale)), Image.Resampling.LANCZOS)
        for sample in (stripe, ImageOps.invert(stripe)):
            rows = bounded_ocr(sample, languages, measure, 6)
            match = unique_credible_reading(rows, lambda text: role_of(text, title, artist) == "album-title")
            if match is None:
                if time.monotonic() >= measure:
                    return None
                continue
            left, start, right, end = match["rect"]
            rect = [math.floor(left / scale), top + math.floor(start / scale),
                    min(width, math.ceil(right / scale)), min(height, top + math.ceil(end / scale))]
            return DetectedLine(match["text"], match["ocrConfidence"], rect, image, association="stripe-recovery")
    return None


def detect_lines(image, languages, title, artist, roles=("album-title", "artist-name")):
    title_requested = "album-title" in roles
    artist_requested = "artist-name" in roles

    budget = time.monotonic() + 32

    def is_title(line):
        return line.confidence >= .80 and role_of(line.text, title, artist) == "album-title"

    def is_artist(line):
        return line.confidence >= .80 and role_of(line.text, title, artist) == "artist-name"

    def reading(rows, normalized, angle=0):
        paired, standalone = [], []
        for row in rows:
            segments = split_shared_credit(row, title, artist)
            if segments:
                paired.extend(DetectedLine(segment["text"], segment["ocrConfidence"], segment["rect"], normalized,
                                           angle, "shared-ocr-line") for segment in segments)
            else:
                standalone.append(DetectedLine(row["text"], row["ocrConfidence"], row["rect"], normalized, angle))
        if not paired:
            return standalone
        complete = [line for line in standalone if title_requested and is_title(line)]
        retained = complete[:MAX_REGIONS]
        slots = MAX_REGIONS - len(retained)
        retained.extend(paired[:slots - slots % 2])
        return [*retained, *(line for line in standalone if not is_title(line))][:MAX_REGIONS]

    def focus(candidates):
        if title_requested or artist_requested:
            return next(filter(is_title if title_requested else is_artist, candidates), None)

    lines = reading(tesseract(image, languages), image)
    first = focus(lines)
    if first is None:
        retries = reading(retry_lines(image, languages, budget), image)
        distinct = {(line.text, tuple(line.rect)): line for line in [*lines, *retries]}
        lines = sorted(distinct.values(), key=lambda line: (
            line.association != "shared-ocr-line", 0 if line.association else -line.confidence,
        ))[:MAX_REGIONS]
        first = focus(lines)

    if first is not None:
        ink = observed_mask(image, first.rect, tight_horizontal=first.association == "shared-ocr-line")
        angle = estimated_rotation(ink) if ink is not None else 0
        angles = (angle,) if angle else ()
    else:
        # Short reads often cannot use Tesseract's script orientation model.
        angles = (-15, 15, -30, 30, -90, 90, 180)

    if not angles:
        return lines
    # A blank cover has no credible regions to recover in another orientation.
    gray = ImageOps.grayscale(image)
    low, high = gray.getextrema()
    if not lines and high - low < 30:
        angles = ()
    corners = [image.getpixel(position) for position in ((0, 0), (image.width - 1, 0),
                                                         (0, image.height - 1), (image.width - 1, image.height - 1))]
    fill = tuple(int(median(channel)) for channel in zip(*corners))
    recovered_artist = []
    recovered_fragments = []
    upright_fragments = title_fragments(lines, title, artist) if title_requested else set()
    enhanced = local_contrast(gray) if title_requested and first is None and not upright_fragments and budget - time.monotonic() >= .4 else None
    # Preserve a bounded contrast attempt even when several deskew calls time out.
    rotation_budget = budget - 4 if enhanced is not None else budget
    upright_artist = artist_requested and any(is_artist(line) for line in lines)
    for angle in angles:
        if rotation_budget - time.monotonic() < .4:
            break
        normalized = image.rotate(angle, expand=True, resample=Image.Resampling.BICUBIC, fillcolor=fill)
        candidates = reading(bounded_ocr(normalized, languages, rotation_budget), normalized, angle)
        found = focus(candidates)
        if found is not None:
            distinct = {text_key(found.text): found}
            for candidate in sorted([*lines, *candidates], key=lambda line: (
                not (line.association and line.normalized is found.normalized), -line.confidence,
            )):
                distinct.setdefault(text_key(candidate.text), candidate)
            return list(distinct.values())[:MAX_REGIONS]
        if title_requested and not upright_fragments and not recovered_fragments:
            fragments = title_fragments(candidates, title, artist)
            recovered_fragments = [candidate for index, candidate in enumerate(candidates) if index in fragments]
        if artist_requested and not upright_artist and not recovered_artist:
            recovered_artist = [line for line in candidates if is_artist(line)][:1]
    if title_requested and first is None and not upright_fragments and not recovered_fragments:
        if enhanced is not None:
            recovered = recover_enhanced_title(enhanced, image, languages, budget, title, artist, "contrast-recovery")
            if recovered:
                return [recovered, *recovered_artist, *lines][:MAX_REGIONS]
        if lines and budget - time.monotonic() >= .4:
            sharpened = ImageEnhance.Sharpness(gray).enhance(3)
            recovered = recover_enhanced_title(sharpened, image, languages, budget, title, artist, "sharpening-recovery")
            if recovered:
                return [recovered, *recovered_artist, *lines][:MAX_REGIONS]
        pair = recover_title_prefix(image, lines, languages, budget, title, artist)
        if pair:
            prefix, suffix = pair
            return [prefix, suffix, *recovered_artist, *(line for line in lines if line is not suffix)][:MAX_REGIONS]
        if high - low >= 30:
            recovered = recover_title_stripe(image, languages, time.monotonic() + 5, title, artist)
            if recovered:
                return [recovered, *recovered_artist, *lines][:MAX_REGIONS]
    return [*recovered_fragments, *recovered_artist, *lines][:MAX_REGIONS]


def longest_joined_run(mask):
    """Measure the widest connected ink component relative to the original ink height."""
    width, height = min(mask.width, 240), min(mask.height, 48)
    # A zero border lets all eight neighbors use the same offsets, even on an edge.
    pixels = bytearray(ImageOps.expand(mask.resize((width, height), Image.Resampling.BOX), 1).tobytes())
    stride = width + 2
    offsets = (-stride - 1, -stride, -stride + 1, -1, 1, stride - 1, stride, stride + 1)
    longest = 0
    for index, value in enumerate(pixels):
        if value < 96:
            continue
        pending = [index]
        pixels[index] = 0
        left = right = index % stride
        while pending:
            current = pending.pop()
            col = current % stride
            left, right = min(left, col), max(right, col)
            for offset in offsets:
                location = current + offset
                if pixels[location] >= 96:
                    pixels[location] = 0
                    pending.append(location)
        longest = max(longest, right - left + 1)
    return longest * mask.width / (width * mask.height)


def glyph_bands(mask):
    """Estimate cap and baseline envelopes from horizontally separated glyphs."""
    pixels = mask.point(lambda value: 255 if value >= 128 else 0)
    projection = pixels.resize((pixels.width, 1), Image.Resampling.BOX)
    for start, x in runs(projection.tobytes()):
        if x - start >= 2:
            bounds = pixels.crop((start, 0, x, pixels.height)).getbbox()
            if bounds:
                yield ((start + x) / (2 * mask.width), bounds[1], bounds[3])


def edge_line(samples, edge):
    """Fit the edge using median slopes between well-separated glyphs."""
    slopes = [(second[edge] - first[edge]) / (second[0] - first[0])
              for index, first in enumerate(samples) for second in samples[index + 1:] if second[0] - first[0] >= .20]
    if not slopes:
        return None
    slope = median(slopes)
    edge_at_left = median(sample[edge] - slope * sample[0] for sample in samples)
    return edge_at_left, slope


def normalize_perspective(mask):
    """Rectify a supported horizontal trapezoid without consulting font candidates."""
    if mask.width < 3 * mask.height or mask.width > 1200:
        return None
    samples = list(glyph_bands(mask))
    if not 5 <= len(samples) <= 40:
        return None
    cap = edge_line(samples, 1)
    base = edge_line(samples, 2)
    if cap is None or base is None:
        return None
    top_left, top_slope = cap
    bottom_left, bottom_slope = base
    top_right = top_left + top_slope
    left_height = bottom_left - top_left
    right_height = bottom_left + bottom_slope - top_right
    smallest, largest = sorted((left_height, right_height))
    if smallest < 12 or not .59 <= smallest / largest <= .80:
        return None
    if abs(top_slope + bottom_slope) > .42 * smallest:
        return None
    tolerance = largest * .12
    supporting = sum(abs(top - top_left - x * top_slope) <= tolerance and
                     abs(bottom - bottom_left - x * bottom_slope) <= tolerance
                     for x, top, bottom in samples)
    if supporting < max(5, .80 * len(samples)):
        return None

    scale = left_height / right_height
    height = round((left_height + right_height) / 2)
    # The fitted edges can exclude accents. Bound the output using all four input corners.
    first_row = math.floor(min(-top_left / left_height, -top_right / right_height) * height) - 1
    last_row = math.ceil(max((mask.height - top_left) / left_height,
                             (mask.height - top_right) / right_height) * height) + 1
    corrected = mask.transform((mask.width, last_row - first_row), Image.Transform.PERSPECTIVE, (
        scale, 0, 0, (top_right * scale - top_left) / mask.width, left_height / height,
        top_left + first_row * left_height / height, (scale - 1) / mask.width, 0,
    ), resample=Image.Resampling.BILINEAR)
    bounds = corrected.getbbox()
    if bounds:
        return corrected.crop(bounds), {"rightHeightRatio": round(right_height / left_height, 4),
                                        "supportingGlyphs": supporting}


INTENSITY = tuple(value / 255 for value in range(256))


def ink_sum(image):
    # Keep the original row-major floating point summation order.
    return sum(map(INTENSITY.__getitem__, image.tobytes()))


def stats(mask):
    width, rows = 48, 24
    sample = mask.resize((width, rows), Image.Resampling.BOX)
    data = tuple(map(INTENSITY.__getitem__, sample.get_flattened_data()))
    horizontal = [data[i:i + width] for i in range(0, width * rows, width)]
    density = sum(data) / len(data)
    differences = (map(sub, row, row[1:]) for row in horizontal)
    stroke = sum(map(abs, chain.from_iterable(differences))) / len(data)
    bars = tuple(sum(sum(row) for row in horizontal[i:i + 6]) / (6 * width) for i in range(0, rows, 6))
    spaces = sum(max(col) < .25 for col in zip(*horizontal)) / width
    return (density, stroke, spaces, *bars)


def indexed_source(root, font):
    data = read_local(root / "private", font["analysis"]["file"], 20 * 1024 * 1024)
    if digest(data) != font["sourceHash"]:
        raise ValueError("Indexed source no longer matches the approved font")
    return data


def index_catalog(root, registry):
    rasterizer = specimen_rasterizer()
    identity = [1, DESCRIPTOR_VERSION, registry["version"], rasterizer]
    artifact = root / "private" / (digest(canonical(identity)) + ".index.json")
    try:
        compiled = json.loads(artifact.read_bytes())
    except FileNotFoundError:
        pass
    else:
        if compiled["identity"] != identity:
            raise ValueError("Compiled catalog index does not match the recognition model")
        return compiled["fonts"]

    indexed = {}
    for identifier, font in registry["fonts"].items():
        analysis = font.get("analysis")
        if not analysis or not font["license"]["analysis"]:
            continue
        key = digest(canonical([DESCRIPTOR_VERSION, rasterizer, font["sourceHash"], analysis["specimen"], analysis["text"]]))
        cache = root / "private" / (key + ".features.json")
        try:
            vector = json.loads(cache.read_bytes())
        except FileNotFoundError:
            with Image.open(root / "private" / analysis["specimen"]) as sample:
                vector = {"general": list(stats(sample))}
            text = analysis["text"].upper()
            if covers(font, text):
                data = indexed_source(root, font)
                try:
                    vector["uppercase"] = list(stats(specimen_mask(data, text)))
                    if covers(font, "ABCDEFGHIJKLMNOPQRSTUVWXYZ "):
                        height = specimen_mask(data, "ABCDEFGHIJKLMNOPQRSTUVWXYZ").height
                        face = specimen_face(data, "ABCDEFGHIJKLMNOPQRSTUVWXYZ ")
                        vector["capitalAdvances"] = {char: face.getlength(char) / height for char in "ABCDEFGHIJKLMNOPQRSTUVWXYZ "}
                except (UnusableSpecimen, OSError):
                    # A usable general specimen can still be indexed.
                    pass
            write_atomic(cache, canonical(vector))
        indexed[identifier] = vector
    write_atomic(artifact, canonical({"identity": identity, "fonts": indexed}))
    return indexed


def covers(font, text):
    low, high = 0, -1
    for char in text:
        point = ord(char)
        if low <= point <= high or ud.category(char) in ("Cf", "Cc"):
            continue
        ranges = font["coverage"]
        # Probe the ordered catalog, then scan on a miss for overlapping or unordered ranges.
        if len(ranges) > 16 and point > ranges[3][1]:
            index = bisect_left(ranges, point, key=itemgetter(1))
            if index < len(ranges) and ranges[index][0] <= point <= ranges[index][1]:
                low, high = ranges[index]
                continue
        for low, high in ranges:
            if low <= point <= high:
                break
        else:
            return False
    return True


def compatible_fonts(fonts, index, text):
    if not text.isascii() and not features.check_feature("raqm"):
        return
    scripts = {unicodedata.script(char) for char in text} - {"Zyyy", "Zinh", "Zzzz"}
    for identifier, vector in index.items():
        font = fonts[identifier]
        if scripts.issubset(font["scripts"]) and covers(font, text):
            yield identifier, font, vector


def distance(first, second):
    return sum(abs(a - b) for a, b in zip(first, second)) / len(first)


def shortlist_candidates(rows):
    selected = []
    variants = Counter()
    for row in sorted(rows):
        family = row[2]["familyId"]
        if variants[family] >= FAMILY_VARIANT_LIMIT:
            continue
        selected.append(row)
        variants[family] += 1
        if len(selected) == RERANK_LIMIT:
            break
    return selected


def rank_candidates(root, fonts, index, text, observed):
    observed_stats = stats(observed)
    uppercase = text.isupper()
    aspect = observed.width / observed.height

    def retrieval_distance(vector):
        measures = vector.get("uppercase", vector["general"]) if uppercase else vector["general"]
        general = distance(observed_stats, measures)
        advances = vector.get("capitalAdvances")
        if not uppercase or not advances or any(char not in advances for char in text):
            return general
        estimate = sum(advances[char] for char in text)
        return general + .16 * abs(math.log(estimate / aspect)) if estimate > 0 else general

    retrieved = shortlist_candidates(
        (retrieval_distance(vector), identifier, font)
        for identifier, font, vector in compatible_fonts(fonts, index, text)
    )
    target = observed.resize((144, 32), Image.Resampling.BOX)
    ranking = []
    for rank, (retrieval_distance, identifier, font) in enumerate(retrieved, 1):
        data = indexed_source(root, font)
        default = [axis["default"] for axis in font["axes"]]
        options = [default]
        for i, axis in enumerate(font["axes"]):
            if axis["tag"] in ("wght", "wdth", "slnt", "opsz"):
                for edge in ("min", "max"):
                    coordinates = default.copy()
                    coordinates[i] = (axis[edge] + coordinates[i]) / 2
                    if coordinates not in options:
                        options.append(coordinates)
        best = None
        best_mask = None
        for coordinates in options[:9]:
            try:
                mask = specimen_mask(data, text, coordinates or None)
            except UnusableSpecimen:
                continue
            candidate = mask.resize(target.size, Image.Resampling.BOX)
            intersection = ink_sum(ImageChops.darker(target, candidate))
            union = ink_sum(ImageChops.lighter(target, candidate))
            if not union:
                continue
            shape = intersection / union
            relative_width = observed.width * mask.height / (observed.height * mask.width)
            proportions = math.exp(-abs(math.log(relative_width)))
            actual = stats(mask)
            structure = 1 - min(1, 3 * distance(observed_stats, actual))
            spacing = 1 - min(1, 4 * abs(observed_stats[2] - actual[2]))
            score = .60 * shape + .15 * structure + .15 * proportions + .10 * spacing
            if best is None or score > best["similarity"]:
                best = dict(fontId=identifier, familyId=font["familyId"], retrievalRank=rank, similarity=score,
                            retrievalDistance=retrieval_distance, shape=shape, proportions=proportions,
                            relativeWidth=max(.1, min(10, relative_width)),
                            axes={axis["tag"]: value for axis, value in zip(font["axes"], coordinates)})
                best_mask = mask
        if best is not None:
            best["joinedRun"] = longest_joined_run(best_mask) if uppercase else 0
            ranking.append(best)
    return sorted(ranking, key=lambda item: (-item["similarity"], item["fontId"]))[:CANDIDATE_LIMIT]


def select_match(candidates):
    if not candidates:
        return None
    first = candidates[0]
    second = next((other for other in candidates if other["familyId"] != first["familyId"]), None)
    if second and first["similarity"] >= MIN_MATCH and first["similarity"] - second["similarity"] >= MIN_MARGIN:
        return first["fontId"]
    return None


def recover_secondary_title(image, title, artist):
    expected = text_key(title)
    for scale in (1, 1080 / max(image.size)):
        sample = image if scale == 1 else image.resize(
            tuple(max(1, round(length * scale)) for length in image.size), Image.Resampling.LANCZOS)
        horizontal, vertical = image.width / sample.width, image.height / sample.height
        rows = [row for row in read_secondary_regions(sample) if text_key(row[0]) in expected]
        exact = [row for row in rows if role_of(row[0], title, artist) == "album-title"]
        if len(exact) > 1:
            return []
        relevant = exact or sorted(rows, key=lambda row: -row[1])[:MAX_REGIONS]
        lines = [DetectedLine(text, confidence, (math.floor(a * horizontal), math.floor(b * vertical),
                              min(image.width, math.ceil(c * horizontal)), min(image.height, math.ceil(d * vertical))),
                              image, association="secondary-ocr")
                 for text, confidence, (a, b, c, d) in relevant]
        if exact:
            return lines
        fragments = title_fragments(lines, title, artist, secondary=True)
        if fragments:
            return sorted((lines[index] for index in fragments), key=lambda line: expected.index(text_key(line.text)))
    return []


def analyze(record, source_root, registry_root, title, artist, languages="eng", roles=("album-title", "artist-name")):
    image = approved_artwork(record, source_root)
    registry = json.loads((registry_root / "registry.json").read_bytes())
    fonts = registry["fonts"]
    descriptors = index_catalog(registry_root, registry)
    regions = []
    roles = tuple(roles)
    if not roles or any(role not in ("album-title", "artist-name") for role in roles):
        raise ValueError("Recognition scope must contain album-title or artist-name")
    lines = detect_lines(image, languages, title, artist, roles)
    fragments = title_fragments(lines, title, artist) if "album-title" in roles else set()
    exact_titles = [line for line in lines if role_of(line.text, title, artist) == "album-title"]
    has_exact_title = bool(exact_titles)
    pinned_packs = os.environ.get("TYPOGRAPHY_TESSDATA_DIR")
    if (pinned_packs and "album-title" in roles and not fragments and len(text_key(title)) >= 3
            and not any(line.confidence >= .80 for line in exact_titles)):
        alternatives = recover_secondary_title(image, title, artist)
        if alternatives:
            lines = [*alternatives, *(line for line in lines if line not in exact_titles)][:MAX_REGIONS]
            has_exact_title = len(alternatives) == 1
            if not has_exact_title:
                fragments = set(range(len(alternatives)))
    recovered = unique_title_recovery(lines, title, artist) if "album-title" in roles and not fragments and not has_exact_title else None
    for index, line in enumerate(lines):
        text = line.text
        role = "album-title" if line is recovered else role_of(text, title, artist)
        if index not in fragments and role not in roles:
            continue
        scripts = sorted({unicodedata.script(char) for char in text} - {"Zyyy", "Zinh", "Zzzz"})
        region = dict(text=text, ocrConfidence=line.confidence, bounds=original_bounds(line, image.size),
                      role=role, orientation=line.orientation, classification="unclassified",
                      scripts=scripts, candidates=[], match=None)
        if line.association:
            region["association"] = line.association
        eligible = line.confidence >= .80 and len(text_key(text)) >= 3
        if line is recovered:
            region.update(association="fuzzy-title-recovery", classification="unresolved-lettering")
        elif index in fragments:
            association = line.association if line.association in ("title-fragment-crop", "secondary-ocr") else "title-fragment"
            region.update(role="album-title", association=association, classification="unresolved-lettering")
        elif eligible and role in roles:
            tight = line.association == "shared-ocr-line"
            observed = observed_mask(line.normalized, line.rect, tight_horizontal=tight)
            if observed is not None:
                uppercase_latin = scripts == ["Latn"] and text.isupper()
                geometry = normalize_perspective(observed) if uppercase_latin else None
                if geometry:
                    observed, region["perspective"] = geometry
                reference = title if role == "album-title" else artist
                sample = specimen_text(text, reference, scripts)
                candidates = rank_candidates(registry_root, fonts, descriptors, sample, observed)
                joined = longest_joined_run(observed) if uppercase_latin else 0
                closest = candidates[0]["joinedRun"] if candidates else 0
                suspicious = joined >= 2.6 and joined > closest + 1.0
                region["classification"] = "connected-lettering" if suspicious else "unresolved-lettering"
                region["candidates"] = candidates
                region["match"] = None if suspicious or line.association == "secondary-ocr" else select_match(candidates)
                if region["match"]:
                    region["classification"] = "typeface-like"
                observed_title = " ".join(text.split())
                release_title = " ".join(title.split())
                if (pinned_packs and role == "album-title" and not suspicious and not region["match"] and not geometry
                        and not line.orientation and line.confidence >= .90
                        and observed_title in (release_title, release_title.upper(), release_title.lower())):
                    alternate = observed_mask(line.normalized, line.rect, tight_horizontal=tight, contrast_fraction=.54)
                    if alternate and (style := cover_style(registry_root, fonts.get(STYLE_FONT), text, observed, alternate)):
                        region["style"] = style
        regions.append(region)

    model = MODEL if pinned_packs else "tesseract-glyph-shape-v18-system-packs"
    return {"model": model, "catalogVersion": registry["version"], "artworkHash": record["sha256"], "regions": regions[:MAX_REGIONS]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compile-index", type=Path, metavar="REGISTRY")
    parser.add_argument("artwork_grant", type=Path, nargs="?")
    parser.add_argument("registry", type=Path, nargs="?")
    parser.add_argument("--title")
    parser.add_argument("--artist")
    parser.add_argument("--languages", default="eng")
    parser.add_argument("--roles", nargs="+", choices=("album-title", "artist-name"),
                        default=("album-title", "artist-name"))
    args = parser.parse_args()
    if args.compile_index:
        folder = args.compile_index
        registry = json.loads((folder / "registry.json").read_bytes())
        print(json.dumps({"catalogVersion": registry["version"], "indexed": len(index_catalog(folder, registry))}))
        raise SystemExit(0)
    if args.artwork_grant is None or args.registry is None or args.title is None or args.artist is None:
        parser.error("Artwork recognition requires the grant, registry, title and artist")
    print(json.dumps(analyze(json.loads(args.artwork_grant.read_bytes()), args.artwork_grant.parent,
                             args.registry, args.title, args.artist, args.languages, args.roles), ensure_ascii=False))
