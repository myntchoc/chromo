# Operate the album typography catalog

The web application runs on Cloudflare Pages. Typography metadata, release aliases,
published assets and account preferences use the same isolated Neon PostgreSQL
environment as Chromo. Use a dedicated operator database role for publishing and
processing. The Pages role should only read catalog, assets, editions, claims and jobs,
and write profile snapshots, approved edition job requests, and authenticated preference and feedback records.

## Local setup

Install the repository's Node 24 runtime, Python 3.11 or newer and Tesseract 5.
Use a Python wheel with RAQM support for non-Latin specimens and confirm it with `python -c 'from PIL import features; print(features.check_feature("raqm"))'`.

```sh
npm ci
python3 -m venv /tmp/chromo-typography-python
/tmp/chromo-typography-python/bin/pip install -r typography/requirements.txt
/tmp/chromo-typography-python/bin/python typography/ocr_models.py /tmp/chromo-tessdata
/tmp/chromo-typography-python/bin/python typography/bootstrap.py /tmp/chromo-font-sources
/tmp/chromo-typography-python/bin/python typography/catalog.py /tmp/chromo-font-sources/manifest.json /tmp/chromo-catalog
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db publish /tmp/chromo-catalog
```

Install `pytest==9.0.2` in the same virtual environment and run
`/tmp/chromo-typography-python/bin/python -m pytest typography`
to reproduce the Python regression check in CircleCI.

`local:` uses a disposable PGlite directory and applies the checked-in migration.
The `neon` target needs `TYPOGRAPHY_DATABASE_URL` and `TYPOGRAPHY_NEON_DATABASE_HOST`
with Chromo's existing Neon connection restrictions. Apply the application
migration with the existing development or preview migration runner before
publishing. Only run these commands against the selected isolated environment.

## Expanded catalog and authorized release observations

To expand the starter registry, check out pinned revisions from the official
Google Fonts and Fontsource repositories outside Chromo. The Velvetyne adapter
accepts individual foundry repositories and can be passed more than once.
Bootstrap verifies original binaries, notices and source metadata against
the checked-out Git objects. Google Fonts discovery covers its `ofl`,
`apache` and `ufl` font trees. A full Google Fonts checkout needs several
gigabytes for the repository and generated catalog. A partial clone with only
these three directories checked out is sufficient.

