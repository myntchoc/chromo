"""Render shareable raster specimens from the catalog used by a benchmark."""

import io
import json
import math

from PIL import Image

from catalog import MAX_FONT_BYTES, SHA256, canonical, digest, read_local, specimen_mask, write_atomic
from recognize import covers


def specimen_catalogs(roots):
    catalogs = {}
    for root in roots:
        registry = json.loads(read_local(root, "registry.json", 48 * 1024 * 1024))
        fonts = registry["fonts"]
        version = registry["version"]
        if version != digest(canonical(fonts)):
            raise ValueError("Specimen catalog hash does not match its contents")
        if version in catalogs:
            raise ValueError("Supply one specimen catalog directory per version")
        catalogs[version] = (root, fonts)
    return catalogs


def approved_specimen(output_root, catalog, text, candidate):
    source_root, fonts = catalog
    font = fonts.get(candidate["fontId"])
    if not font:
        return None
    license_record = font["license"]
    if (license_record["id"] != "OFL-1.1" or license_record["analysis"] is not True or license_record["web"] is not True
            or not font["analysis"] or not font["delivery"] or not 0 < len(text) <= 180 or not covers(font, text)):
        return None

    axes = candidate["axes"]
    ordered_axes = font["axes"]
    if (set(axes) != {axis["tag"] for axis in ordered_axes}
            or any(not math.isfinite(value) for value in axes.values())
            or any(not axis["min"] <= axes[axis["tag"]] <= axis["max"] for axis in ordered_axes)):
        raise ValueError("Specimen axes do not match the recorded catalog")

    notice = license_record["notice"]
    if (not notice.endswith(".txt") or not SHA256.fullmatch(notice[:-4])
            or digest(read_local(source_root / "delivery", notice, 96 * 1024)) != notice[:-4]):
        raise ValueError("Specimen license notice hash does not match")
    data = read_local(source_root / "private", font["analysis"]["file"], MAX_FONT_BYTES)
    if digest(data) != font["sourceHash"]:
        raise ValueError("Specimen font source hash does not match")

    coordinates = [axes[axis["tag"]] for axis in ordered_axes]
    mask = specimen_mask(data, text, coordinates or None)
    mask.thumbnail((592, 88), Image.Resampling.LANCZOS)
    specimen = Image.new("RGB", (640, 120), "#fff7e9")
    specimen.paste("#231d18", (24, (specimen.height - mask.height) // 2), mask)
    return write_specimen(output_root, "candidate-specimens", specimen)


def player_specimens(output_root, screenshot, title_bounds):
    with Image.open(screenshot) as capture:
        specimens = {}
        for role in ("album", "track"):
            bounds = title_bounds.get(role)
            if bounds is None:
                continue
            if (not isinstance(bounds, list) or len(bounds) != 4 or any(type(value) is not int for value in bounds)):
                raise ValueError("Expected integer player specimen bounds")
            left, top, right, bottom = bounds
            if not (0 <= left < right <= capture.width and 0 <= top < bottom <= capture.height):
                raise ValueError("Player specimen is outside its capture")
            crop = capture.crop(bounds).convert("RGB")
            specimens[role] = (write_specimen(output_root, "player-specimens", crop), crop.size)
    return specimens


def write_specimen(output_root, folder, image):
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    contents = buffer.getvalue()
    directory = output_root.resolve(strict=True) / folder
    if directory.resolve() != directory:
        raise ValueError("Specimen directory must stay inside the review")
    path = directory / (digest(contents) + ".png")
    if (not path.is_file() or path.is_symlink() or path.stat().st_size != len(contents)
            or path.read_bytes() != contents):
        write_atomic(path, contents)
    return path
