"""Bootstrap the pinned starter fonts and optionally discover upstream catalogs."""

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, build_opener

from fontTools.ttLib import TTLibError

from catalog import MAX_FONT_BYTES, canonical, digest, parsed_font, read_local, validate_source, write_atomic


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        return None


def fetch_locked(entry, target):
    validate_source(entry)
    match = re.fullmatch(r"https://github.com/google/fonts/blob/([a-f0-9]{40})/(ofl/[a-z0-9]+)/(.*)", entry["source"])
    if not match or entry["license"] != "OFL-1.1":
        raise ValueError("Starter source does not identify a pinned OFL release")
    revision, family, filename = match.groups()
    opener = build_opener(NoRedirect)
    for key, checksum_key, limit in (("file", "sha256", MAX_FONT_BYTES), ("notice", "notice_sha256", 96 * 1024)):
        path = target / entry[key]
        if not path.resolve().is_relative_to(target) or path.parent != target / family:
            raise ValueError("Invalid starter source filename")
        if key == "file" and filename != quote(path.name):
            raise ValueError("Starter filename differs from its source record")
        if key == "notice" and path.name != "OFL.txt":
            raise ValueError("Invalid OFL notice filename")
        if path.is_file() and path.stat().st_size <= limit and digest(path.read_bytes()) == entry[checksum_key]:
            continue
        url = f"https://raw.githubusercontent.com/google/fonts/{revision}/{family}/{quote(path.name)}"
        with opener.open(url, timeout=30) as response:
            data = response.read(limit + 1)
        if len(data) > limit or digest(data) != entry[checksum_key]:
            raise ValueError("Download does not match the pinned source hash")
        write_atomic(path, data)


def pinned_checkout(checkout, repository, *prefixes):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(checkout), *args])

    revision = git("rev-parse", "HEAD").decode().strip()
    remote = git("remote", "get-url", "origin").decode().strip()
    if remote not in (f"https://github.com/{repository}", f"https://github.com/{repository}.git"):
        raise ValueError(f"Discovery requires the official {repository} checkout")
    tree = {}
    for record in git("ls-tree", "-rz", revision, "--", *prefixes).decode().split("\0"):
        if record:
            fields, name = record.split("\t", 1)
            mode, kind, object_id = fields.split()
            if mode in {"100644", "100755"} and kind == "blob":
                tree[name] = object_id

    def read_locked(name, limit):
        object_id = tree[name]
        raw = read_local(checkout, name, limit)
        actual = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
        if actual != object_id:
            raise ValueError("File differs from the pinned Git object")
        return raw

    return revision, tree, read_locked


CATEGORIES = {
    "sans-serif": "sans", "serif": "serif", "monospace": "monospace",
    "display": "display", "handwriting": "handwriting",
}

GOOGLE_LICENSES = {
    "ofl": ("OFL-1.1", "OFL.txt"),
    "apache": ("Apache-2.0", "LICENSE.txt"),
    "ufl": ("Ubuntu-font-1.0", "LICENCE.txt"),
}
LICENSE_HEADERS = {
    "OFL-1.1": r"SIL OPEN FONT LICENSE\s*,?\s*(?:version\s*|v\s*)1\.1",
    "Apache-2.0": r"Apache License\s+Version 2\.0",
    "Ubuntu-font-1.0": r"Ubuntu Font Licen[cs]e\s+Version 1\.0",
}


def category(values):
    return next((CATEGORIES[value] for value in
                 (name.lower().replace("_", "-") for name in values if isinstance(name, str))
                 if value in CATEGORIES), "unknown")


def font_fingerprint(font):
    names = font["name"]
    postscript, version = names.getDebugName(6), names.getDebugName(5)
    if not postscript or not version:
        return None
    tables = ("glyf", "CFF ", "CFF2", "hmtx", "vmtx", "gvar", "fvar", "avar",
              "GSUB", "GPOS", "GDEF", "HVAR", "VVAR", "MVAR", "STAT", "OS/2", "post",
              "hhea", "vhea", "cvt ", "prep", "fpgm", "COLR", "CPAL", "SVG ")
    content = [[tag, digest(font.getTableData(tag))] for tag in tables if tag in font]
    return digest(canonical([postscript, version, sorted((font.getBestCmap() or {}).items()), content]))


