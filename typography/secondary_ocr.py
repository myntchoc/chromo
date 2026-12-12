"""Second-pass OCR using only the reviewed models in the installed wheel."""

import math
from functools import lru_cache
from importlib.metadata import version
from pathlib import Path

from catalog import digest, read_local

PACKAGE_VERSION = "3.10.1"
MODELS = {
    "Det": ("PP-OCRv6_det_small.onnx", "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f"),
    "Rec": ("PP-OCRv6_rec_small.onnx", "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884"),
    "Cls": ("ch_ppocr_mobile_v2.0_cls_mobile.onnx", "e47acedf663230f8863ff1ab0e64dd2d82b838fceb5957146dab185a89d6215c"),
}


@lru_cache(maxsize=1)
def engine():
    if version("rapidocr") != PACKAGE_VERSION:
        raise ValueError("Secondary OCR requires the pinned RapidOCR package")
    import onnxruntime
    import rapidocr

    onnxruntime.disable_telemetry_events()
    directory = Path(rapidocr.__file__).resolve().parent / "models"
    params = {"Global.log_level": "error", "EngineConfig.onnxruntime.intra_op_num_threads": 1,
              "EngineConfig.onnxruntime.inter_op_num_threads": 1}
    for role, (file, checksum) in MODELS.items():
        if digest(read_local(directory, file, 32 * 1024 * 1024)) != checksum:
            raise ValueError(f"Secondary OCR model did not match the approved hash: {file}")
        params[f"{role}.model_path"] = str(directory / file)
    return rapidocr.RapidOCR(params=params)


def read_regions(image):
    result = engine()(image)
    if not result.txts or result.scores is None or result.boxes is None:
        return
    for text, confidence, polygon in zip(result.txts, result.scores, result.boxes, strict=True):
        if not 0.80 <= confidence <= 1 or not all(math.isfinite(value) for point in polygon for value in point):
            continue
        xs, ys = zip(*polygon)
        bounds = [max(0, math.floor(min(xs))), max(0, math.floor(min(ys))),
                  min(image.width, math.ceil(max(xs))), min(image.height, math.ceil(max(ys)))]
        if bounds[2] - bounds[0] >= 8 and bounds[3] - bounds[1] >= 4:
            yield text, float(confidence), bounds
