"""Combine separately measured OCR, profiles, and player captures in a local review."""

import argparse
import html
import json
import math
import re
from pathlib import Path
from urllib.parse import quote, urlsplit

from catalog import canonical, digest, write_atomic
from evaluate_corpus import CONFIDENT_TITLE_OCR, overlaps, title_regions, validate_cases
from recognize import specimen_text
from review_specimens import approved_specimen, player_specimens, specimen_catalogs

FILTERS = {
    "method": "Resolution",
    "knowledge": "Attribution evidence",
    "delivery": "Original font delivery",
    "edition": "Edition lookup",
    "confidence": "OCR confidence",
    "script": "Script",
    "classification": "Lettering",
    "outcome": "Outcome",
}
DELIVERY_LABELS = {
    "available": "Original authorized for delivery",
    "catalog-unavailable": "Active catalog unavailable",
    "not-in-catalog": "Original absent from active catalog",
    "no-delivery-asset": "Authorized original delivery unavailable",
    "invalid-asset-metadata": "Original delivery metadata invalid",
    "missing-glyphs": "Original lacks required glyphs",
}
NO_PROFILE = "Profile not captured"
PLAYER_VIEWS = [(device, version) for device in ("desktop", "mobile") for version in ("before", "after")]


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


def candidate_images(root, catalog, regions, title):
    if catalog is None:
        return {}
    images = {}
    for index, region in enumerate(regions):
        if region["role"] != "album-title":
            continue
        text = specimen_text(region["text"], title, region["scripts"])
        for candidate in region["candidates"][:3]:
            path = approved_specimen(root, catalog, text, candidate)
            if path is not None:
                images[index, candidate["fontId"]] = quote(path.relative_to(root).as_posix())
    return images


def evidence(regions, images):
    if not regions:
        return "<p>No OCR regions.</p>"
    rows = []
    for index, region in enumerate(regions):
        candidates = []
        for item in region["candidates"]:
            font_id = item["fontId"]
            candidate = f"{escape(font_id)} · {item['similarity']:.3f} · retrieval rank {item['retrievalRank']}"
            if ref := images.get((index, font_id)):
                axes = " · ".join(f"{escape(tag)} {value:g}" for tag, value in sorted(item["axes"].items()))
                if axes:
                    candidate += f" · {axes}"
                candidate += f'<img loading="lazy" src="{ref}" alt="Candidate specimen for {escape(font_id)}" width="640" height="120">'
            candidates.append(f"<li>{candidate}</li>")
        coordinates = ", ".join(f"{value:.3f}" for value in region["bounds"])
        rows.append(f"<li><strong dir='auto'>{escape(region['text'])}</strong> · {escape(region['role'])} · "
                    f"{region['ocrConfidence']:.0%} OCR · {escape(region['classification'])}"
                    f"{' · ' + escape(region['association']) if region.get('association') else ''}"
                    f"<br>Bounds {coordinates} · {region['orientation']}°"
                    + (f"<br>Accepted {escape(region['match'])}" if region["match"] else "")
                    + (f"<ul>{''.join(candidates)}</ul>" if candidates else "") + "</li>")
    return f"<details><summary>OCR regions and candidate rankings ({len(rows)})</summary><ol>{''.join(rows)}</ol></details>"


