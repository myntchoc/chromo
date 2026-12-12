# Real-cover OCR and typeface recognition

This benchmark measures the full-cover V13 path with the edition title and
artist supplied as metadata. The worker reads local artwork, checks its
grant and hash, detects text, assigns supported text roles, and can rank
catalog faces. It does not query the edition resolver, reviewed claims,
stored profiles, or browser font delivery. The review of documentary
attribution uses the separate knowledge evaluator.

## Sampling and history

The current target is 100 distinct real covers. Use one record per original artwork
and keep related artwork and artists in one split. The corpus loader checks
the original and prepared SHA-256 values for exact duplicates and rejects
a group that crosses splits. A hash of source bytes does not detect rescans,
crops, or alternate encodings. The additional fingerprint screen is a
candidate screen and cannot prove that two designs are unrelated.

Existing group and split IDs are frozen. The current held-out split contains
previously measured cases and does not constitute an untouched test of a
new model. The archived V7 through V12 corpus and Sain batch results record
earlier observations of the same artwork, and the saved full V13 report
contains all 16 current held-out cases. The implementation history also
documents a move from preliminary hold-out to calibration after related
choir credits were identified. The new documentary candidates belong to
development. This round uses the cohort as regression evidence and makes
no recognition model, threshold, or catalog changes.

## Frozen inputs and reproduction

The 100-cover run uses the same recognition and scoring files as the
63-cover run. Both input locks record the exact file hashes.
The worker reports model `tesseract-glyph-shape-v13`. The 21-face catalog
version is
`916f257ddbeba7bd9ee766aea33417837aee28184d425987cd07649739bb3736`.
The run uses Tesseract 5.5.5, Leptonica 1.87.0, Python 3.11.17,
Pillow 13.0.0, fontTools 4.69.1 and Brotli 1.2.1. It uses the existing
[OCR lock](../../typography/ocr-models.json) and the English pack selected
by every manifest case. Pillow in this reproduction has no RAQM support.
The recognizer uses the existing no-RAQM path if a specimen needs complex
shaping. This scope does not establish multilingual performance.

