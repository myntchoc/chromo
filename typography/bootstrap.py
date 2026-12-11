"""Fetch the pinned OFL starter catalog from the official Google Fonts repository."""

import argparse
import json
import re
from pathlib import Path
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, build_opener

from catalog import MAX_FONT_BYTES, canonical, digest, validate_source, write_atomic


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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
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
    write_atomic(output / "manifest.json", canonical(entries))
