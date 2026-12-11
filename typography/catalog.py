"""Compile an operator-reviewed source manifest into a private font registry."""

import argparse
import hashlib
import io
import json
import re
import struct
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from fontTools import subset, unicodedata
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont, features
from PIL import __version__ as pillow_version

VERSION = 1
SPECIMEN_LAYOUT_VERSION = 2
MAX_FONT_BYTES = 20 * 1024 * 1024
ASSET_ID = re.compile(r"[a-z0-9][a-z0-9._-]{0,79}")
SHA256 = re.compile(r"[a-f0-9]{64}")
ADAPTERS = {"google-fonts", "fontsource", "velvetyne", "independent", "commercial", "user-import"}
RENDER_LICENSES = {"OFL-1.1", "Apache-2.0", "LicenseRef-ChromoReviewedWeb"}


class UnusableSpecimen(ValueError):
    pass


def digest(data):
    return hashlib.sha256(data).hexdigest()


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def write_atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as target:
        try:
            target.write(data)
            target.close()
            Path(target.name).replace(path)
        finally:
            Path(target.name).unlink(missing_ok=True)


def read_local(root, name, limit):
    root = root.resolve(strict=True)
    if not isinstance(name, str) or not name:
        raise ValueError("A local input path is required")
    path = (root / name).resolve(strict=True)
    if not path.is_relative_to(root) or not path.is_file() or not 0 < path.stat().st_size <= limit:
        raise ValueError("Input file is outside the source directory or exceeds the size limit")
    with path.open("rb") as source:
        data = source.read(limit + 1)
    if len(data) > limit:
        raise ValueError("Input file exceeds the size limit")
    return data


def validate_source(entry):
    def identifier(key):
        value = entry.get(key)
        return isinstance(value, str) and ASSET_ID.fullmatch(value)

    if not identifier("id") or not identifier("family_id"):
        raise ValueError("A stable font family and variant identifier are required")
    if not isinstance(entry.get("source"), str) or len(entry["source"]) > 2048:
        raise ValueError("Source provenance is required")
    url = urlsplit(entry["source"])
    if url.scheme != "https" or not url.hostname or url.username or url.password:
        raise ValueError("Source provenance must use HTTPS")
    if entry.get("adapter") not in ADAPTERS:
        raise ValueError("Unsupported source adapter")
    if entry["adapter"] == "google-fonts":
        if url.hostname != "github.com" or not re.fullmatch(r"/google/fonts/(blob|tree)/[a-f0-9]{40}/.+", url.path):
            raise ValueError("Google Fonts source must reference the official repository at a pinned revision")
    if entry["adapter"] == "fontsource":
        if url.hostname != "github.com" or not re.fullmatch(r"/fontsource/font-files/blob/[a-f0-9]{40}/sources/[a-z0-9-]+/files/[^/]+", url.path):
            raise ValueError("Fontsource must reference original sources at a pinned revision")
    if entry["adapter"] == "velvetyne":
        if url.hostname != "github.com" or not re.fullmatch(r"/velvetyne/[A-Za-z0-9_-]+/blob/[a-f0-9]{40}/(?:[Ff]onts/)?[^/]+", url.path):
            raise ValueError("Velvetyne must reference original sources at a pinned revision")
    if not isinstance(entry.get("license"), str) or not ASSET_ID.fullmatch(entry["license"].lower()):
        raise ValueError("A machine-readable license identifier is required")
    if any(type(entry.get(permission)) is not bool for permission in ("analyze", "web", "convert")):
        raise ValueError("Analysis, rendering and conversion grants must be recorded explicitly")
    if entry["web"] and (not entry["convert"] or entry["license"] not in RENDER_LICENSES):
        raise ValueError("Web delivery requires a reviewed license and an explicit conversion grant")
    if entry["web"] or entry["analyze"]:
        if not isinstance(entry.get("sha256"), str) or not SHA256.fullmatch(entry["sha256"]):
            raise ValueError("Approved input bytes must be pinned by SHA-256")
    elif not all(isinstance(entry.get(key), str) and 0 < len(entry[key]) <= 150 for key in ("family", "variant")):
        raise ValueError("An identification-only entry requires family and variant metadata")

    selection = entry.get("subset")
    if selection is not None:
        if not entry["web"] or entry["license"] != "OFL-1.1":
            raise ValueError("Subsetting requires explicit web delivery for a reviewed OFL font")
        if (not isinstance(selection, dict) or
                not re.fullmatch(r"Chromo [A-Za-z0-9 ]{2,32}", str(selection.get("family"))) or
                not isinstance(selection.get("characters"), str) or not 0 < len(selection["characters"]) <= 15000):
            raise ValueError("Subset requires an approved character inventory and a distinct Chromo family")


