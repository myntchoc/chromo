"""Generate original test covers and measure real OCR, retrieval, and rejection."""

import argparse
import html
import json
import resource
import time
from pathlib import Path
from statistics import median

from PIL import Image, ImageDraw

from catalog import canonical, digest, specimen_mask, write_atomic
from recognize import MODEL, analyze

CALIBRATION = ["archivo", "instrumentserif", "spacemono", "orbitron", "caveat"]
HELD_OUT = ["dmsans", "oswald", "cinzel", "bungee", "atkinsonhyperlegible"]
UNKNOWN = ["crimsontext", "bebasneue"]
COLORS = [("#102036", "#fef4e1"), ("#f2bf45", "#1a2034"), ("#1b4934", "#e5f6d8")]
LABELS = {
    "calibration": ["SIGNAL ROOM", "WESTERN LIGHT", "DAYBREAK RADIO"],
    "evaluation": ["MORNING LIGHT", "NORTH WINDOW", "COLD HORIZON"],
}


FRESH_LABELS = [
    "RIVER AT DAWN", "Paper Satellites", "Quiet Signals", "HARBOR BELLS",
    "After the Tide", "SMALL HOURS", "Summer Line", "A WINTER GARDEN",
]


def cover(root, fonts, face, title, variant, path, fresh=False):
    layout = variant % len(COLORS)
    background, foreground = COLORS[layout]
    composition = Image.new("RGB", (800, 600), background)
    draw = ImageDraw.Draw(composition)
    if layout == 0:
        draw.rectangle((54, 48, 740, 548), outline=foreground, width=3)
        draw.arc((530, 350, 715, 535), 35, 295, fill=foreground, width=8)
    elif layout == 1:
        for offset in range(4):
            draw.line(((555 + offset * 12, 529), (725, 367 + offset * 12)), fill=foreground, width=4)
    else:
        draw.ellipse((422, 370, 650, 560), outline=foreground, width=7)
        draw.ellipse((502, 440, 635, 555), outline=foreground, width=2)
    if face:
        data = (root / "private" / fonts[f"{face}.regular"]["analysis"]["file"]).read_bytes()
        mask = specimen_mask(data, title)
        available = (560, 630, 480, 680)[variant % 4] if fresh else 596
        scale = min(1.25, available / mask.width)
        mask = mask.resize((round(mask.width * scale), round(mask.height * scale)), Image.Resampling.LANCZOS)
        x = (composition.width - mask.width) // 2 if fresh else 102
        y = 118 + variant * 19 if fresh else 140 + 20 * variant
        composition.paste(foreground, (x, y), mask)
    composition.save(path)


def stats(results, split):
    items = [entry for entry in results if entry["split"] == split]
    known = [entry for entry in items if entry["expect"] == "indexed"]
    unknown = [entry for entry in items if entry["expect"] == "unknown"]
    blanks = [entry for entry in items if entry["expect"] == "blank"]
    accepted = [entry for entry in items if entry["selected"]]
    return {
        "samples": len(items),
        "top5_retrieval": [sum(any(candidate["fontId"] == entry["font"] and candidate["retrievalRank"] <= 5
                                  for candidate in entry["candidates"]) for entry in known), len(known)],
        "top5_reranked": [sum(any(candidate["fontId"] == entry["font"] for candidate in entry["candidates"][:5])
                                 for entry in known), len(known)],
        "high_confidence_precision": [sum(entry["selected"] == entry["font"] and entry["expect"] == "indexed"
                                          for entry in accepted), len(accepted)],
        "unknown_font_rejection": [sum(entry["selected"] is None for entry in unknown), len(unknown)],
        "blank_cover_rejection": [sum(entry["selected"] is None for entry in blanks), len(blanks)],
        "indexed_accepted": [sum(entry["selected"] == entry["font"] for entry in known), len(known)],
        "title_region_recall": [sum(entry["titleRegion"] is not None for entry in known), len(known)],
        "title_transcription_case_insensitive": [sum(entry["titleRegion"] is not None and
            entry["titleRegion"]["text"].casefold() == entry["title"].casefold() for entry in known), len(known)],
        "median_analysis_ms": median(entry["ms"] for entry in items) if items else None,
    }


