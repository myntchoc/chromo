"""Compare font retrieval on rights-cleared, projected lettering."""

import argparse
import html
import json
from itertools import product
from pathlib import Path

from PIL import Image

from catalog import canonical, digest, specimen_mask, write_atomic
from recognize import MODEL, analyze

FACES = ("archivo", "cinzel", "oswald", "spacemono", "dmsans", "instrumentserif")
LABELS = ("COASTAL SIGNAL", "NORTH WINDOW", "SUMMER CURRENT")
SCALES = (.65, 1.0, 1.48)
UNKNOWN = ("bebasneue", "crimsontext")


def project(mask, scale):
    width, height = mask.size
    center = height / 2
    # Map a centered output trapezoid back onto the rectangular original.
    change = scale - 1
    return mask.transform((width, height * 2), Image.Transform.PERSPECTIVE,
                          (scale, 0, 0, change * center / width, 1, -center,
                           change / width, 0), resample=Image.Resampling.BICUBIC)


def run(root, output, validation=False):
    output.mkdir(parents=True, exist_ok=True)
    original = json.loads((root / "registry.json").read_bytes())
    fonts = original["fonts"]
    indexed = ("orbitron", "bungee", "atkinsonhyperlegible", "caveat") if validation else FACES
    withheld = ("spacemono", "instrumentserif") if validation else UNKNOWN
    renderable = {key: font for key, font in fonts.items() if font["familyId"] not in withheld and
                  (font["classification"] != "reading" or font["familyId"] in indexed)}
    scratch = output / "worker"
    scratch.mkdir(exist_ok=True)
    linked_assets = scratch / "private"
    assets = root / "private"
    if linked_assets.is_symlink() and linked_assets.resolve() != assets:
        raise ValueError("Evaluation output is already linked to another catalog")
    if not linked_assets.is_symlink():
        linked_assets.symlink_to(assets, target_is_directory=True)
    write_atomic(scratch / "registry.json", canonical(dict(original, fonts=renderable, version=digest(canonical(renderable)))))
    results = []
    specimens = (tuple(product(("RIVER ORBIT", "PAPER MONUMENT", "TIDE TABLE"), SCALES))
                 if validation else tuple(zip(LABELS, SCALES)))
    for face in (*indexed, *withheld):
        key = face + ".regular"
        font = (root / "private" / fonts[key]["analysis"]["file"]).read_bytes()
        for index, (label, scale) in enumerate(specimens):
            mask = specimen_mask(font, label)
            mask.thumbnail((660, 72), Image.Resampling.LANCZOS)
            warped = project(mask, scale)
            image = Image.new("RGB", (760, 440), "#f4ecde")
            image.paste("#182136", ((image.width - warped.width) // 2, 135), warped)
            path = output / f"{face}-{index}.png"
            image.save(path)
            grant = dict(file=path.name, sha256=digest(path.read_bytes()), source="owned",
                         evidence="Generated cover with pinned OFL face", analyze=True)
            regions = analyze(grant, output, scratch, label, "Fixture Artist")["regions"]
            titles = [region for region in regions if region["role"] == "album-title"]
            matches = {region["match"] for region in titles if region["match"]}
            selected = next(iter(matches)) if len(matches) == 1 else None
            expected = key if face not in withheld else None
            results.append(dict(image=path.name, font=key, title=label, rightScale=scale, expected=expected,
                                selected=selected, passMatch=selected == expected,
                                topCandidate=next((region["candidates"][0]["fontId"] for region in titles
                                                   if region["candidates"]), None), regions=titles))

    report = {"model": MODEL, "suite": "validation" if validation else "controlled", "results": results, "groups": {}}
    for group, cases in (
        ("upright", [case for case in results if case["expected"] and case["rightScale"] == 1]),
        ("perspective", [case for case in results if case["expected"] and case["rightScale"] != 1]),
        ("unknown", [case for case in results if not case["expected"]]),
    ):
        report["groups"][group] = {"correct": sum(case["passMatch"] for case in cases), "total": len(cases),
                                   "corrections": sum(any(region.get("perspective") for region in case["regions"])
                                                      for case in cases)}
        report["groups"][group]["detected"] = sum(bool(case["regions"]) for case in cases)
        report["groups"][group]["ranked"] = sum(case["topCandidate"] is not None for case in cases)
        if group != "unknown":
            report["groups"][group]["reranked_first_correct"] = sum(case["topCandidate"] == case["expected"] for case in cases)
            report["groups"][group]["retrieved_top_five"] = sum(any(
                candidate["fontId"] == case["expected"] and candidate["retrievalRank"] <= 5
                for region in case["regions"] for candidate in region["candidates"]) for case in cases)
    write_atomic(output / "perspective.json", canonical(report))
    write_atomic(output / "perspective.html", review(report).encode())
    return report


def review(report):
    cards = []
    for case in report["results"]:
        title = html.escape(case["title"])
        region = next(iter(case["regions"]), None)
        observed = region.get("perspective") if region else None
        estimate = f'{observed["rightHeightRatio"]:.2f}' if observed else "—"
        selected = html.escape(case["selected"] or "Withheld")
        candidate = html.escape(case["topCandidate"] or "—")
        cards.append(f"""<article><h2>{title}</h2>
        <img src="{html.escape(case['image'])}" alt="Generated lettering for {title}" width="760" height="440">
        <p>Source font · {html.escape(case['font'])}</p><p>Right edge scale · {case['rightScale']:.2f} · Estimate {estimate}</p>
        <p>First candidate · {candidate}</p><p>Accepted font · {selected}</p></article>""")
    data = html.escape(json.dumps(report["groups"], indent=2))
    return f"""<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Perspective recognition review</title>
    <style>body{{font:1rem/1.5 system-ui;margin:2rem;background:#181b29;color:#f9f2e9}}
    main{{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(22rem,100%),1fr))}}
    article{{background:#262a3a;padding:1rem}}img{{display:block;width:100%;height:auto}}</style>
    <h1>Perspective recognition review</h1><p>{html.escape(report['model'])} · Generated covers and pinned OFL fonts</p>
    <details><summary>Measured results</summary><pre>{data}</pre></details><main>{''.join(cards)}</main></html>"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("registry", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--validation", action="store_true", help="Cross new labels with all ratios and different families")
    options = parser.parse_args()
    result = run(options.registry.resolve(), options.output.resolve(), options.validation)
    print(json.dumps({"model": result["model"], "groups": result["groups"]}, indent=2))