Follow [local setup](runbook.md#local-setup) to generate the catalog and
stage the OCR packs. Check the catalog version against the input lock
before measuring. The existing runner checks exact source and prepared
image bytes. Keep licensed images and private font assets local. Using
`--stage` fetches only the approved originals in the manifests and checks
their expected hashes and byte counts.

```sh
export TYPOGRAPHY_TESSDATA_DIR=/path/to/pinned/tessdata
python typography/evaluate_corpus.py typography/corpus-independent.json \
  /path/to/staged/artwork /path/to/catalog /tmp/chromo-recognition-report.json \
  --include typography/corpus-sain-pilot.json \
  --include typography/corpus-sain-expansion-1.json \
  --include typography/corpus-sain-expansion-2.json \
  --include typography/corpus-sain-expansion-3.json \
  --include typography/corpus-allison-crowe.json \
  --include typography/corpus-sain-source-audit.json \
  --include typography/corpus-sain-development-100.json
python typography/diagnose_corpus.py /tmp/chromo-recognition-report.json \
  /tmp/chromo-recognition-predictions.json
```

The report records the ordered component hashes. Use the checked-in
manifest order to match it. The diagnostics command writes predictions by
ID and leaves expected labels in the corpus manifests. Add `--artwork`
and `--registry` to rerun development and calibration cases without an
associated title, including known negatives, with retained OCR line capture.
That replay reports whether the returned region arrays match the original
run. It leaves stage and scoring decisions as recorded and excludes
held-out misses from inspection.

For each associated title, the standard evaluator records text, OCR
confidence, bounds, orientation, candidate IDs, retrieval rank, comparison
scores, and a match if accepted. The diagnostic classifier records where
the title stopped. The production match threshold is 0.84, with a 0.065
margin over the next family. The connected-lettering guard also can
withhold a candidate. The OCR confidence gate is 0.80 and the minimum
normalized text length is three for ranking. Retained OCR lines are the
lines after the detector's parsing, retry and limit logic. A zero there
does not prove that no line was visible or that Tesseract never returned a
token.

## Baseline and stage evidence

The 45-cover baseline contained 43 printed titles, two known title-absent
cases and 30 groups. V13 associated 10 of 43 printed titles, including
two of 16 on the historical held-out split. It associated no title on
either title-absent cover. Six of 43 printed titles were transcribed
literally. Nine of 58 annotated boxes overlapped an associated title at
the evaluator's 0.50 intersection-over-union cutoff.

No baseline case supplied independently labeled typeface ground truth
and no title region produced an accepted face. Typeface precision is
undefined with zero assessable accepted matches. Retrieval and known
out-of-catalog rejection have zero denominators in that baseline.
`unresolved-lettering` and `connected-lettering` describe detector
outputs. Neither establishes a documentary typography identity.

## Previous 63-cover cohort

The [input lock](benchmark/recognition-v13-input.json) and
[per-cover predictions](benchmark/recognition-v13-results.json) record 63
rights-qualified covers in 47 groups. The exact-byte and group-split
checks passed. A grayscale fingerprint check
compared both row and column differences at 128 bits across 1,953 pairs.
No pair was within eight bits. The comparison can miss related artwork
with different crops, layouts, text, or color treatment.

The expanded result combines three complete full-cover production-runner
partitions of 45, two, and 16 covers. All use the same catalog, pack,
language, roles, acceptance settings, and recognition revision. The
report identifies each partition by its canonical manifest hash and
digest of its ordered region arrays. Every case in the three partitions
matched its pinned metadata in the combined manifest. The 45-cover replay
matched all 45 region arrays in both saved V13 runs. Only development
cases were added. Omit the last manifest in the command above to
reproduce that cohort.

| Measure | 45-cover baseline | 63-cover cohort |
| --- | ---: | ---: |
| Development, calibration, and historical held-out covers | 20, 9, 16 | 38, 9, 16 |
| Printed, absent, and unreviewed title status | 43, 2, 0 | 45, 2, 16 |
| Title associations on printed titles | 10/43 | 11/45 |
| Title associations on historical held-out printed titles | 2/16 | 2/16 |
| Literal printed-title readings | 6/43 | 7/45 |
| False title associations on known title-absent covers | 0/2 | 0/2 |
| Indexed face labels | 0 | 0 |
| Independently documented outside-catalog title labels | 0 | 1 |
| Accepted title faces across all covers | 0/45 | 0/63 |
| Correct among independently assessable accepted title faces | 0/0 | 0/0 |

The first Sain source-audit cases added 16 independent rights-qualified images.
Their title annotations remain unreviewed. Those cases contribute to
image count and observable pipeline output only. The updated Crowe
manifest adds two printed titles, including one producer-documented
outside-catalog face. V13 returned no associated title region for
*Spiral*. That is one withheld outcome out of one documented
outside-catalog case. It does not enter the ranking-stage rejection
denominator because it did not reach ranking. Recognition precision is
undefined. The 16 historical held-out covers supply zero independently
documented title-face labels.

## 100-cover rerun

The [100-cover input lock](benchmark/recognition-v13-100-input.json) and
[normalized per-cover predictions](benchmark/recognition-v13-100-results.json)
record 100 rights-qualified covers in 84 groups. Every cover ran through
the V13 worker again. The four disjoint runs covered 19, 26, 18, and 37
cases. Each run used identical catalog, OCR pack, recognition roles,
and acceptance settings. The combined report recomputed split and pooled
scores from the per-cover outputs. All 63 repeated covers returned the
same region arrays as their previous run. Prior diagnostic replays are
identified separately from the fresh production-runner predictions.

The final 37 development covers had no reviewed title annotation or
typeface identity. The exact-byte and group-split checks passed. The
128-bit fingerprint screen found no pairs within eight bits across 4,950
comparisons.

| Measure | Previous 63 covers | Fresh 100 covers |
| --- | ---: | ---: |
| Development, calibration, and historical held-out covers | 38, 9, 16 | 75, 9, 16 |
| Printed, absent, and unreviewed title status | 45, 2, 16 | 45, 2, 53 |
| Title associations on printed titles | 11/45 | 11/45 |
| Title associations on historical held-out printed titles | 2/16 | 2/16 |
| False title associations on known title-absent covers | 0/2 | 0/2 |
| Accepted title faces | 0/63 | 0/100 |
| Correct among independently assessable accepted title faces | 0/0 | 0/0 |

Seven of the 37 new covers returned an album-title region. Four reached
ranking and none produced an accepted title face. These outputs remain
unverified and are excluded from the printed-title association
denominator. The sole documented outside-catalog face still withheld
before ranking. Visual typeface precision remains undefined, and the
unchanged historical held-out recognition split has no independently
documented title-face labels. The documentary attribution benchmark is
reported separately.

## Observed bottleneck on reviewed titles

Thirty-four of 45 printed titles had no associated title, so they never
entered font ranking. Twenty tuning-split printed-title misses were
traced separately. All 20 replayed their original region arrays with at
least one retained OCR line. Ten had a retained line that overlapped an
existing title annotation by at least 0.50. These cases show where OCR
output reached the role-association boundary and fell short of the
exact or supported fragment routes. Other retained text may be unrelated
to the printed title. This trace covers only development and calibration
cases with both the available report and existing transcriptions.

Among the 11 printed cases with an associated title, seven reached
ranking and all seven fell below the similarity threshold. Six of
those also fell below the cross-family margin. Two cases returned
fragment-only evidence. One other case failed ranking eligibility.
The final case, *Binta*, passed the OCR eligibility check and had no
candidates. The saved report does not isolate whether observation-mask
extraction or catalog compatibility caused that result. Catalog retrieval
and reranking accuracy cannot be scored on this real-cover sample
without independent indexed labels. The generated benchmarks remain
separate diagnostics.

The evaluator does not exercise edition resolution, profile storage or
font delivery, so no neutral fallback rate is inferred from OCR
abstentions. No scorer result establishes perceptual fidelity. The
observed miss rate supports prioritizing OCR and role association in
future development evidence. It does not justify relaxing the match
threshold on this cohort.

## Matched recognition and resolution replay

A, B, and C used the same 100 original cover files, eight manifest components,
and release-group assignments. B and C shared the exact 4,201-face catalog.
D ran the same cases through the application worker and profile endpoint
with the C catalog and recognition model.

Compare two saved recognition reports with the same audited inputs.
The diagnostic checks the manifest, artwork locks, roles, and scoring
labels, then recomputes metrics by split and lists changed cases.

```sh
python typography/diagnose_corpus.py /tmp/candidate.json /tmp/comparison.json \
  --baseline /tmp/baseline.json
```

| Configuration | Associated printed titles | Printed titles with candidates | Accepted exact title matches |
| --- | ---: | ---: | ---: |
| A. V13 with 21 faces | 11/45 | 7/45 | 0/100 |
| B. V13 with 4,201 faces | 11/45 | 7/45 | 0/100 |
| C. V21 with 4,201 faces | 27/45 | 10/45 | 0/100 |
| C. V22 with 4,201 faces | 27/45 | 11/45 | 0/100 |

The held-out split contained 16 confirmed printed titles. V21 and V22
both associated 6 of them and returned candidates for 2. The V22 replay
raised confident association from 25/45 to 26/45 overall. Neither run
associated a title on either of the two known title-absent covers. The corpus still has no
independently labeled in-catalog title face, so it cannot establish
recognition precision or top-five accuracy.

D resolved all 100 profiles with V21. Of the album-title roles, 70 used the neutral
fallback, 28 used cover-inspired styling, and 2 used a licensed visual
substitute. The endpoint returned four distinct WOFF2 files totaling
297,392 bytes across the checked roles. Each asset passed its SHA-256
check. The first pass completed 96 jobs and the other four completed on
their second attempts using the updated 75-second recognition budget.

After recognition completed, local first profile reads had a median of
13 ms and a p95 of 28 ms. Repeated reads had a median of 11 ms and a p95
of 21 ms. These are PGlite endpoint measurements. The four-worker
recognition replay had a median of 29.524 s and a p95 of 49.873 s.
The V22 recognition-only replay had a median of 16.218 s and a p95 of
25.099 s. The runs were collected separately. These measurements do not
isolate the effect of the recognition change on latency.

The fresh V22 resolver replay used the same 100 artwork hashes and
catalog version as C. Four local consumers used the application’s
normal claim, recognition, and publication functions. All 100 jobs
completed on attempt one and returned stable profiles. The album-title
methods moved from 70 to 68 neutral, from 28 to 30 cover-inspired,
and held at 2 visual substitutes. The same four distinct WOFF2 assets
passed endpoint MIME and SHA-256 checks, totaling 297,392 bytes.
Post-recognition local first reads measured 15 ms median and 30 ms p95.
Repeated reads measured 13 ms median and 23 ms p95. These are local
PGlite endpoint measurements.

The documentary gate remains inconclusive. Two accepted development
editions agreed with independent labels, giving a 34.24% lower endpoint
of the 95% Wilson interval. There were zero eligible accepted editions
in the independent held-out score. The replay did not measure human-rated
perceptual fidelity.

### V22 replay of low-confidence primary reads

V21 treated a weak exact text match as sufficient to suppress its second
OCR engine, even when that read was ineligible for font ranking. V22 lets
the existing pinned second engine retry those titles. A unique accepted
secondary result replaces the weak exact reads. Strong primary results
and existing multi-line associations keep their priority.

The targeted replay reused the same bytes, release metadata, language
packs, and 4,201-face catalog for all five covers whose retained V21
results included an album-title read below 0.80 confidence.

| Cover | Best V21 title confidence | Best V22 title confidence | Candidates V21 → V22 |
| --- | ---: | ---: | ---: |
| *Ave Maria* | 0.026 | 0.939 | 0 → 0 |
| *Newfoundland Vinyl* | 0.580 | 0.998 | 0 → 12 |
| *@.com* | 0.911 | 0.911 | 12 → 12 |
| *Y Gorwel Porffor* | 0.803 | 0.803 | 12 → 12 |
| *Yn Fyw / Live* | 0.594 | 0.594 | 0 → 0 |

The full replay also differed from the stored V21 output on two
unreviewed cases, *@.com* and *Soprano*. A fresh V21 control reproduced
the V22 regions for both covers. Those differences are not counted as
improvements from the new retry logic.

The two recoveries are development cases. *Yn Fyw / Live* is held out
and its result was unchanged. None of the five produced an exact
typeface match. Both recovered cases changed from neutral rendering to
cover-inspired uppercase in fresh local profiles. Paired V21 and V22
captures in Chromium (1440 px) and WebKit (390 px) verified that both
titles changed from metadata case to uppercase with the same default
font. All eight renders fit their viewport. The browser comparison used
local test audio. Confidence values are OCR engine scores.