def ranges(codepoints):
    result = []
    for codepoint in sorted(codepoints):
        if result and codepoint == result[-1][1] + 1:
            result[-1][1] = codepoint
        else:
            result.append([codepoint, codepoint])
    return result


def specimen_rasterizer():
    return [pillow_version, features.version_module("freetype2"),
            *(features.version_feature(name) for name in ("raqm", "harfbuzz", "fribidi"))]


def specimen_face(data, text):
    # Keep ASCII comparison stable across Pillow builds with and without RAQM.
    layout = ImageFont.Layout.BASIC
    if not text.isascii() and features.check_feature("raqm"):
        layout = ImageFont.Layout.RAQM
    return ImageFont.truetype(io.BytesIO(data), 72, layout_engine=layout)


def specimen_mask(data, text, coordinates=None):
    try:
        face = specimen_face(data, text)
        if coordinates is not None:
            face.set_variation_by_axes(coordinates)
        left, top, right, bottom = face.getbbox(text)
    except (OSError, ValueError, OverflowError) as error:
        raise UnusableSpecimen(f"Cannot measure font specimen: {error}") from error
    if not 0 < right - left <= 8192 or not 0 < bottom - top <= 512:
        raise UnusableSpecimen("Invalid specimen dimensions")
    mask = Image.new("L", (right - left, bottom - top))
    try:
        ImageDraw.Draw(mask).text((-left, -top), text, font=face, fill=255)
    except (OSError, ValueError, OverflowError) as error:
        raise UnusableSpecimen(f"Cannot render font specimen: {error}") from error
    bounds = mask.getbbox()
    if not bounds:
        raise UnusableSpecimen("Font specimen has no visible ink")
    return mask.crop(bounds)


def parsed_font(data, *, lazy=None):
    if len(data) < 12 or data[:4] not in {b"OTTO", bytes.fromhex("00010000")}:
        raise ValueError("Only single-face, uncompressed TrueType or OpenType sources are accepted")
    tables = struct.unpack_from(">H", data, 4)[0]
    if not 1 <= tables <= 128 or 12 + 16 * tables > len(data):
        raise ValueError("Invalid font table directory")
    intervals = []
    tags = set()
    for tag, _, offset, length in struct.iter_unpack(">4sIII", data[12:12 + 16 * tables]):
        if tag in tags or offset < 12 + 16 * tables or offset + length > len(data):
            raise ValueError("Invalid font table")
        tags.add(tag)
        if length:
            intervals.append((offset, offset + length))
    ordered = sorted(intervals)
    if any(right > start for (_, right), (start, _) in zip(ordered, ordered[1:])):
        raise ValueError("Font tables overlap")
    return TTFont(io.BytesIO(data), checkChecksums=2, lazy=lazy, recalcTimestamp=False)


def encode_delivery(font, out):
    font.flavor = "woff2"
    output = io.BytesIO()
    font.save(output)
    encoded = output.getvalue()
    checksum = digest(encoded)
    filename = checksum + ".woff2"
    path = out / "delivery" / filename
    if not path.exists() or digest(path.read_bytes()) != checksum:
        write_atomic(path, encoded)
    return {"sha256": checksum, "file": filename, "bytes": len(encoded)}


def compile_subset(font, selection, cache, out):
    if "CFF " in font:
        raise ValueError("Subset delivery requires a TrueType or CFF2 source")
    if cache.exists():
        asset = json.loads(cache.read_bytes())
        existing = out / "delivery" / asset["file"]
        if existing.is_file() and digest(existing.read_bytes()) == asset["sha256"]:
            return asset
    options = subset.Options(layout_features=["*"], name_IDs=["*"], name_languages=["*"], name_legacy=True)
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text=selection["characters"])
    subsetter.subset(font)
    coverage = ranges(font.getBestCmap())
    if not coverage:
        raise ValueError("Subset has no supported glyphs")
    family = selection["family"]
    postscript = family.replace(" ", "")
    names = font["name"]
    replacements = {1: family, 3: postscript, 4: family, 6: postscript, 16: family, 18: family,
                    20: postscript, 21: family, 25: postscript}
    for name in names.names:
        if name.nameID in replacements:
            name.string = replacements[name.nameID]
    if "fvar" in font:
        for instance in font["fvar"].instances:
            instance.postscriptNameID = 0xFFFF
    result = {**encode_delivery(font, out), "coverage": coverage, "family": family}
    write_atomic(cache, canonical(result))
    return result


