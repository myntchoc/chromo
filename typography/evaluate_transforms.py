"""Measure recognition on original rotated, connected, and artist lettering fixtures."""

import argparse
import json
import time
from pathlib import Path

from PIL import Image, ImageDraw

from catalog import canonical, digest, specimen_mask, write_atomic
from recognize import MODEL, analyze

BG = "#f4ecde"
INK = "#211930"
SAMPLES = (
    ("gentle-tilt", "oswald", "NORTH STATION", 15, "indexed"),
    ("reverse-tilt", "archivo", "SUMMER SIGNAL", -15, "indexed"),
    ("steep-tilt", "dmsans", "FROZEN HARBOR", 30, "indexed"),
    ("quarter-turn", "instrumentserif", "EASTERN WINDOW", 90, "indexed"),
    ("joined-display", "oswald", "NORTH STATION", 0, "connected"),
    ("artist-lettering", "orbitron", "MORNING GLASS", -90, "artist"),
    ("unindexed-tilt", "cinzel", "SILENT GARDEN", -15, "unknown"),
)


def render(root, fonts, family, label, angle, kind, path):
    font = fonts[family + ".regular"]
    source = (root / "private" / font["analysis"]["file"]).read_bytes()
    mask = specimen_mask(source, label)
    mask.thumbnail((485, 82), Image.Resampling.LANCZOS)
    artwork = Image.new("RGB", (620, 620), BG)
    x = (artwork.width - mask.width) // 2
    y = (artwork.height - mask.height) // 2
    artwork.paste(INK, (x, y), mask)
    if kind == "connected":
        trim = mask.height // 6
        ImageDraw.Draw(artwork).line((x + trim, y + mask.height - trim,
                                     x + mask.width - trim, y + mask.height - trim), fill=INK, width=4)
    artwork.rotate(angle, resample=Image.Resampling.BICUBIC, fillcolor=BG).save(path)


def run(root, output):
    output.mkdir(parents=True, exist_ok=True)
    catalog = json.loads((root / "registry.json").read_bytes())
    fonts = catalog["fonts"]
    selected = {key: value for key, value in fonts.items()
                if value["familyId"] != "cinzel" and value["classification"] != "reading"}
    scratch = output / "worker"
    scratch.mkdir(exist_ok=True)
    if not (scratch / "private").exists():
        (scratch / "private").symlink_to(root / "private", target_is_directory=True)
    write_atomic(scratch / "registry.json", canonical(dict(catalog, fonts=selected, version=digest(canonical(selected)))))
    results = []
    for case, family, label, angle, kind in SAMPLES:
        path = output / f"{case}.png"
        render(root, fonts, family, label, angle, kind, path)
        title, artist = ("No Lettering Title", label) if kind == "artist" else (label, "Original Fixture")
        grant = dict(file=path.name, sha256=digest(path.read_bytes()), source="owned",
                     evidence="Original synthetic fixture with a pinned OFL typeface", analyze=True)
        start = time.monotonic()
        report = analyze(grant, output, scratch, title, artist)
        expected_role = "artist-name" if kind == "artist" else "album-title"
        relevant = [region for region in report["regions"] if region["role"] == expected_role]
        region = relevant[0] if relevant else None
        accepted = [item for item in report["regions"] if item["match"] is not None]
        source_font = family + ".regular"
        top_five = bool(region and any(candidate["fontId"] == source_font for candidate in region["candidates"][:5]))
        orientation_ok = bool(region and abs(region["orientation"] - angle) <= 6)
        correct = bool(orientation_ok and (
            (kind == "indexed" and region["match"] == source_font) or
            (kind == "connected" and not accepted and region["classification"] == "connected-lettering") or
            (kind == "artist" and region["text"] == label and region["match"] == source_font
             and not any(item["role"] == "album-title" for item in report["regions"])) or
            (kind == "unknown" and not accepted)
        ))
        results.append(dict(case=case, expected=kind, title=title, artist=artist, sourceFont=source_font,
                            orientation=angle, orientationCorrect=orientation_ok, rerankedTopFive=top_five, passed=correct,
                            image=path.name, durationMs=round(1000 * (time.monotonic() - start)), regions=report["regions"]))
    known = [case for case in results if case["expected"] == "indexed"]
    report = {"model": MODEL, "cases": results, "metrics": {
        "expected_outcomes": [sum(case["passed"] for case in results), len(results)],
        "orientation": [sum(case["orientationCorrect"] for case in results), len(results)],
        "indexed_top_five_reranked": [sum(case["rerankedTopFive"] for case in known), len(known)],
    }}
    write_atomic(output / "transforms.json", canonical(report))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("registry", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--check", action="store_true", help="Exit nonzero on a regression in the controlled cases")
    options = parser.parse_args()
    report = run(options.registry.resolve(), options.output.resolve())
    for case in report["cases"]:
        regions = [(r["role"], r["orientation"], r["classification"], r["match"]) for r in case["regions"]
                   if r["role"] in ("album-title", "artist-name")]
        print(case["case"], regions, case["durationMs"], "ms")
    print(json.dumps(report["metrics"], sort_keys=True))
    if options.check and not all(case["passed"] for case in report["cases"]):
        raise SystemExit(1)