def run(root, output, fresh=False):
    output.mkdir(parents=True, exist_ok=True)
    original = json.loads((root / "registry.json").read_bytes())
    fonts = original["fonts"]
    evaluation_catalog = dict(original, fonts={key: value for key, value in fonts.items()
                                               if value["familyId"] not in UNKNOWN and (value["classification"] != "reading" or value["familyId"] == "atkinsonhyperlegible")})
    evaluation_catalog["version"] = digest(canonical(evaluation_catalog["fonts"]))
    scratch = output / "worker"
    scratch.mkdir(exist_ok=True)
    for directory in ("private", "delivery"):
        link = scratch / directory
        if not link.is_symlink():
            link.symlink_to((root / directory).resolve(), target_is_directory=True)
    write_atomic(scratch / "registry.json", canonical(evaluation_catalog))

    results = []
    splits = [("evaluation", HELD_OUT + UNKNOWN + [None])]
    if not fresh:
        splits.insert(0, ("calibration", CALIBRATION))
    for split, group in splits:
        for face in group:
            for variant, label in enumerate(FRESH_LABELS if fresh else LABELS[split]):
                case = f"{face or 'no-lettering'}-{variant + 1}"
                path = output / (case + ".png")
                cover(root, fonts, face, label, variant, path, fresh)
                grant = {"source": "owned", "analyze": True, "evidence": "Original generated benchmark cover",
                         "file": path.name, "sha256": digest(path.read_bytes())}
                start = time.monotonic()
                evidence = analyze(grant, output, scratch, label, "Fixture Artist")
                duration = round((time.monotonic() - start) * 1000)
                region = next((region for region in evidence["regions"] if region["role"] == "album-title"), None)
                candidates = region["candidates"] if region else []
                selected = region["match"] if region else None
                specimen = None
                if selected:
                    specimen = case + "-specimen.png"
                    source = root / "private" / fonts[selected]["analysis"]["file"]
                    reference = specimen_mask(source.read_bytes(), label)
                    reference.thumbnail((650, 110))
                    sample = Image.new("RGB", (680, 140), "#131b29")
                    sample.paste("#f0f3fa", (15, 15), reference)
                    sample.save(output / specimen)
                results.append({"id": case, "split": split, "title": label, "font": f"{face}.regular" if face else None,
                                "image": path.name, "titleRegion": region, "candidates": candidates, "selected": selected, "specimen": specimen, "ms": duration,
                                "expect": "blank" if not face else "unknown" if face in UNKNOWN else "indexed"})
    summary = {
        "model": MODEL, "catalog": evaluation_catalog["version"], "suite": "fresh-labels" if fresh else "original",
        "calibration": stats(results, "calibration"), "evaluation": stats(results, "evaluation"),
        "worker_python_peak_rss_native_units": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        "ocr_child_peak_rss_native_units": resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss,
    }
    write_atomic(output / "recognition.json", canonical({"summary": summary, "cases": results}))
    write_atomic(output / "recognition.html", review(results, summary).encode())
    return summary