def compile_font(entry, data, out, *, defer_delivery=False):
    with parsed_font(data, lazy=True if defer_delivery else None) as font:
        cmap = font.getBestCmap()
        if not cmap or len(font.getGlyphOrder()) > 65535:
            raise ValueError("Unsupported font glyph map")
        if entry["web"] and ("OS/2" not in font or font["OS/2"].fsType != 0):
            raise ValueError("Font embedding flags prohibit automated web delivery")
        names = font["name"]
        family = names.getDebugName(16) or names.getDebugName(1)
        variant = names.getDebugName(17) or names.getDebugName(2)
        if not family or not variant or max(len(family), len(variant)) > 150:
            raise ValueError("Font is missing usable family or variant metadata")
        axes = [{"tag": axis.axisTag, "min": axis.minValue, "default": axis.defaultValue, "max": axis.maxValue}
                for axis in font["fvar"].axes] if "fvar" in font else []
        features = set()
        for table in ("GSUB", "GPOS"):
            if table in font and font[table].table.FeatureList is not None:
                features.update(record.FeatureTag for record in font[table].table.FeatureList.FeatureRecord)
        information = dict(
            family=family, variant=variant, version=names.getDebugName(5), coverage=ranges(cmap),
            postScriptName=names.getDebugName(6), foundry=names.getDebugName(8),
            weight=font["OS/2"].usWeightClass if "OS/2" in font else 400,
            italic=bool(font["head"].macStyle & 2),
            scripts=sorted({unicodedata.script(chr(cp)) for cp in cmap} - {"Zyyy", "Zinh", "Zzzz"}),
            features=sorted(features), axes=axes, analysis=None, delivery=None,
        )
        if entry["analyze"]:
            text = entry.get("specimen", "Hamburgefontsiv")
            if not isinstance(text, str) or not 1 <= len(text) <= 64 or any(ord(char) not in cmap for char in text):
                raise ValueError("Specimen must be supported by the font")
            stem = entry["sha256"]
            filename = stem + (".otf" if data.startswith(b"OTTO") else ".ttf")
            path = out / "private" / filename
            if not path.exists():
                write_atomic(path, data)
            rasterizer = specimen_rasterizer()
            preview = digest(canonical([stem, text, SPECIMEN_LAYOUT_VERSION,
                                        rasterizer[:2] if text.isascii() else rasterizer])) + ".png"
            specimen = out / "private" / preview
            if not specimen.exists():
                preview_bytes = io.BytesIO()
                specimen_mask(data, text).save(preview_bytes, format="PNG")
                write_atomic(specimen, preview_bytes.getvalue())
            information["analysis"] = {"file": filename, "specimen": preview, "text": text}
        if entry["web"] and not defer_delivery:
            cached = out / "private" / (entry["sha256"] + f".woff2-{VERSION}.json")
            if cached.exists():
                asset = json.loads(cached.read_bytes())
                path = out / "delivery" / asset["file"]
                if path.is_file() and digest(path.read_bytes()) == asset["sha256"]:
                    information["delivery"] = asset
            if information["delivery"] is None:
                asset = encode_delivery(font, out)
                write_atomic(cached, canonical(asset))
                information["delivery"] = asset
            selection = entry.get("subset")
            if selection:
                key = digest(canonical([1, entry["sha256"], selection]))
                cache = out / "private" / (key + ".subset.json")
                compact = compile_subset(font, selection, cache, out)
                if compact["bytes"] < information["delivery"]["bytes"]:
                    information["subset"] = compact
        return information