def profile_knowledge(profile):
    facets, delivery_facets, roles = set(), set(), []
    for key, role in profile["roles"].items():
        identification = role.get("identification", {})
        claims = identification.get("claims", [])
        status = identification.get("status")
        if status == "verified":
            facets.add("Verified attribution")
        elif status == "conflicting":
            facets.add("Conflicting evidence")
        if any(claim["tier"] == "documented" and claim["status"] == "reviewed" for claim in claims):
            facets.add("Documented original")
        evidence_rows = []
        for claim in claims:
            source = claim["source"]
            parsed = urlsplit(source)
            citation = (f'<a href="{escape(source)}">Source</a>'
                        if parsed.scheme == "https" and parsed.hostname else "Source unavailable")
            variant = f" · {escape(claim['variant'])}" if claim.get("variant") else ""
            summary = claim.get("evidenceSummary") or claim["note"]
            evidence_rows.append(f"<li>{escape(claim['fontId'])}{variant} · {escape(claim['tier'])}"
                                 f" · {escape(claim['status'])} · {citation}<p>{escape(summary)}</p></li>")
        selected = role.get("font") or {}
        lettering = role.get("lettering") or {}
        substitute = role.get("substitute") or {}
        resolution = [role["method"].replace("-", " ")]
        if selected:
            resolution.append(f"{selected['family']} {selected['variant']}")
        if lettering:
            resolution.append(f"{lettering['classification']} · {lettering['license']}")
        if substitute:
            resolution.extend([substitute["originalFamily"], substitute["reason"]])
        if status:
            resolution.append(f"Attribution {status}")
        if delivery := DELIVERY_LABELS.get(role.get("originalDelivery")):
            resolution.append(delivery)
            delivery_facets.add(delivery)
        rendered = " · ".join(map(escape, resolution))
        sources = f"<ul>{''.join(evidence_rows)}</ul>" if evidence_rows else ""
        roles.append(f"<li><strong>{escape(key.replace('-', ' ').capitalize())}</strong> · {rendered}{sources}</li>")
    edition = profile["edition"]
    edition_evidence = f"<p>{escape(edition['evidence'])}</p>" if edition.get("evidence") else ""
    details = (f"<details><summary>Resolved edition and role decisions</summary>"
               f"<p>{escape(edition['edition'])} · {escape(edition['key'])}</p>"
               f"{edition_evidence}<ul>{''.join(roles)}</ul></details>")
    return sorted(facets) or ["No reviewed attribution shown"], sorted(delivery_facets) or ["Delivery status unavailable"], details


