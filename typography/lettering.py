"""Normalize reviewed lettering to transparent PNG or a static SVG path document."""

import argparse
import io
import json
import math
import re
from pathlib import Path
from xml.etree import ElementTree

from PIL import Image, ImageOps

from catalog import digest, read_local, write_atomic


SVG = "{http://www.w3.org/2000/svg}"
COLOR = re.compile(r"(none|#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8})")
PATH = re.compile(r"[Mm][MmZzLlHhVvCcSsQqTtAa0-9., +\-\t\r\n]*")


def normalize_svg(content, target):
    if len(content) > 256 * 1024 or b"<!" in content or b"<?" in content:
        raise ValueError("SVG contains unsupported markup or exceeds its byte limit")
    root = ElementTree.fromstring(content.decode("utf-8"))
    if root.tag != SVG + "svg" or set(root.attrib) != {"viewBox"}:
        raise ValueError("SVG must have a standalone viewBox")
    try:
        x, y, width, height = [float(number) for number in root.attrib["viewBox"].split()]
    except ValueError as error:
        raise ValueError("Invalid SVG viewBox") from error
    if not all(math.isfinite(number) and abs(number) <= 4096 for number in (x, y, width, height)):
        raise ValueError("SVG viewBox exceeds its coordinate limits")
    if not (1 <= width <= 2048 and 1 <= height <= 2048):
        raise ValueError("SVG dimensions are outside their limits")
    out = ElementTree.Element("svg", xmlns="http://www.w3.org/2000/svg", viewBox=f"{x:g} {y:g} {width:g} {height:g}")
    if not 1 <= len(root) <= 128 or (root.text or "").strip():
        raise ValueError("SVG requires 1 to 128 static paths")
    for child in root:
        if child.tag != SVG + "path" or len(child) or (child.text or "").strip() or (child.tail or "").strip():
            raise ValueError("SVG accepts only direct static path children")
        data = child.attrib.get("d", "").strip()
        if len(data) > 8192 or not PATH.fullmatch(data):
            raise ValueError("SVG path data is invalid")
        attrs = {"d": data}
        for key, value in child.attrib.items():
            if key == "d":
                continue
            if key in ("fill", "stroke") and COLOR.fullmatch(value):
                attrs[key] = value
            elif key == "fill-rule" and value in ("evenodd", "nonzero"):
                attrs[key] = value
            elif key == "stroke-width" and re.fullmatch(r"\d{1,3}(\.\d{1,3})?", value) and float(value) <= 64:
                attrs[key] = value
            else:
                raise ValueError("Unsupported SVG path property")
        ElementTree.SubElement(out, "path", attrs)
    write_atomic(target, ElementTree.tostring(out, encoding="utf-8"))
    return {"width": round(width), "height": round(height), "contentType": "image/svg+xml"}


def normalize(source, checksum, target):
    content = read_local(source.parent.resolve(), source.name, 8 * 1024 * 1024)
    if digest(content) != checksum:
        raise PermissionError("Lettering source differs from the reviewed file")
    if source.suffix.lower() == ".svg":
        return normalize_svg(content, target)
    with Image.open(io.BytesIO(content), formats=["PNG", "WEBP"]) as image:
        if max(image.size) > 2048 or getattr(image, "n_frames", 1) != 1:
            raise ValueError("Unsupported lettering dimensions or animation")
        rgba = ImageOps.exif_transpose(image).convert("RGBA")
        low, high = rgba.getchannel("A").getextrema()
        if low != 0 or high == 0:
            raise ValueError("Lettering must have visible ink on a transparent background")
        clean = Image.new("RGBA", rgba.size)
        clean.paste(rgba)
        buffer = io.BytesIO()
        clean.save(buffer, "PNG", optimize=True)
        write_atomic(target, buffer.getvalue())
        return {"width": clean.width, "height": clean.height, "contentType": "image/png"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("source_hash")
    parser.add_argument("target", type=Path)
    args = parser.parse_args()
    print(json.dumps(normalize(args.source, args.source_hash, args.target)))
