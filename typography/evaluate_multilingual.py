"""Exercise multilingual OCR and font retrieval on generated, rights-cleared covers."""

import argparse
import json
from pathlib import Path

from PIL import Image, features

from catalog import canonical, digest, specimen_mask, write_atomic
from recognize import analyze

SAMPLES = (
    ("eng", "archivo", "MORNING SIGNAL", "PAPER WINDOW"),
    ("rus", "oswald", "СЕВЕРНЫЙ ВЕТЕР", "НОЧНОЙ ПОЕЗД"),
    ("ell", "notosans", "ΠΡΩΙΝΟ ΦΩΣ", "ΚΡΥΦΗ ΠΟΛΗ"),
    ("ara", "notosansarabic", "ضوء الصباح", "بحر هادئ"),
    ("heb", "notosanshebrew", "אור הבוקר", "רוח שקטה"),
    ("hin", "notosansdevanagari", "सुबह की रोशनी", "शांत नदी"),
    ("tha", "notosansthai", "แสงยามเช้า", "คืนเงียบ"),
    ("jpn", "notosansjp", "静かな夜", "朝の光"),
    ("kor", "notosanskr", "아침 햇살", "고요한 밤"),
    ("chi_sim", "notosanssc", "清晨的阳光", "安静的夜晚"),
    ("chi_tra", "notosanstc", "清晨的陽光", "安靜的夜晚"),
    ("jpn+eng", "notosansjp", "朝の光 Aurora", "静かな夜 Blue"),
    ("ara+eng", "notosansarabic", "ضوء الصباح Dawn", "بحر هادئ Blue"),
)


def make_cover(path, font, title):
    mask = specimen_mask(font, title)
    mask.thumbnail((640, 104), Image.Resampling.LANCZOS)
    artwork = Image.new("RGB", (760, 420), "#ede7d9")
    artwork.paste("#162036", ((artwork.width - mask.width) // 2, 143), mask)
    artwork.save(path)


def run(root, output):
    if not features.check_feature("raqm"):
        raise ValueError("Multilingual evaluation requires a Pillow build with RAQM text shaping")
    output.mkdir(parents=True, exist_ok=True)
    registry = json.loads((root / "registry.json").read_bytes())
    cases = []
    for languages, family, *labels in SAMPLES:
        variant = family + ".regular"
        filename = registry["fonts"][variant]["analysis"]["file"]
        source = (root / "private" / filename).read_bytes()
        for index, title in enumerate(labels, 1):
            path = output / f'{languages.replace("+", "-")}-{index}.png'
            make_cover(path, source, title)
            grant = dict(file=path.name, sha256=digest(path.read_bytes()), source="owned",
                         analyze=True, evidence="Generated artwork with the pinned OFL starter catalog")
            result = analyze(grant, output, root, title, "Fixture Artist", languages)
            regions = [region for region in result["regions"] if region["role"] == "album-title"]
            matched = next((region for region in regions if region["candidates"]), None)
            source_candidate = next((item for item in matched["candidates"] if item["fontId"] == variant), None) if matched else None
            cases.append(dict(languages=languages, title=title, sourceFont=variant, image=path.name,
                              detected=bool(regions), literalTitle=any(region["text"] == title for region in regions),
                              ranked=matched is not None,
                              sourceTopFive=bool(source_candidate and source_candidate["retrievalRank"] <= 5),
                              sourceRerankedFirst=bool(matched and matched["candidates"][0]["fontId"] == variant),
                              exactVisualSource=bool(matched and matched["match"] == variant),
                              regions=result["regions"]))
    totals = dict(cases=len(cases))
    for key in ("detected", "literalTitle", "ranked", "sourceTopFive", "sourceRerankedFirst", "exactVisualSource"):
        totals[key] = sum(case[key] for case in cases)
    report = dict(model=result["model"], catalogVersion=registry["version"], totals=totals, cases=cases)
    write_atomic(output / "multilingual.json", canonical(report))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("registry", type=Path)
    parser.add_argument("output", type=Path)
    arguments = parser.parse_args()
    try:
        values = run(arguments.registry.resolve(), arguments.output.resolve())
    except ValueError as error:
        parser.error(str(error))
    print(json.dumps(values["totals"], indent=2))
