"""Combine separately measured OCR, profiles, and player captures in a local review."""

import argparse
import html
import json
import math
from pathlib import Path
from urllib.parse import quote, urlsplit

from catalog import canonical, digest, write_atomic
from evaluate_corpus import CONFIDENT_TITLE_OCR, overlaps, title_regions, validate_cases

FILTERS = {
    "method": "Resolution",
    "confidence": "OCR confidence",
    "script": "Script",
    "classification": "Lettering",
    "outcome": "Outcome",
}
NO_PROFILE = "Profile not captured"


def escape(value):
    return html.escape(str(value), quote=True)


def image_path(root, directory, filename):
    if not filename or Path(filename).name != filename or not filename.endswith(".png"):
        raise ValueError("Expected a local generated PNG")
    path = (directory / filename).resolve(strict=True)
    relative = path.relative_to(root)
    return path, quote(relative.as_posix())


def licensed_reference(artwork):
    link = artwork["evidence"]
    parsed = urlsplit(link)
    if (parsed.scheme, parsed.netloc, parsed.path) != ("https", "commons.wikimedia.org", "/w/index.php"):
        raise ValueError("Expected a reviewed Commons source")
    return f'<a href="{escape(link)}">Authorized artwork reference</a> · {escape(artwork["creator"])} · {escape(artwork["license"])}'


def bounds_style(region):
    left, top, right, bottom = region["bounds"]
    if not all(math.isfinite(n) for n in (left, top, right, bottom)) or not (0 <= left <= right <= 1 and 0 <= top <= bottom <= 1):
        raise ValueError("Invalid normalized artwork bounds")
    return f"left:{left:.2%};top:{top:.2%};width:{right-left:.2%};height:{bottom-top:.2%}"


def evidence(regions):
    if not regions:
        return "<p>No OCR regions.</p>"
    rows = []
    for region in regions:
        candidates = "".join(f"<li>{escape(item['fontId'])} · {item['similarity']:.3f} · retrieval rank "
                             f"{item['retrievalRank']}</li>" for item in region["candidates"])
        coordinates = ", ".join(f"{value:.3f}" for value in region["bounds"])
        rows.append(f"<li><strong dir='auto'>{escape(region['text'])}</strong> · {escape(region['role'])} · "
                    f"{region['ocrConfidence']:.0%} OCR · {escape(region['classification'])}"
                    f"{' · ' + escape(region['association']) if region.get('association') else ''}"
                    f"<br>Bounds {coordinates} · {region['orientation']}°"
                    + (f"<br>Accepted {escape(region['match'])}" if region["match"] else "")
                    + (f"<ul>{candidates}</ul>" if candidates else "") + "</li>")
    return f"<details><summary>OCR regions and candidate rankings ({len(rows)})</summary><ol>{''.join(rows)}</ol></details>"


def article(title, origin, regions, profile, defects, content):
    titles = title_regions(regions)
    score = max((region["ocrConfidence"] for region in titles), default=None)
    role = profile["roles"].get("album-title", {}) if profile else {}
    method = role.get("method", NO_PROFILE)
    facets = {
        "method": [method],
        "confidence": ["Absent" if score is None else "High (≥80%)" if score >= CONFIDENT_TITLE_OCR else "Below 80%"],
        "script": sorted({script for row in titles for script in row["scripts"]}) or ["Unidentified"],
        "classification": sorted({row["classification"] for row in titles}) or ["No title region"],
        "outcome": ["Needs review" if defects else "No automated finding"],
    }
    attrs = " ".join(f'data-{key}="{escape(json.dumps(values, ensure_ascii=False))}"' for key, values in facets.items())
    direction = ""
    if profile:
        direction = "<p>" + " · ".join(f"{escape(k.title())} {escape(profile['direction'][k])}"
                                         for k in ("material", "width", "slant", "tracking", "texture", "composition", "motion")) + "</p>"
        version = profile.get("modelVersion") or "No inference"
        font = role.get("font", {}).get("family")
        direction = f"<p>Persisted album-title profile · {escape(version)}" + (f" · {escape(font)}" if font else "") + "</p>" + direction
    findings = "".join(f"<li>{escape(defect)}</li>" for defect in defects)
    return (facets, f"""<article {attrs}>
      <header><p class="origin">{escape(origin)}</p><h2 dir="auto">{escape(title)}</h2><p>{escape(method.replace('-', ' '))}</p></header>
      {content}{direction}{f'<ul class="findings">{findings}</ul>' if findings else ''}
      {evidence(regions)}</article>""")