The checkout revisions used to exercise discovery are
`97b86ff6f36da243cc5de16185f9e82eebec2970` for Google Fonts,
`fa8c73271b90ac671cdbeb4524a934487d6a3efa` for Fontsource, and
`344849db8495978f01d28cc9230f82a1628da7fe` for Velvetyne Mourier.
Use the official HTTPS remotes. [Google Fonts](https://github.com/google/fonts) ·
[Fontsource original files](https://github.com/fontsource/font-files) ·
[Velvetyne Mourier](https://github.com/velvetyne/Mourier)

```sh
python typography/bootstrap.py /tmp/chromo-font-sources \
  --discover-checkout /path/to/google-fonts \
  --discover-fontsource /path/to/fontsource-font-files \
  --discover-velvetyne /path/to/velvetyne-typeface
python typography/catalog.py /tmp/chromo-font-sources/manifest.json /tmp/chromo-catalog --defer-discovered-delivery
python typography/recognize.py --compile-index /tmp/chromo-catalog
```

For a refresh, fetch each source repository, check out the exact new commit,
and rerun the same commands with every source you want retained. Keep the
previous manifest and catalog for rollback. Bootstrap and compilation reuse
existing verified font bytes and generated artifacts by hash. An unchanged
font keeps its variant ID. Review the reports for pinned revisions, missing
files, duplicate sources and quarantines before publishing the replacement
registry, which retires omitted entries. Use `--allow-sparse` only with a
separate rehearsal output so a partial catalog cannot replace the active one
by mistake. A supplemental rehearsal can stage only selected Fontsource
families under `sources/`; publishing a complete source requires its tracked
font files to be checked out.

The recognition index is keyed by the catalog, recognition model and
rasterizer versions. Build the catalog specimens and index in the same worker
runtime used for recognition. Model v18 selects the same layout for ASCII
specimens across Pillow builds. Matching non-ASCII text requires RAQM.
OCR and cover-inspired case treatment are still available without it.
Deferred delivery keeps discovered binaries out of the browser build and
publishes eligible source descriptors and verified license notices. When playback
selects a deferred face, the Pages asset route retrieves the pinned original
TTF or OTF from GitHub, verifies it against the catalog SHA-256 and serves it
from the Chromo origin. Original sources over 8 MiB or unavailable within the
request timeout fall back to the reading style until an eligible worker job
publishes a verified WOFF2. The worker still prepares WOFF2 for selected faces.
The automatic import keeps Apache, Ubuntu and OFL faces with a declared
Reserved Font Name analysis-only pending review. Unrecognized or missing
notices and embedding restrictions require review before inclusion.

A trusted metadata source can send an array of release observations to
`typography.ts … observe <observations.json>`. Each record carries the exact
edition reference, title, credited artist, HTTPS provenance, and an optional
artwork grant. Include corroborated edition aliases only when they identify
the same release, and supply a provenance URL that supports the mapping. A barcode can be
recorded for release proposals. The local artwork file must match the grant
hash. A licensed observation can stage a Creative Commons original from
Wikimedia Commons by listing its direct original URL and license in
`artwork.acquisition`. Supply the individual license evidence and a pinned
SHA-256 in the grant. A hash mismatch rejects the download. A
provider album reference and its artwork document different facts. A playback
video ID does not establish an album edition. A new metadata-only observation
can receive its first approved cover later through the same exact edition
reference. Replaying it keeps the edition key and cover. Conflicts and
inactive records stay unchanged. Use the operator `import` command to update
or revoke existing grants, or to add a first grant to an older metadata record.
The `ingest-licensed-credits` command accepts a permitted local export with
the dataset and permission source recorded. It applies only to exact enrolled
references. It stores proposed evidence and leaves reviewed claims unchanged.
It does not fetch or retain the source pages.

## Rights and ingestion

Provider modes and the current source-by-source access boundary are documented in the
[knowledge provider registry](knowledge-provider-registry.md). No external
metadata provider is enabled for automatic discovery.

- The pinned starter file has source and notice hashes for 21 OFL faces. The
  default bootstrap fetches the pinned Google Fonts starter files. Additional
  independent, commercial and user-authorized files use the same manifest
  format, supplied from a reviewed local directory. The worker fetches no URLs.
- Set the `analyze`, `web` and `convert` grants independently. A metadata-only
  typeface has no font file and grants set to false. To register it, supply
  `family` and `variant` instead. Operator review must confirm the license
  text and permission to deliver a converted file, including any reserved
  family names. The converter changes the container and retains shaping tables.
- The bootstrap opts two OFL Chinese reading faces into compact character sets.
  The character inventories come from the main exemplars of [CLDR 48.1](https://github.com/unicode-org/cldr/tree/225136a3bd3eff573f3d64c8fa25d6f9afa974ad/common/main) (`zh` and `zh_Hant`).
  Keep the [Unicode data license](../../typography/cldr-license.txt) with the
  inventories. Subsets preserve font copyright and license metadata and use
  distinct families. The publisher requires an active licensed parent face,
  verifies the subset asset hash, and checks that the reported coverage belongs
  to the parent. Full renditions remain available for other glyphs and if the
  optimized download fails. No text is sent to the server to generate a subset.
- Public assets have content-addressed keys. The active catalog controls
  delivery of the WOFF2 and its notice. Unpublished inputs and inference specimens
  remain in the private worker directory. Publish a replacement manifest to
  retire an entry. Existing browser and edge responses can live for five minutes.
- Supply editions by canonical key. Only put multiple provider references in one
  edition after confirming their equivalence. A YouTube video alias requires an
  explicit reviewed mapping. Spotify and Apple imports carry the actual album
  reference when it is available. Reviewed track aliases remain available for
  older editions. Artwork aliases use exact bytes,
  so re-encoded covers need an explicit reviewed mapping. A conflict aborts import.
- Supply cover bytes from an owned or individually licensed source. A grant records
  the file under the private artwork root, its SHA-256, evidence string, explicit `analyze` and `retainDerived` grants, and installed
  Tesseract languages such as `jpn+eng`. The pinned pack set is `eng`, `rus`,
  `ell`, `ara`, `heb`, `hin`, `tha`, `jpn`, `kor`, `chi_sim` and `chi_tra`.
  Choose up to four distinct packs in reading priority order. The default is
  `eng`. The import rejects unlisted packs and duplicate names. The worker checks rights before opening
  the image. Enable `publishEvidence` only if the grant permits public OCR and region evidence. Spotify, Apple Music and YouTube provider artwork stays out of analysis
  by default. The local inspector can read approved artwork on-device and only
  sends its hash to the catalog when the listener requests that lookup.
  When a linked recording has local artwork, the player can look up its
  known source release by provider ID. It applies that profile only when
  the cover's on-device hash matches the edition's approved artwork hash.
  An alternate local cover keeps its own styling and may be looked up
  separately from the inspector.
- Reviewed claim imports require a source type, retrieval date, evidence
  summary, lettering treatment, source permission, retention policy and review
  mechanism/date. An `id` names one claim lineage within its release manifest.
  Reimporting the same evidence is idempotent; changing it creates a new
  immutable version linked to the prior database claim and retires the old
  active row. Use separate IDs for independent sources, and include every claim
  that should remain active in the current manifest. `reviewed`, `proposed`
  and `withdrawn` remain separate claim statuses. Incoming user feedback does
  not update shared knowledge.
- Custom lettering requires an approved source hash, a normalized rendition hash,
  the matching role and text, license and proportional-scaling permission. The
  CLI accepts transparent PNG or WebP and a restricted path-only SVG subset.
  Use `python typography/lettering.py <file> <source-sha256> <normalized-output>`
  to inspect the normalized file and record its hash.

## Release import and job processing

A minimal fixture manifest is shown below. The artwork hash must equal the hash
of the supplied file. A metadata-only edition can omit the artwork grant.
References may identify a Spotify, Apple Music or YouTube item, authorized
artwork, a MusicBrainz release, a Discogs release, a checksum-valid UPC/EAN,
or local audio by SHA-256. An optional MusicBrainz release-group ID is stored
on the edition as disambiguation metadata. It does not independently resolve a
profile. Each reference alias remains explicitly attached to the edition in
its reviewed manifest.
Local audio records may also include the matching track title, ISRC,
disc/track numbers and duration. The CLI verifies that the metadata hash
matches an audio reference. It stores metadata only and does not store audio
bytes.

```json
{
  "release": {
    "key": "signal-room.original",
    "title": "Signal Room",
    "artist": "Fixture Artist",
    "edition": "Original",
    "artworkHash": null,
    "references": [{"provider": "youtube", "id": "fixture_video"}],
    "evidence": "Operator-reviewed release and video mapping."
  }
}
```

```sh
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db import /path/to/approved/edition.json
TYPOGRAPHY_TESSDATA_DIR=/tmp/chromo-tessdata \
TYPOGRAPHY_PYTHON=/tmp/chromo-typography-python/bin/python \
  npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db process /tmp/chromo-catalog /path/to/approved 10
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db inspect youtube fixture_video
```

An album profile request can queue an existing edition with a valid artwork and derived-data grant for OCR-supported roles that lack a reviewed, unambiguous attribution. A reviewed claim skips work for its own role, while completed recognition is reused per role. Pending work that includes a newly resolved role is marked stale and replaced with a job for the still-uncovered roles. The same rule applies when the scheduled worker enqueues reviewed editions.
The scheduled worker also prepares deferred, eligible font files for
unambiguous reviewed claims. If the original cannot be delivered, it checks
eligible same-family variants and any explicitly mapped reviewed substitute.
An edition with no artwork
grant can use this documentary path. The batch uses the same limit as job
processing. Proposed claims do not trigger font delivery.
Every job still makes one base OCR pass over the authorized cover so it can locate its requested text. Artist-only work skips title-specific recovery and matching. If both title and artist remain unresolved, they share one job and one scan.
For a metadata-only example, import
[`charli-xcx-brat-2024.json`](../../typography/knowledge/charli-xcx-brat-2024.json)
and inspect `musicbrainz-release ab55ac76-eee5-4f89-ac14-7bb9aa837bc8`.
This is the original green cover edition. Streaming IDs and barcode are shared
by different covers. The profile shows the documented Arial family and
rasterized treatment under Typeface evidence. This example is documentary only.

Each worker run also enqueues currently reviewed editions and handles a
bounded number of jobs. The playlist resolver can enqueue work through the
same profile lookup after it independently verifies a CC0 front cover.
The worker accepts only the resolver’s validated Internet Archive or
Wikimedia original, checks its byte hash, and removes the temporary
classifier input after the run. The published profile records visual
inference. The curated attribution path stays separate.
For a hosted deployment, run the worker periodically with a read-only artwork
mount, a writable directory for the catalog descriptors, an isolated restricted
network policy, and the chosen Neon credentials. The included Dockerfile is
for the worker. Build with `docker build -f typography/Dockerfile .`. The
build installs the [pinned Tesseract pack set](../../typography/ocr-models.json)
and verifies each download against the lock file. The worker checks the requested
packs at job time and fails the job if it cannot load one. If Tesseract
finds no album title, the worker tries the pinned RapidOCR PP-OCRv6 models
offline at the source size and can retry at a maximum edge of 1,080 pixels.
It accepts one complete reading or a unique sequence of fragments that
covers the title. Each fragment retains its own bounds. Complete fragments
with consistent casing can inform the listening view. RapidOCR alone cannot
establish an exact typeface. The image checks the wheel's model hashes with
networking disabled. See the [model license and
attribution notice](https://github.com/RapidAI/RapidOCR/blob/v3.10.1/python/MODEL_LICENSES.md).
Run
`process` with the same arguments as the CLI, a read-only artwork volume,
resource limits and an isolated development database first. For open
artwork, permit read-only egress to the validated artwork hosts and
their allowed archive storage redirects. Publish the same approved
catalog version the worker runs. In preview, start playback from a
publisher-linked edition and verify that the artwork and theme appear
while the profile advances from pending to a completed model result.
Check abstention, external failures, and track changes before release. The image build
also runs the CLI as the container user against a temporary PGlite database
with networking disabled, so missing worker dependencies fail the build.

`process` requires `TYPOGRAPHY_TESSDATA_DIR` so local and hosted jobs use the
same pinned data. Standalone recognition with system packs emits a separate
model name for development comparisons.

The job key scopes artwork, release text, catalog and model versions. Jobs have
90-second leases, at most three attempts and exponential retry backoff.
Recognition can use up to 75 seconds from the start of the claim attempt.
The remaining lease time gives the worker time to prepare and publish the result.
Verify the worker under its intended CPU quota using representative approved
covers before scheduling it. In a local half-core replay, one cover hit
the previous 50-second subprocess limit and finished in 57.9 seconds
with the updated lease budget. An earlier run at the same quota still
requested a retry. Check retry counts alongside completed-job durations.
Log fields include job ID, duration, rejection count and outcome. Failed
attempts identify the artwork, recognition, or publication stage. A
recognizer killed after reaching its subprocess deadline reports
`recognition-timeout`. The API does not publish worker input filenames,
raw image bytes, credentials or unreviewed feedback. Add an alert for rising
failed jobs and use bounded scheduled runs for predictable cost. Cloudflare request rate policies still
need to be configured for a public rollout.

## Troubleshooting and rollback

- A provisional profile may indicate waiting analysis, missing permission,
  an unavailable asset, insufficient evidence or a coverage fallback. Inspect
  the persistent worker status and catalog version. Re-run the same processing
  command after resolving a retryable failure.
- A new catalog/model or changed artwork, language pack selection or edition
  metadata yields a new job key. Keep the last approved catalog and release
  manifests for rollback. Restore the appropriate manifest, publish and process
  it against the same edition references. Cached historical profile rows remain
  available for audit. The selected runtime profile resolves only against the
  current inputs and delivery grants.
- Roll back application code before considering schema rollback. The new
  schema is additive. Keep the historical rows if they are needed for audit.
  Revoking an artwork grant suppresses current recognition. For a takedown,
  also purge historical derived data, worker source copies and CDN caches as
  the license or rights request requires.
- Record the installed binary and language pack versions alongside each
  environment. When changing them, bump the worker model version in Python
  and TypeScript before reprocessing if output compatibility can change.
  Stop the old worker schedule before switching model versions. Resume with
  the matching Pages and worker builds so two worker versions do not mark
  each other's queued jobs stale.

## Independent artwork benchmark

The [CircleCI classifier benchmark](../setup/CIRCLECI.md#classifier-benchmark) runs this corpus separately from app verification. Before promoting classifier, OCR, scoring, or catalog changes to the Vercel worker, require a successful matched report for the candidate commit and the catalog archive approved for that promotion. Record both in the release notes. Aggregate CI evidence does not replace the artwork and typeface rights review.


The [corpus manifest](../../typography/corpus-independent.json) records the
original cover source, exact bytes, creator credit, and a fixed Commons license
revision for each case. Keep artwork in a local evaluation directory. The worker
process command continues to use explicit local grants.

```sh
TYPOGRAPHY_TESSDATA_DIR=/tmp/chromo-tessdata \
  /tmp/chromo-typography-python/bin/python typography/evaluate_corpus.py \
  typography/corpus-independent.json /tmp/chromo-corpus-artwork \
  /tmp/chromo-catalog /tmp/chromo-corpus-report.json --stage
```

`--stage` downloads only the reviewed originals, checks their size and SHA-256,
and reproduces the recorded PNG preparation when needed. Use the pinned Pillow
environment so the prepared bytes match the manifest. Omit `--stage` for existing
local assets. When a source rate limits staging, retain the verified files and
resume after it allows new requests.

For a larger locked cohort, use `--include` for each additional manifest
and `--workers 4` to run up to four offline recognition processes. The
evaluator verifies all artwork and prepares the shared index before starting
the processes. The report keeps manifest order and records the actual worker
count. Compare latency only with the same worker count and comparable host
load. Cold index construction is a separate measurement.

Record the displayed title and its boxes before running recognition. Put each
artist or related set of editions in one split and keep held-out groups out of
threshold selection. Count each exact image once. Check visually for resizes
and near-duplicates, and group related pressings and alternate editions before
admitting them. A pictured font contributes to retrieval or rejection
metrics only with independently documented typography evidence. Retain author
credit, the source and the applicable license when sharing artwork. The manifest
identifies the single resized cover and its original.

The report records candidate coverage before scoring labeled fonts. Shortlist
metrics use the stored retrieval rank among candidates the worker returns.
Reranking metrics use their final similarity order. Both use the same
independently labeled in-catalog cases, including those with missed titles.
With no such cases, the sample count is zero and the interval is unavailable.
Run `typography/diagnose_corpus.py <report> <output>` to separate missing
title associations, split fragments, missing candidates and withheld
matches by split. Pass the artwork and registry paths together to trace
missed development and calibration titles. With the same paths,
`--annotated-titles` uses the independent transcription and its single
annotated box to test masking and ranking directly on those splits. This
diagnostic does not change recognition totals or supply a typeface label.

## Typography visual review

Generate the controlled recognition report first. Then copy the three generated
cover PNGs to the review directory so the player comparison uses the same bytes.
Use the same runtime and pinned OCR packs as the independent benchmark.

```sh
python typography/evaluate.py /tmp/chromo-catalog /tmp/chromo-review/recognition
cp /tmp/chromo-review/recognition/{archivo-1,bungee-2,no-lettering-2}.png /tmp/chromo-review/
npm exec -- tsx scripts/typography-visual.ts \
  "$baseline_url" "$candidate_url" /tmp/chromo-review /tmp/chromo-type-db
python typography/review.py /tmp/chromo-review \
  /tmp/chromo-review/recognition/recognition.json /tmp/chromo-corpus-report.json \
  --specimen-catalog /tmp/chromo-catalog \
  --specimen-catalog /tmp/chromo-review/recognition/worker
node scripts/typography-review-browser.mjs /tmp/chromo-review/typography-review.html
```

Set `baseline_url` and `candidate_url` to running local builds. Use
`--generated-comparisons path/to/player-comparisons.json` when saving a new
capture run alongside an earlier one. The comparison
expects the isolated database to contain the generated Signal Room fixture's
processed Archivo profile. Append saved profile responses from the local
typography API as optional JSON arguments. Use one snapshot per artwork hash.
Add a separate benchmark with `--additional-corpus path/to/manifest.json
path/to/report.json`. Repeat this option for each benchmark. The generator
verifies each report against its manifest and checks for duplicate covers or
split conflicts across the combined inputs.

To include same-text candidate specimens, pass the corresponding catalog with
`--specimen-catalog /tmp/chromo-catalog`. For the controlled benchmark, pass
`--specimen-catalog /tmp/chromo-review/recognition/worker`. Repeat the option for
each distinct catalog version. Keep the private source and delivery notice
directories available while generating the review. The report shows PNGs for
up to three candidates per title region when their catalog version, font
source, notice, delivery permissions, glyph coverage and axis values can be
verified.

The browser check uses the repository's Playwright Chromium and WebKit
binaries. It opens the report at desktop and mobile widths, decodes the images,
tests each filter and tests keyboard disclosure.

Open `/tmp/chromo-review/typography-review.html` in a browser. Keep the generated
PNGs and their relative paths alongside the HTML. The report checks attribution
and recorded artwork hashes against the checked-in manifest. It links
to the cited artwork revisions without embedding corpus images or font files.
The player previews cover three generated cases and any supplied licensed
comparisons. Captured CSS describes the
track title, and any supplied profile describes the album title. OCR confidence
and candidate similarities describe the benchmark run. Use the
[visual rubric](#visual-quality-rubric) to record human ratings.

### Visual quality rubric

For each release, review the approved source artwork and both player variants
on desktop and mobile. Use live playback for the motion score. Score each
criterion from 0 to 100 and record the reason, release edition, browser, viewport
and build. Leave criteria without evidence unscored. A complete case score is
the weighted sum. Report the number of complete cases, the case scores, their
mean against the 90% rubric target, and the share of human-reviewed cases rated
visually compatible against the separate 85% target. Record the compatibility
judgment per case alongside the rubric. Keep accessibility defects, clipping,
lyric synchronization and playback failures as independent gates.

| Criterion | Weight |
| --- | ---: |
| Letterform and typographic compatibility | 25% |
| Album aesthetic fidelity | 20% |
| Readability | 20% |
| Material and texture quality | 10% |
| Composition and hierarchy | 10% |
| Motion integration | 10% |
| Technical rendering quality | 5% |

### Capture licensed releases

Use a reviewed corpus manifest and its verified local artwork files. First
process the selected editions in the isolated database, and save their profile
responses. Serve the previous and updated builds locally. Record the commit
for each server and select the corpus case IDs to capture.

```sh
npm exec -- tsx scripts/typography-visual.ts \
  "$baseline_url" "$candidate_url" /tmp/chromo-review/licensed-player /tmp/chromo-type-db \
  --licensed /path/to/manifest.json /path/to/private-artwork \
  "$previous_commit" "$updated_commit" case-id
```

Pass more case IDs to capture more releases. Use a separate subdirectory for
each capture run and supply its `licensed-player-comparisons.json` with
`--licensed-comparisons` when generating the unified review. Include the
matching recognition manifest, report, and persisted profiles in that review.
The player uses the exact approved artwork bytes with generated audio. The
screenshots mask visible cover imagery and retain the typography, surrounding
palette and layout. The unified report checks the artwork and screenshot hashes
and the updated player’s returned profile ID before embedding the PNGs.
The selected-font specimens crop track and album title text using bounds
recorded by Chromium. For licensed artwork, the source is the hash-checked,
masked screenshot.
The crops retain the actual rendered materials and do not ship font files.
Captures without recorded title bounds still show the full comparison.
Licensed capture uses the pinned corpus validator and Pillow through
`TYPOGRAPHY_PYTHON`. The capture requires loopback origins and records each
server’s entry bundle hash alongside its supplied commit.

The delivered comparison uses `sain-58644703` from
`corpus-sain-expansion-1.json` and `sain-58646686` and `sain-58645887`
from `corpus-sain-expansion-2.json`. Use each manifest in a separate capture
run, or combine their unmodified case records into one version-1 manifest.

## Reproduce the expanded cover benchmark

Use the exact catalog, OCR pack locks, and manifest order listed in the
[recognition benchmark](recognition-benchmark.md). Stage only the pinned
licensed originals. The [source audit](source-qualification.md) records
attribution and exclusions for the new manifests. The separate
[scoring contract](scoring-contract.md) includes the local API command for
replaying reviewed records and scoring the observed profiles.