def review(results, summary):
    rows = []
    for entry in results:
        region = entry["titleRegion"]
        bounds = region["bounds"] if region else None
        overlay = ""
        if bounds:
            left, top, right, bottom = (100 * number for number in bounds)
            overlay = f'<span class="bounds" style="left:{left}%;top:{top}%;width:{right-left}%;height:{bottom-top}%"></span>'
        candidates = ", ".join(f'{item["fontId"]} ({item["similarity"]:.2f})' for item in entry["candidates"][:5]) or "None"
        classification = region["classification"] if region else "no-title-region"
        confidence = "strong" if region and region["ocrConfidence"] >= .80 else "weak" if region else "absent"
        specimen = (f'<img src="{entry["specimen"]}" alt="Rendered specimen for {html.escape(entry["selected"])}" width="680" height="140">'
                    if entry["specimen"] else "")
        row = f"""<article data-result="{html.escape('visual-match' if entry['selected'] else 'neutral-fallback')}"
            data-script="{('Latin' if region else 'Unknown')}" data-split="{entry['split']}"
            data-confidence="{confidence}" data-classification="{classification}"
            data-failure="{str(entry['selected'] != (entry['font'] if entry['expect'] == 'indexed' else None)).lower()}">
        <h2>{html.escape(entry['title'])}</h2><figure><img src="{entry['image']}" alt="Generated artwork for {html.escape(entry['title'])}" width="800" height="600">{overlay}</figure>
        {specimen}<dl><dt>Source face</dt><dd>{html.escape(entry['font'] or 'No lettering')}</dd>
        <dt>Selected candidate</dt><dd>{html.escape(entry['selected'] or 'Rejected')}</dd>
        <dt>Lettering evidence</dt><dd>{classification} · {confidence} OCR</dd>
        <dt>Ranked candidates and similarities</dt><dd>{html.escape(candidates)}</dd>
        <dt>Worker duration</dt><dd>{entry['ms']} ms</dd></dl></article>"""
        rows.append(row)
    return """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Chromo typography recognition review</title>
    <style>body{font:1rem/1.5 system-ui;margin:2rem;max-width:85rem;background:#101426;color:#f4f4fa}
    #cases{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(19rem,100%),1fr));gap:1rem}
    article{padding:1rem;background:#252840;border-radius:.5rem}figure{margin:0;position:relative}
    img{display:block;width:100%;height:auto}.bounds{position:absolute;outline:2px solid #56eefa}
    pre{white-space:pre-wrap}dt{font-weight:650}dd{margin:0 0 .45rem}</style>
    <h1>Chromo typography recognition review</h1><p>Original generated covers with licensed type samples.
    Similarities summarize model agreement. They have no interpretation as accuracy percentages.</p>""" + (
        "<details><summary>Measured results</summary><pre>" + html.escape(json.dumps(summary, indent=2)) + "</pre></details>" +
        """<p><label>Resolution <select id="resultFilter"><option value="">All</option><option>visual-match</option><option>neutral-fallback</option></select></label>
        <label>Split <select id="splitFilter"><option value="">All</option><option>calibration</option><option>evaluation</option></select></label>
        <label>Script <select id="scriptFilter"><option value="">All</option><option>Latin</option><option>Unknown</option></select></label>
        <label>OCR confidence <select id="confidenceFilter"><option value="">All</option><option>strong</option><option>weak</option><option>absent</option></select></label>
        <label>Lettering <select id="classificationFilter"><option value="">All</option><option>typeface-like</option><option>unresolved-lettering</option><option>connected-lettering</option><option>unclassified</option><option>no-title-region</option></select></label>
        <label><input type="checkbox" id="failures">Show misses</label></p>
        <main id="cases">""" + "".join(rows) + """</main><script>
        const filters = Object.fromEntries(["result","split","script","confidence","classification"].map(key=>[key,document.getElementById(key+"Filter")]));
        const failures = document.getElementById("failures");
        document.querySelectorAll("select,input").forEach(control=>control.addEventListener("change",()=>{
          document.querySelectorAll("article").forEach(card=>{card.hidden = Object.entries(filters).some(([key,input])=>
            input.value && card.dataset[key]!==input.value) || (failures.checked && card.dataset.failure!=="true");});
        }));</script></html>"""
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("registry", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--fresh-labels", action="store_true")
    args = parser.parse_args()
    print(json.dumps(run(args.registry.resolve(), args.output.resolve(), args.fresh_labels), indent=2))