def read_json(path):
    return json.loads(path.read_bytes())


def licensed_cases(corpus, manifest):
    cases = manifest["cases"]
    if manifest["version"] != 1 or corpus["manifestSha256"] != digest(canonical(manifest)):
        raise ValueError("Corpus report does not match the reviewed manifest")
    validate_cases(cases)
    annotations = [{key: value for key, value in case.items() if key not in ("regions", "durationMs")}
                   for case in corpus["cases"]]
    if annotations != cases:
        raise ValueError("Corpus report changed the reviewed artwork or annotations")
    return corpus["cases"]


def load_corpus_reports(inputs):
    cases, models = [], []
    for manifest_path, report_path in inputs:
        corpus = read_json(report_path)
        model = corpus["model"]
        cases.extend((case, model) for case in licensed_cases(corpus, read_json(manifest_path)))
        if model not in models:
            models.append(model)
    validate_cases([case for case, _ in cases])
    return cases, models


def corpus_findings(case):
    regions = case["regions"]
    titles = title_regions(regions)
    findings = []
    if case["titleExpectation"] == "printed" and not titles:
        findings.append("OCR did not associate the printed title with the release.")
    if case["titleExpectation"] == "absent" and titles:
        findings.append("OCR associated a title on a cover annotated as title-absent.")
    if any(not any(overlaps(region["bounds"], box) for region in titles) for box in case.get("titleBounds", [])):
        findings.append("No associated title region overlapped at least one annotated box at 50% intersection over union.")
    accepted = {region["match"] for region in titles if region["match"]}
    label = case.get("typeface", {})
    if label.get("kind") == "indexed" and accepted != {label["fontId"]}:
        findings.append("The accepted face did not agree with the independently documented attribution.")
    if label.get("kind") == "outside-catalog" and accepted:
        findings.append("OCR accepted an in-catalog face for independently documented outside-catalog lettering.")
    if accepted and not label:
        findings.append("The accepted face has no independent typeface label.")
    return findings


