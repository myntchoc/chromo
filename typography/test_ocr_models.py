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
    def test_pack_boundary_rejects_duplicate_and_invalid_names(self):
        self.assertEqual(language_names("jpn+eng"), ["jpn", "eng"])
        for entry in ("ara+ara", "ara+../eng", "eng+ara+heb+hin+tha", "eng "):
            with self.subTest(entry=entry), self.assertRaises(ValueError):
                language_names(entry)

    def test_install_verifies_bytes_before_replacing_a_pack(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            pack = b"Test traineddata"
            lock = root / "lock.json"
            lock.write_text(json.dumps({"revision": "a" * 40, "files": {
                "eng.traineddata": {"bytes": len(pack), "sha256": digest(pack)},
            }}))
            fake = Mock()
            fake.open.return_value.__enter__ = Mock()
            fake.open.return_value.__exit__ = Mock()
            get = fake.open.return_value.__enter__.return_value
            get.read.return_value = b"x" * len(pack)
            target = root / "packs"
            with patch("ocr_models.build_opener", return_value=fake):
                with self.assertRaisesRegex(ValueError, "pinned revision"):
                    install(target, lock)
                self.assertFalse((target / "eng.traineddata").exists())
                get.read.return_value = pack
                response = fake.open.return_value
                fake.open.reset_mock()
                fake.open.side_effect = [TimeoutError(), response]
                with patch("ocr_models.sleep") as backoff:
                    install(target, lock)
                self.assertEqual(fake.open.call_count, 2)
                backoff.assert_called_once_with(1)
                fake.open.reset_mock()
                fake.open.side_effect = None
                install(target, lock)
                fake.open.assert_not_called()
                fake.open.side_effect = HTTPError("https://example.invalid", 403, "Forbidden", None, None)
                with self.assertRaises(HTTPError):
                    install(root / "new-packs", lock)
                fake.open.assert_called_once()
            verify_packs(target, "eng", lock)
            with self.assertRaisesRegex(ValueError, "outside the reviewed pack list"):
                verify_packs(target, "eng+ell", lock)
            (target / "eng.traineddata").write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError, "pinned revision"):
                verify_packs(target, "eng", lock)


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
            with self.assertRaisesRegex(ValueError, "could not be loaded"):
                tesseract(image, "jpn+eng")
