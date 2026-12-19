import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from PIL import Image

from catalog import digest
from ocr_models import install, language_names, verify_packs
from recognize import tesseract


class PackTest(unittest.TestCase):
    def pin(self, lock, data):
        lock.write_text(json.dumps({"revision": "a" * 40, "files": {
            "eng.traineddata": {"bytes": len(data), "sha256": digest(data)},
        }}))

    def test_replaced_lock_applies_even_when_the_file_names_and_sizes_stay_the_same(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        lock, pack = root / "lock.json", root / "eng.traineddata"
        pack.write_bytes(b"old")
        for data in (b"new", b"two", b"end"):
            self.pin(lock, data)
            self.assertRaisesRegex(ValueError, "pinned revision", verify_packs, root, "eng", lock)
            pack.write_bytes(data)
            verify_packs(root, "eng", lock)

    def test_pack_boundary_rejects_duplicate_and_invalid_names(self):
        self.assertEqual(language_names("jpn+eng"), ["jpn", "eng"])
        for entry in ("ara+ara", "ara+../eng", "eng+ara+heb+hin+tha", "eng "):
            with self.subTest(entry=entry), self.assertRaises(ValueError):
                language_names(entry)

    def test_install_verifies_bytes_before_replacing_a_pack(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        pack = b"Test traineddata"
        lock = root / "lock.json"
        self.pin(lock, pack)
        fetch = self.enterContext(patch("ocr_models.build_opener")).return_value.open
        read = fetch.return_value.__enter__.return_value.read
        read.return_value = b"x" * len(pack)
        target = root / "packs"
        self.assertRaisesRegex(ValueError, "pinned revision", install, target, lock)
        self.assertFalse((target / "eng.traineddata").exists())
        read.return_value = pack
        for failure in (TimeoutError(), HTTPError("https://example.invalid", 503, "Busy", None, None)):
            fetch.reset_mock()
            fetch.side_effect = [failure, fetch.return_value]
            with patch("ocr_models.sleep") as backoff:
                install(target, lock)
            self.assertEqual(fetch.call_count, 2)
            backoff.assert_called_once_with(1)
            fetch.reset_mock(side_effect=True)
            install(target, lock)
            fetch.assert_not_called()
            verify_packs(target, "eng", lock)
            self.assertRaisesRegex(ValueError, "outside the reviewed pack list", verify_packs, target, "eng+ell", lock)
            for data in (b"tampered", b"x" * len(pack)):
                (target / "eng.traineddata").write_bytes(data)
                self.assertRaisesRegex(ValueError, "pinned revision", verify_packs, target, "eng", lock)
        fetch.side_effect = HTTPError("https://example.invalid", 403, "Forbidden", None, None)
        self.assertRaises(HTTPError, install, root / "new-packs", lock)
        fetch.assert_called_once()

    def test_pinned_directory_needs_only_models_without_tsv_presets(self):
        tsv = ("level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
               "5\t1\t1\t1\t1\t1\t4\t4\t30\t9\t97\t朝の光\n").encode()
        result = Mock(stdout=tsv, stderr=b"")
        with (tempfile.TemporaryDirectory() as directory,
              patch.dict("os.environ", {"TYPOGRAPHY_TESSDATA_DIR": directory}),
              patch("recognize.verify_packs") as verify,
              patch("recognize.subprocess.run", return_value=result) as run):
            image = Image.new("RGB", (40, 20))
            readings = tesseract(image, "jpn+eng")
            self.assertEqual(readings[0]["text"], "朝の光")
            verify.assert_called_once_with(Path(directory).resolve(), "jpn+eng")
            self.assertEqual(run.call_args.args[0][-2:], ["-c", "tessedit_create_tsv=1"])
            result.stderr = b"Failed loading language 'eng'"
            self.assertRaisesRegex(ValueError, "could not be loaded", tesseract, image, "jpn+eng")