def article(title, origin, regions, profile, defects, content, images=None, edition_lookup=None, human_review=None):
    titles = title_regions(regions)
    score = max((region["ocrConfidence"] for region in titles), default=None)
    role = profile["roles"].get("album-title", {}) if profile else {}
    method = role.get("method", NO_PROFILE)
    methods = sorted({value["method"] for value in profile["roles"].values()}) if profile else []
    knowledge, delivery, profile_details = profile_knowledge(profile) if profile else ([NO_PROFILE], [NO_PROFILE], "")
    facets = {
        "method": methods or [NO_PROFILE],
        "knowledge": knowledge,
        "delivery": delivery,
        "edition": [edition_lookup or ("Resolved edition" if profile else "Lookup not captured")],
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
    if edition_lookup:
        human_status = ""
    elif human_review:
        baseline = escape(human_review["baselineBuild"])
        candidate = escape(human_review["candidateBuild"])
        human_status = (f"<p>Human review for builds <code>{baseline}</code> and <code>{candidate}</code>"
                        f" · {human_review['pairedScores']} complete score pairs"
                        f" · {human_review['pairedJudgments']} compatibility pairs</p>")
    else:
        human_status = "<p>Human review pending</p>"
    findings = "".join(f"<li>{escape(defect)}</li>" for defect in defects)
    return (facets, f"""<article {attrs}>
      <header><p class="origin">{escape(origin)}</p><h2 dir="auto">{escape(title)}</h2><p>{escape(method.replace('-', ' '))}</p></header>
      {content}{direction}{profile_details}{human_status}{f'<ul class="findings">{findings}</ul>' if findings else ''}
      {evidence(regions, images or {})}</article>""")


def unresolved_edition_article(inspection):
    references = inspection["editionLookup"]
    if inspection["profile"] is not None or not 2 <= len(references) <= 8:
        raise ValueError("Expected an unsuccessful inspection with 2 to 8 edition references")
    editions = {ref["editionKey"] for ref in references if ref["editionKey"] is not None}
    if len(editions) > 1:
        outcome = "Conflicting edition references"
    elif any(ref["editionKey"] is None for ref in references):
        outcome = "Unresolved edition reference"
    else:
        outcome = "Unresolved edition lookup"
    rows = [f"<li>{escape(ref['provider'])} · {escape(ref['id'])} · "
            f"{escape(ref['editionKey'] or 'No edition resolved')}</li>" for ref in references]
    context = "<p>The combined request returned no profile.</p><ul>" + "".join(rows) + "</ul>"
    return article(outcome, "Edition lookup inspection", [], None, [outcome], context, edition_lookup=outcome)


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
        cases.extend((case, model, corpus["catalogVersion"]) for case in licensed_cases(corpus, read_json(manifest_path)))
        if model not in models:
            models.append(model)
    validate_cases([case for case, _, _ in cases])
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


def licensed_comparisons(root, paths, cases, profiles):
    by_id = {case["id"]: case for case, _, _ in cases}
    comparisons = {}
    for report_path in paths:
        views = read_json(report_path)
        build_pairs = [{(view["build"], view["servedBundleSha256"]) for view in views if view["version"] == version}
                       for version in ("before", "after")]
        if any(len(pairs) != 1 for pairs in build_pairs):
            raise ValueError("Capture must use one distinct served build per version")
        (before_commit, before_bundle), (after_commit, after_bundle) = (next(iter(pairs)) for pairs in build_pairs)
        if before_commit == after_commit or before_bundle == after_bundle:
            raise ValueError("Capture must use one distinct served build per version")
        for view in views:
            fixture = view["fixture"]
            case = by_id.get(fixture)
            if case is None:
                raise ValueError(f"Capture has no matching licensed corpus case: {fixture}")
            checksum = case["artwork"]["sha256"]
            filename, _ = image_path(root, report_path.parent, view["file"])
            if (view["album"] != case["title"] or view["artworkSha256"] != checksum or view["coverMasked"] is not True
                    or not re.fullmatch(r"[a-f0-9]{40}", view["build"]) or not re.fullmatch(r"[a-f0-9]{64}", view["servedBundleSha256"])
                    or digest(filename.read_bytes()) != view["screenshotSha256"]):
                raise ValueError(f"Capture differs from its licensed case or screenshot lock: {fixture}")
            if view["version"] == "after":
                profile = profiles.get(checksum)
                method = profile["roles"].get("album-title", {}).get("method") if profile else None
                if not profile or profile.get("status") != "resolved" or profile["id"] != view["profileId"] or method != view["albumMethod"]:
                    raise ValueError(f"Capture has no matching resolved profile: {fixture}")
            comparisons.setdefault(fixture, []).append((view, report_path.parent))
    for fixture, captures in comparisons.items():
        views = [(view["device"], view["version"]) for view, _ in captures]
        if sorted(views) != sorted(PLAYER_VIEWS):
            raise ValueError(f"Capture requires one previous and updated player view per device: {fixture}")
    return comparisons


def player_comparison(root, captures, licensed=False):
    views, specimens, defects = [], [], []
    for device, version in PLAYER_VIEWS:
        view, directory = next((view, directory) for view, directory in captures
                               if (view["device"], view["version"]) == (device, version))
        filename, ref = image_path(root, directory, view["file"])
        label = f"{device.title()} · {'Previous' if version == 'before' else 'Updated'}"
        build = view["build"][:8] if licensed else ""
        style = " · ".join(escape(value) for value in (view.get("font"), view.get("material")) if value)
        geometry = " · ".join(f"{escape(key.title())} {escape(value)}"
                              for key, value in (view.get("geometry") or {}).items() if value)
        caption = f"{label} · {build}" if build else label
        if style:
            caption += f"<br>Track title · {style}" + (f" · {geometry}" if geometry else "")
        if view.get("albumFont"):
            album = " · ".join(escape(value) for value in (view.get("albumFont"), view.get("albumMaterial")) if value)
            album_geometry = " · ".join(f"{escape(key.title())} {escape(value)}"
                                        for key, value in (view.get("albumGeometry") or {}).items() if value)
            caption += f"<br>Album heading · {album}" + (f" · {album_geometry}" if album_geometry else "")
        views.append(f'<figure><a href="{ref}"><img loading="lazy" src="{ref}" alt="{label} player capture"></a>'
                     f"<figcaption>{caption}</figcaption></figure>")
        if view.get("titleBounds"):
            for role, (path, (width, height)) in player_specimens(root, filename, view["titleBounds"]).items():
                heading = "Album heading" if role == "album" else "Track title"
                specimen_ref = quote(path.relative_to(root).as_posix())
                specimens.append(f'<figure><img loading="lazy" src="{specimen_ref}" width="{width}" height="{height}" '
                                 f'alt="{heading} lettering from the {label} player capture">'
                                 f'<figcaption>{heading} · {label}</figcaption></figure>')
        if view["clips"] or view["overflow"]:
            defects.append(f"{label} had measured horizontal clipping or overflow.")
    disclosure = "The captions show the font and available styling for the pictured titles."
    if licensed:
        disclosure += " The player used the referenced cover and generated audio. The screenshots mask the cover image."
    selected_fonts = ('<details><summary>Selected player font specimens</summary>'
                      '<p>Title crops preserve the rendered fonts and materials.</p>'
                      f'<div class="views">{"".join(specimens)}</div></details>') if specimens else ""
    expanded = "" if licensed else " open"
    return (f'<details{expanded}><summary>Desktop and mobile player comparison</summary><p>{disclosure}</p>'
            f'<div class="views">{"".join(views)}</div>{selected_fonts}</details>', defects)


def fidelity_reviews(path):
    if path is None:
        return {}
    summary = read_json(path)
    builds = {key: summary[key] for key in ("baselineBuild", "candidateBuild")}
    if any(not isinstance(build, str) or not build.strip() for build in builds.values()) or len(set(builds.values())) != 2:
        raise ValueError("Human review summary must identify two distinct builds")
    reviews = {}
    for case in summary["editions"]:
        edition = case["edition"]
        counts = [case["pairedScores"], case["pairedJudgments"]]
        if edition in reviews or any(type(count) is not int or count < 0 for count in counts):
            raise ValueError("Invalid human review summary")
        reviews[edition] = {**case, **builds} if any(counts) else None
    return reviews


def review_for_capture(reviews, edition, views):
    review = reviews.get(edition)
    if review is None:
        return None
    builds = {"before": review["baselineBuild"], "after": review["candidateBuild"]}
    if views and all(view.get("build") == builds[view["version"]] for view in views):
        return review
    return None


def generate(root, recognition_path, corpus_path, profile_paths, additional_corpora=(), licensed_captures=(), catalog_roots=(),
             generated_capture_path=None, edition_inspections=(), fidelity_summary=None):
    recognition = read_json(recognition_path)
    manifest = Path(__file__).with_name("corpus-independent.json")
    cases, models = load_corpus_reports([(manifest, corpus_path), *additional_corpora])
    generated_capture_path = generated_capture_path or root / "player-comparisons.json"
    captures = read_json(generated_capture_path)
    profiles, snapshots = {}, {}
    for path in profile_paths:
        profile = read_json(path)["profile"]
        edition = profile["edition"]
        checksum = edition["artworkHash"]
        if edition["key"] in snapshots or (checksum is not None and checksum in profiles):
            raise ValueError("Supply at most one persisted profile per edition and artwork hash")
        snapshots[edition["key"]] = profile
        if checksum is not None:
            profiles[checksum] = profile
    human_reviews = fidelity_reviews(fidelity_summary)
    comparisons = licensed_comparisons(root, licensed_captures, cases, profiles)
    catalogs = specimen_catalogs(catalog_roots)
    controlled_catalog = catalogs.get(recognition["summary"]["catalog"])
    controls = {item["id"]: item for item in recognition["cases"]}
    articles, displayed_hashes = [], set()
    for fixture in dict.fromkeys(view["fixture"] for view in captures):
        item = controls[fixture]
        fixture_views = [view for view in captures if view["fixture"] == fixture]
        filename, ref = image_path(root, recognition_path.parent, item["image"])
        original, _ = image_path(root, root, item["image"])
        checksum = digest(filename.read_bytes())
        displayed_hashes.add(checksum)
        if digest(original.read_bytes()) != checksum:
            raise ValueError("Player and OCR fixture artwork differs")
        regions = [item["titleRegion"]] if item["titleRegion"] else []
        overlays = "".join(f'<span aria-hidden="true" style="{bounds_style(region)}"></span>' for region in regions)
        artwork = f'<figure><div class="artwork"><img src="{ref}" alt="Generated cover artwork">{overlays}</div><figcaption>OCR on generated artwork</figcaption></figure>'
        if item["specimen"]:
            _, ref = image_path(root, recognition_path.parent, item["specimen"])
            artwork += f'<figure><img src="{ref}" alt="Specimen for {escape(item["selected"])}"><figcaption>Accepted OCR comparison specimen · {escape(item["selected"])}</figcaption></figure>'
        defects = []
        if item["expect"] == "indexed" and item["selected"] != item["font"]:
            defects.append("The recognition benchmark did not accept the known source face.")
        if item["expect"] in ("unknown", "blank") and item["selected"]:
            defects.append("The recognition benchmark accepted a face on an unknown or blank control.")
        if item["expect"] == "blank" and regions:
            defects.append("OCR associated title lettering with a blank control.")
        comparison, clipping = player_comparison(root, [(view, generated_capture_path.parent) for view in fixture_views])
        defects.extend(clipping)
        profile = profiles.get(checksum)
        edition_key = profile["edition"]["key"] if profile else fixture
        articles.append(article(fixture_views[0]["album"], "Generated player fixture", regions, profile,
                                defects, f'<div class="artwork-pair">{artwork}</div>{comparison}',
                                candidate_images(root, controlled_catalog, regions, item["title"]),
                                human_review=review_for_capture(human_reviews, edition_key, fixture_views)))
    for case, model, version in cases:
        checksum = case["artwork"]["sha256"]
        displayed_hashes.add(checksum)
        profile = profiles.get(checksum)
        context = f'<p>{licensed_reference(case["artwork"])}</p>'
        if edition := case.get("edition"):
            context += f'<p>Edition <span dir="auto">{escape(edition)}</span></p>'
        if case["titleExpectation"] == "printed":
            context += f'<p>Reference title <strong dir="auto">{escape(case["printedTitle"])}</strong></p>'
        origin = f'Licensed artwork · {case["split"]}'
        if len(models) > 1:
            origin += f" · {model}"
        defects = corpus_findings(case)
        if case["id"] in comparisons:
            comparison, clipping = player_comparison(root, comparisons[case["id"]], licensed=True)
            context += comparison
            defects.extend(clipping)
        images = candidate_images(root, catalogs.get(version), case["regions"], case["title"])
        edition_key = profile["edition"]["key"] if profile else case["id"]
        articles.append(article(case["title"], origin, case["regions"], profile, defects, context, images,
                                human_review=review_for_capture(human_reviews, edition_key,
                                                               [view for view, _ in comparisons.get(case["id"], [])])))
    for profile in snapshots.values():
        edition = profile["edition"]
        if edition["artworkHash"] not in displayed_hashes:
            articles.append(article(edition["title"], "Persisted profile", [], profile, [],
                                    "<p>No benchmark cover or player comparison supplied.</p>"))
    articles.extend(unresolved_edition_article(read_json(path)) for path in edition_inspections)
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
    parser.add_argument("--licensed-comparisons", action="append", type=Path, default=[],
                        help="Add masked player screenshots from a licensed capture manifest")
    parser.add_argument("--generated-comparisons", type=Path,
                        help="Use this generated capture manifest instead of player-comparisons.json in the review root")
    parser.add_argument("--specimen-catalog", action="append", type=Path, default=[],
                        help="Use this catalog version for approved raster comparisons")
    parser.add_argument("--edition-inspection", action="append", type=Path, default=[],
                        help="Include an unresolved edition inspection from the typography CLI")
    parser.add_argument("--fidelity-summary", type=Path, help="Include paired human review status")
    args = parser.parse_intermixed_args()
    root = args.root.resolve(strict=True)
    write_atomic(root / "typography-review.html",
                 generate(root, args.recognition, args.corpus, args.profiles, args.additional_corpus,
                          args.licensed_comparisons, args.specimen_catalog, args.generated_comparisons, args.edition_inspection, args.fidelity_summary).encode())