def discover(checkout, target, starter, adapter, *, allow_sparse=False):
    google = adapter == "google-fonts"
    velvetyne = adapter == "velvetyne"
    if velvetyne:
        remote = subprocess.check_output(["git", "-C", str(checkout), "remote", "get-url", "origin"]).decode().strip()
        source_repo = re.fullmatch(r"https://github.com/(velvetyne/[A-Za-z0-9_-]+)(?:\.git)?", remote)
        if not source_repo:
            raise ValueError("Supplemental discovery requires an official Velvetyne checkout")
        repository, prefixes, abbreviation = source_repo[1], (), "vtf"
    else:
        repository, prefixes, abbreviation = (("google/fonts", tuple(GOOGLE_LICENSES), "gf") if google
                                              else ("fontsource/font-files", ("sources",), "fs"))
    revision, tree, read_locked = pinned_checkout(checkout, repository, *prefixes)
    root_notices = [name for name in tree if re.fullmatch(r"(?:OFL(?:_[^/]+)?|LICENSE)\.txt", name, re.I)] if velvetyne else []
    if velvetyne and len(root_notices) != 1:
        raise ValueError("The supplemental source must have one unambiguous root license notice")

    starter_families = {}
    by_hash = {entry["sha256"]: entry.copy() for entry in starter}
    for entry in starter:
        match = re.search(r"/ofl/([a-z0-9]+)/", entry["source"])
        if match:
            starter_families[match[1]] = (entry["family_id"], entry.get("classification", "unknown"))
    quarantined = {}
    by_fingerprint = {entry["sourceFingerprint"]: entry["sha256"] for entry in starter if entry.get("sourceFingerprint")}
    if not google:
        for entry in starter:
            if entry.get("sourceFingerprint"):
                continue
            with parsed_font(read_local(target, entry["file"], MAX_FONT_BYTES)) as font:
                fingerprint = font_fingerprint(font)
            if fingerprint:
                by_fingerprint[fingerprint] = entry["sha256"]
    notices = {}
    notice_source_hashes = {}
    metadata = {}
    reserved = set()
    duplicates = 0
    candidates = (r"(?:ofl|apache|ufl)/[a-z0-9]+/(?:static/)?[^/]+\.(?:ttf|otf)" if google
                  else r"sources/[a-z0-9-]+/files/[^/]+\.(?:ttf|otf)")
    if velvetyne:
        candidates = r"(?:[Ff]onts/)?[^/]+\.(?:ttf|otf)"
    tracked = [name for name in sorted(tree) if re.fullmatch(candidates, name)]
    staged = [name for name in tracked if (checkout / name).exists()]
    unstaged = len(tracked) - len(staged)
    if not tracked:
        raise ValueError(f"{adapter}: no supported font files in the pinned source")
    if not staged or (unstaged and not allow_sparse):
        raise ValueError(f"{adapter}: {unstaged} of {len(tracked)} font files missing from checkout. "
                         "Stage the whole source or use --allow-sparse for a rehearsal.")
    for name in staged:
        section, *parts = name.split("/")
        slug = repository.rsplit("/", 1)[-1].lower() if velvetyne else parts[0]
        folder = "" if velvetyne else f"{section}/{slug}"
        license_id, notice_basename = GOOGLE_LICENSES[section] if google else ("OFL-1.1", "license.txt")
        notice = root_notices[0] if velvetyne else f"{folder}/{notice_basename}"
        if google and license_id == "Ubuntu-font-1.0" and notice not in tree:
            notice = f"{folder}/UFL.txt"
        try:
            if folder not in metadata:
                if google:
                    hint = f"{folder}/METADATA.pb"
                    categories = re.findall(r'^category:\s*"([^"]+)"', read_locked(hint, 256 * 1024).decode(), re.M) if hint in tree else []
                    metadata[folder] = {"classification": category(categories)}
                elif velvetyne:
                    metadata[folder] = {"classification": "unknown"}
                else:
                    record = json.loads(read_locked(f"{folder}/metadata.json", 256 * 1024))
                    if record.get("id") != slug or record.get("license", {}).get("id") != "OFL-1.1":
                        raise ValueError("Unsupported Fontsource source license")
                    metadata[folder] = {
                        "files": {item["path"] for item in record["sourceFiles"]},
                        "classification": category(record.get("classifications", [])),
                        "upstream": record.get("project"),
                    }
            details = metadata[folder]
            if adapter == "fontsource" and name.removeprefix(folder + "/") not in details["files"]:
                raise ValueError("Font is missing from the pinned source metadata")

            if notice not in notices:
                license_bytes = read_locked(notice, 96 * 1024)
                encoding = "utf-16" if license_bytes.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
                license_text = license_bytes.decode(encoding)
                license_header = re.search(LICENSE_HEADERS[license_id], license_text, re.I)
                if not license_header:
                    raise ValueError(f"Missing or unrecognized {license_id} notice")
                if license_id == "OFL-1.1" and re.search(r"reserved font name", license_text[:license_header.start()], re.I):
                    reserved.add(notice)
                notice_source_hashes[notice] = digest(license_bytes)
                notices[notice] = license_text.encode("utf-8")

            data = read_locked(name, MAX_FONT_BYTES)
            sha = digest(data)
            source = f"https://github.com/{repository}/blob/{revision}/{quote(name)}"
            notice_hash = digest(notices[notice])
            original_hash = sha if sha in by_hash else None
            fingerprint = None
            if original_hash is None:
                with parsed_font(data) as font:
                    for tag in font.reader.keys():
                        font.reader[tag]
                    if "OS/2" not in font or font["OS/2"].fsType:
                        raise ValueError("Embedding flags require review")
                    fingerprint = font_fingerprint(font)
                    original_hash = by_fingerprint.get(fingerprint)
                    cmap = font.getBestCmap() or {}
                    specimen = "".join(char for char in "Hamburgefontsiv" if ord(char) in cmap)
                    if not specimen:
                        specimen = "".join(chr(cp) for cp in sorted(cmap) if chr(cp).isalpha())[:16]
                    if not specimen:
                        raise ValueError("No supported lettering specimen")

            if original_hash is not None:
                original = by_hash[original_hash]
                if original["source"] != source:
                    sources = original.get("alternateSources", [])
                    evidence = {"url": source, "sha256": sha, "noticeSha256": notice_hash}
                    if evidence not in sources:
                        original["alternateSources"] = [*sources, evidence]
                duplicates += 1
                continue

            identifier = f"{abbreviation}.{slug[:42]}.{sha[:20]}"
            family, classification = starter_families.get(slug, (f"{abbreviation}.{slug}", details["classification"]))
            path = f"discovered/{sha[0:2]}/{sha}{Path(name).suffix}"
            notice_path = f"discovered/notices/{notice_hash}.txt"
            for relative, raw, checksum in ((path, data, sha), (notice_path, notices[notice], notice_hash)):
                destination = target / relative
                if not destination.is_file() or digest(destination.read_bytes()) != checksum:
                    write_atomic(destination, raw)
            can_deliver = license_id == "OFL-1.1" and notice not in reserved
            by_hash[sha] = dict(
                id=identifier, family_id=family, file=path, sha256=sha, notice=notice_path,
                notice_sha256=notice_hash, originalNoticeSha256=notice_source_hashes[notice],
                adapter=adapter, license=license_id,
                analyze=True, web=can_deliver, convert=can_deliver,
                specimen=specimen, classification=classification, source=source,
            )
            if fingerprint:
                by_hash[sha]["sourceFingerprint"] = fingerprint
                by_fingerprint[fingerprint] = sha
            if details.get("upstream"):
                by_hash[sha]["upstream"] = details["upstream"]
        except (AssertionError, ValueError, KeyError, OSError, TypeError, TTLibError) as error:
            quarantined[name] = str(error)

    report = dict(revision=revision, discovered=len(by_hash) - len(starter), duplicateSources=duplicates,
                  unstaged=unstaged, noticesWithReservedNames=len(reserved), quarantined=quarantined)
    name = f"velvetyne-{repository.rsplit('/', 1)[-1].lower()}" if velvetyne else adapter
    write_atomic(target / f"{name}-discovery.json", canonical(report))
    return list(by_hash.values())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--discover-checkout", type=Path, help="Scan the font files at a pinned official Google Fonts revision")
    parser.add_argument("--discover-fontsource", type=Path, help="Scan original binaries in a pinned official Fontsource checkout")
    parser.add_argument("--discover-velvetyne", type=Path, action="append", default=[],
                        help="Scan an official Velvetyne typeface checkout, repeat for multiple sources")
    parser.add_argument("--allow-sparse", action="store_true", help="Allow a partial source checkout for rehearsals")
    arguments = parser.parse_args()
    output = arguments.output.resolve()
    entries = json.loads(Path(__file__).with_name("google-fonts.json").read_text())
    subsets = json.loads(Path(__file__).with_name("cldr-subsets.json").read_text())
    adjacent_ranges = ((0x20, 0x7F), (0x2000, 0x2070), (0x3000, 0x3040), (0xFF00, 0xFFEF))
    adjacent = "".join(chr(code) for start, stop in adjacent_ranges for code in range(start, stop))
    for entry in entries:
        if entry["id"] in subsets:
            selection = subsets[entry["id"]]
            entry["subset"] = {**selection, "characters": selection["characters"] + adjacent}
        fetch_locked(entry, output)
    if arguments.discover_checkout:
        entries = discover(arguments.discover_checkout.resolve(strict=True), output, entries, "google-fonts",
                           allow_sparse=arguments.allow_sparse)
    if arguments.discover_fontsource:
        entries = discover(arguments.discover_fontsource.resolve(strict=True), output, entries, "fontsource",
                           allow_sparse=arguments.allow_sparse)
    for checkout in arguments.discover_velvetyne:
        entries = discover(checkout.resolve(strict=True), output, entries, "velvetyne", allow_sparse=arguments.allow_sparse)
    write_atomic(output / "manifest.json", canonical(entries))
