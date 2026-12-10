# ADR-0013 — Artwork OCR and letterform descriptors

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Detect actual lettering and preserve uncertainty within a CPU runtime.
- **Decision and rationale** — Use Tesseract with bounded image size, sparse text segmentation and a restricted flat-background retry, and a bounded set of rotation corrections when upright evidence is weak. Project OCR bounds back to source coordinates and record counterclockwise orientation. A bounded perspective pass can also rectify consistent trapezoidal changes in uppercase Latin cap and baseline edges independently of the candidate fonts. For uppercase Latin, a connected ink span much longer than the closest specimen is a reason to withhold a font match. Use Pillow and fontTools glyph descriptors. The browser keeps its optional English Tesseract WASM reader.
- **Alternatives** — PaddleOCR offers stronger scene detection but needs a larger verified runtime and separate model evaluation. FontCLIP needs model, weight and dataset due diligence. OpenCV could add preprocessing, with no inherent gain in recognition accuracy.
- **Security, licensing, performance, cost and rollback** — Tesseract is Apache-2.0, Pillow uses HPND and fontTools uses its MIT-style license. No provider assets enter OCR by default. Retain the prior worker model and catalog to roll back.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
