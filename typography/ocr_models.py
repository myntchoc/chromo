"""Install and verify the pinned OCR language packs for the typography worker."""

import argparse
import json
import re
from functools import lru_cache
from http.client import IncompleteRead
from pathlib import Path
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.request import build_opener

from bootstrap import NoRedirect
from catalog import digest, read_local, write_atomic

LOCK = Path(__file__).with_name("ocr-models.json")
PACK_SIZE_LIMIT = 12 * 1024 * 1024
RETRYABLE_STATUS = {408, 500, 502, 503, 504}


def language_names(languages):
    if not re.fullmatch(r"[a-z0-9_]+(?:\+[a-z0-9_]+){0,3}", languages):
        raise ValueError("Specify at most four OCR languages")
    names = languages.split("+")
    if len(set(names)) != len(names):
        raise ValueError("OCR languages must be distinct")
    return names


@lru_cache(maxsize=8)
def read_lock(path):
    return json.loads(path.read_bytes())


def verify_file(data, file, expected):
    if len(data) != expected["bytes"] or digest(data) != expected["sha256"]:
        raise ValueError(f"OCR file does not match the pinned revision: {file}")


def verify_packs(directory, languages, lock_path=LOCK):
    files = read_lock(lock_path)["files"]
    for name in language_names(languages):
        file = name + ".traineddata"
        if file not in files:
            raise ValueError(f"OCR language is outside the reviewed pack list: {name}")
        try:
            data = read_local(directory, file, PACK_SIZE_LIMIT)
        except FileNotFoundError as error:
            raise ValueError(f"Missing pinned OCR language pack: {name}") from error
        verify_file(data, file, files[file])


def install(directory, lock_path=LOCK):
    lock = read_lock(lock_path)
    revision = lock["revision"]
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("OCR repository revision must be pinned")
    opener = build_opener(NoRedirect)
    directory.mkdir(parents=True, exist_ok=True)
    for file, expected in lock["files"].items():
        if not re.fullmatch(r"LICENSE|[a-z0-9_]+\.traineddata", file) or not 0 < expected["bytes"] <= PACK_SIZE_LIMIT:
            raise ValueError("Invalid OCR lock record")
        if (directory / file).exists():
            local = read_local(directory, file, PACK_SIZE_LIMIT)
            if len(local) == expected["bytes"] and digest(local) == expected["sha256"]:
                continue
        url = f"https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/{revision}/{file}"
        for attempt in range(3):
            try:
                with opener.open(url, timeout=30) as response:
                    data = response.read(expected["bytes"] + 1)
                break
            except (URLError, TimeoutError, IncompleteRead) as error:
                if isinstance(error, HTTPError) and error.code not in RETRYABLE_STATUS:
                    raise
                if attempt == 2:
                    raise RuntimeError(f"Could not download pinned OCR file: {file}") from error
                sleep(2 ** attempt)
        verify_file(data, file, expected)
        write_atomic(directory / file, data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    arguments = parser.parse_args()
    install(arguments.output.resolve())