def generate(root, recognition_path, corpus_path, profile_paths, additional_corpora=()):
    recognition = read_json(recognition_path)
    manifest = Path(__file__).with_name("corpus-independent.json")
    cases, models = load_corpus_reports([(manifest, corpus_path), *additional_corpora])
    captures = read_json(root / "player-comparisons.json")
    profiles = {}
    for path in profile_paths:
        profile = read_json(path)["profile"]
        checksum = profile["edition"]["artworkHash"]
        if checksum in profiles:
            raise ValueError("Supply at most one persisted profile per artwork hash")
        profiles[checksum] = profile
    controls = {item["id"]: item for item in recognition["cases"]}
    articles = []
    for fixture in dict.fromkeys(view["fixture"] for view in captures):
        item = controls[fixture]
        fixture_views = [view for view in captures if view["fixture"] == fixture]
        filename, ref = image_path(root, recognition_path.parent, item["image"])
        original, _ = image_path(root, root, item["image"])
        checksum = digest(filename.read_bytes())
        if digest(original.read_bytes()) != checksum:
            raise ValueError("Player and OCR fixture artwork differs")
        regions = [item["titleRegion"]] if item["titleRegion"] else []
        overlays = "".join(f'<span aria-hidden="true" style="{bounds_style(region)}"></span>' for region in regions)
        artwork = f'<figure><div class="artwork"><img src="{ref}" alt="Generated cover artwork">{overlays}</div><figcaption>OCR on generated artwork</figcaption></figure>'
        if item["specimen"]:
            _, ref = image_path(root, recognition_path.parent, item["specimen"])
            artwork += f'<figure><img src="{ref}" alt="Specimen for {escape(item["selected"])}"><figcaption>Accepted OCR comparison specimen · {escape(item["selected"])}</figcaption></figure>'
        views = []
        defects = []
        if item["expect"] == "indexed" and item["selected"] != item["font"]:
            defects.append("The recognition benchmark did not accept the known source face.")
        if item["expect"] in ("unknown", "blank") and item["selected"]:
            defects.append("The recognition benchmark accepted a face on an unknown or blank control.")
        if item["expect"] == "blank" and regions:
            defects.append("OCR associated title lettering with a blank control.")
        for device in ("desktop", "mobile"):
            for version in ("before", "after"):
                view = next(v for v in fixture_views if (v["device"], v["version"]) == (device, version))
                _, ref = image_path(root, root, view["file"])
                label = f"{device.title()} · {'Previous' if version == 'before' else 'Updated'}"
                style = " · ".join(escape(value) for value in (view.get("font"), view.get("material")) if value)
                views.append(f'<figure><a href="{ref}"><img loading="lazy" src="{ref}" alt="{label} player capture"></a><figcaption>{label}'
                             + (f' · {style}' if style else "") + "</figcaption></figure>")
                if view["clips"] or view["overflow"]:
                    defects.append(f"{label} had measured horizontal clipping or overflow.")
        comparison = f'<details open><summary>Desktop and mobile player comparison</summary><p>Font and material in the captions describe the captured track title.</p><div class="views">{"".join(views)}</div></details>'
        articles.append(article(fixture_views[0]["album"], "Generated player fixture", regions, profiles.get(checksum),
                                defects, f'<div class="artwork-pair">{artwork}</div>{comparison}'))
    for case, model in cases:
        profile = profiles.get(case["artwork"]["sha256"])
        context = f'<p>{licensed_reference(case["artwork"])}</p>'
        if edition := case.get("edition"):
            context += f'<p>Edition <span dir="auto">{escape(edition)}</span></p>'
        if case["titleExpectation"] == "printed":
            context += f'<p>Reference title <strong dir="auto">{escape(case["printedTitle"])}</strong></p>'
        origin = f'Licensed artwork · {case["split"]}'
        if len(models) > 1:
            origin += f" · {model}"
        articles.append(article(case["title"], origin, case["regions"], profile, corpus_findings(case), context))
    model_description = ", ".join(dict.fromkeys([recognition["summary"]["model"], *models]))
    return render(articles, model_description)


def render(articles, model_description):
    controls = []
    for key, label in FILTERS.items():
        values = sorted({value for facets, _ in articles for value in facets[key]})
        options = "".join(f'<option value="{escape(value)}">{escape(value.replace("-", " "))}</option>' for value in values)
        controls.append(f'<label>{label}<select name="{key}"><option value="">All</option>{options}</select></label>')
    template = Path(__file__).with_name("review.html").read_text()
    return template.replace("{{controls}}", "".join(controls)).replace("{{count}}", str(len(articles))).replace(
        "{{models}}", escape(model_description)
    ).replace("{{articles}}", "".join(body for _, body in articles))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("recognition", type=Path)
    parser.add_argument("corpus", type=Path)
    parser.add_argument("profiles", nargs="*", type=Path)
    parser.add_argument("--additional-corpus", action="append", type=Path, nargs=2, default=[],
                        metavar=("MANIFEST", "REPORT"), help="Add a benchmark and its reviewed manifest")
    args = parser.parse_intermixed_args()
    root = args.root.resolve(strict=True)
    write_atomic(root / "typography-review.html",
                 generate(root, args.recognition, args.corpus, args.profiles, args.additional_corpus).encode())