def ingest(entries, root, out, *, defer_discovered_delivery=False):
    root = root.resolve()
    registered = {}
    quarantined = {}
    seen = set()
    for entry in entries:
        validate_source(entry)
        identifier = entry["id"]
        if identifier in seen:
            raise ValueError("Duplicate font variant ID")
        seen.add(identifier)
        license_record = {"id": entry["license"], "web": entry["web"],
                          "conversion": entry["convert"], "analysis": entry["analyze"]}
        font = {"family": entry.get("family"), "variant": entry.get("variant"),
                "analysis": None, "delivery": None}
        if entry["analyze"] or entry["web"]:
            data = read_local(root, entry.get("file"), MAX_FONT_BYTES)
            if digest(data) != entry["sha256"]:
                raise ValueError("Font does not match its approved SHA-256")
            notice = read_local(root, entry.get("notice"), 96 * 1024)
            notice.decode("utf-8")
            if entry.get("notice_sha256") is not None and digest(notice) != entry["notice_sha256"]:
                raise ValueError("License notice does not match its approved hash")
            notice_file = digest(notice) + ".txt"
            notice_dir = "delivery" if entry["web"] else "private"
            path = out / notice_dir / notice_file
            if not path.exists():
                write_atomic(path, notice)
            license_record["notice"] = notice_file
            discovered = entry["adapter"] in {"google-fonts", "fontsource", "velvetyne"} and entry["file"].startswith("discovered/")
            try:
                font = compile_font(entry, data, out, defer_delivery=defer_discovered_delivery and discovered)
            except UnusableSpecimen as error:
                if not discovered:
                    raise
                quarantined[identifier] = {"source": entry["source"], "reason": str(error)}
                continue
        provenance = {key: entry[key] for key in ("alternateSources", "upstream", "originalNoticeSha256", "sourceFingerprint") if key in entry}
        registered[identifier] = {
            **provenance,
            **font, "familyId": entry["family_id"], "aliases": entry.get("aliases", []),
            "languages": entry.get("languages", []), "classification": entry.get("classification", "unknown"),
            "source": entry["source"], "adapter": entry["adapter"], "sourceHash": entry.get("sha256"),
            "license": license_record,
        }
    registry = {"schema": VERSION, "version": digest(canonical(registered)), "fonts": registered}
    write_atomic(out / "private" / "catalog-quarantine.json", canonical(quarantined))
    write_atomic(out / "registry.json", canonical(registry))
    return registry


def materialize_delivery(root, version, identifiers):
    registry = json.loads(read_local(root, "registry.json", 48 * 1024 * 1024))
    if registry["version"] != version or not 0 < len(identifiers) <= 2:
        raise ValueError("Delivery request must identify the current catalog and at most two fonts")
    renditions = {}
    for identifier in identifiers:
        entry = registry["fonts"][identifier]
        license_record = entry["license"]
        if (not license_record["web"] or not license_record["conversion"]
                or license_record["id"] not in RENDER_LICENSES or not license_record.get("notice")):
            continue
        if entry["delivery"]:
            renditions[identifier] = entry["delivery"]
            continue
        data = read_local(root / "private", entry["analysis"]["file"], MAX_FONT_BYTES)
        if digest(data) != entry["sourceHash"]:
            raise ValueError("Font no longer matches its approved source hash")
        cache = root / "private" / (entry["sourceHash"] + f".woff2-{VERSION}.json")
        if cache.is_file():
            asset = json.loads(cache.read_bytes())
            path = root / "delivery" / asset["file"]
            if path.is_file() and digest(path.read_bytes()) == asset["sha256"]:
                renditions[identifier] = asset
                continue
        with parsed_font(data) as font:
            if "OS/2" not in font or font["OS/2"].fsType != 0:
                raise ValueError("Font embedding flags prohibit automated web delivery")
            asset = encode_delivery(font, root)
        write_atomic(cache, canonical(asset))
        renditions[identifier] = asset
    return renditions


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, nargs="?")
    parser.add_argument("output", type=Path, nargs="?")
    parser.add_argument("--materialize-delivery", nargs="+", metavar="REGISTRY VERSION FONT")
    parser.add_argument("--defer-discovered-delivery", action="store_true",
                        help="Build recognition specimens without converting all discovered faces for delivery")
    arguments = parser.parse_args()
    if arguments.materialize_delivery:
        folder, version, *identifiers = arguments.materialize_delivery
        print(json.dumps(materialize_delivery(Path(folder), version, identifiers)))
        raise SystemExit(0)
    if arguments.manifest is None or arguments.output is None:
        parser.error("Catalog compilation requires a manifest and output directory")
    entries = json.loads(arguments.manifest.read_bytes())
    registry = ingest(entries, arguments.manifest.parent, arguments.output,
                      defer_discovered_delivery=arguments.defer_discovered_delivery)
    print(json.dumps({"version": registry["version"], "fonts": len(registry["fonts"])}))
