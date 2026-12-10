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
    ("artist-wordmark", "orbitron", "MORNING GLASS", 0, "artist"),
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
        results.append(dict(case=case, expected=kind, title=title, artist=artist, sourceFont=family + ".regular",
                            orientation=angle, image=path.name, durationMs=round(1000 * (time.monotonic() - start)),
                            regions=report["regions"]))
    report = {"model": MODEL, "cases": results}
    write_atomic(output / "transforms.json", canonical(report))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("registry", type=Path)
    parser.add_argument("output", type=Path)
    options = parser.parse_args()
    report = run(options.registry.resolve(), options.output.resolve())
    for case in report["cases"]:
        regions = [(r["role"], r["orientation"], r["classification"], r["match"]) for r in case["regions"]
                   if r["role"] in ("album-title", "artist-name")]
        print(case["case"], regions, case["durationMs"], "ms")
