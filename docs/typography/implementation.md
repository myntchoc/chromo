# Album typography implementation checklist

## Handoff status

The local integration is on `feat/album-typography`. The
[runbook](runbook.md) covers installation, migration, catalog publication,
rights-reviewed imports, worker operation, review generation and rollback.
The [phase gates](#gates) record the evidence and limitations for each phase.
The current CHROMO-03 reconnaissance, phase gap analysis and canonical
identifier work are tracked in the
[knowledge-engine handoff](knowledge-engine.md).

| Acceptance area | Current evidence |
| --- | --- |
| Real-cover recognition | 45 licensed covers across five manifests. V12 associated 10/43 printed titles, including 2/16 held-out titles. The combined evaluator validates all five manifests together. V13 associated 10/43 printed titles across the 45 verified covers, including 2/16 held-out titles. Typeface accuracy and the larger corpus remain open. The current target is 100 distinct rights-qualified covers. |
| Artist-only recognition | V13 associated artist text on two of the ten staged covers, the same two as the combined-role run. The artist-only output contained zero title regions. Artist lettering accuracy remains unmeasured. |
| Typeface accuracy | The licensed covers lack independent typeface labels. The real-cover recall, match precision and rejection targets remain unevaluated. Controlled results and their caveats are in the [recognition study](#recognition-study). |
| Review and rendering | The review has 48 cases and 101 local PNGs, including 48 selected player title specimens. Desktop and mobile Chromium and WebKit passed image loading, filter and keyboard checks. The 12 masked licensed player captures cover three albums and had zero measured horizontal clipping. |
| Playback upgrades | Chromium and WebKit passed the delayed catalog font and delayed artwork regressions across four viewport sizes. The player kept the current lyric stable and applied the upgrade on the next cue. All 16 checks passed again after integrating CHROMO-02. A follow-up passed in both engines on desktop and mobile with a resolved profile that still had pending recognition. The regression also covers keeping that profile through a transient refresh failure. Pending profile responses bypass the HTTP cache. Desktop and mobile checks in both engines also verified that a fixture album wordmark stays separate from the track title and timed lyrics during an upgrade. |
| Attribution evidence | Duplicate citations and declared reprints count as one publication. A probable attribution requires two source cross-checks. Visual and custom-lettering records cannot verify a typeface. |
| Reviewed substitutes | Operator imports can record a reviewed album-title or artist-name substitute. The resolver checks attribution, catalog delivery, and glyph coverage. It prefers an eligible variant from the same catalog family ahead of a reviewed cross-family substitute. The inspector shows the original family and reason. |
| Human fidelity | No human compatibility or overall visual rubric score has been recorded. See the [rubric](#visual-quality-rubric). |
| Edition identity | The profile endpoint accepts corroborating references. Local tests verify that conflicting editions and unknown references return the fallback. The operator MusicBrainz command stores barcode proposals and ambiguous results without changing reviewed aliases. A matching lookup can reuse that evidence for one hour. Live MusicBrainz verification remains open. |
| Knowledge discovery and corrections | Local tests verify a batch attempt cap, shared database provider limits, expiring misses across batches, and retrieval of factual reports by edition without changing reviewed claims. Local regressions verify the pending correction queue, acceptance and rejection, withdrawal and restoration, concurrent decisions, and private audit details. Edition reimports preserve accepted evidence for unrelated claim lineages. The handoff records the remaining live provider and moderation work. |
| CHROMO-03 acceptance | The knowledge engine handoff maps all ten journeys to local evidence and outstanding checks. Tests verify that reviewed knowledge supersedes cached inference and that asset revalidation checks the current license. A worker regression also verifies that withdrawing permission during OCR prevents the result from being saved. |
| Operations | Catalog, claims, profiles and jobs were verified on an isolated local database. A database regression test confirms that removing an edition’s artwork hash and grant clears the previous OCR job result and derived profile snapshots. Import, scheduler, and profile lookup paths are covered. An isolated upgrade test preserves completed jobs created before migration 0007. A local CLI rehearsal ran the real V13 worker on the licensed Frame cover and reused the saved profile on a repeated run. Hosted operator commands use a transaction-capable Neon client. Local tests cover concurrent imports and rejected reference collisions. Hosted migrations, latency and worker operations remain unverified. |

## Repository inventory

The starting point is the committed album presentation branch, `3d766758`.
The fidelity artifact documents 13 releases, 52 before-and-after views, and
DM Sans selected for all 13. Its newest 10-switch sample reported 16.8 ms p95
over 294 frame intervals. That is a historical browser measurement of the
prepared switch path. The distributor artwork has no inference grant in the
handoff. Preserve the case list and public observations for comparison. Use
rights-cleared font specimens and original synthetic covers for recognition tests.

| Area | Inventory and implementation direction |
| --- | --- |
| Listening view | Keep the React/Vite player, browser text shaping, cue-boundary transitions, and the existing palette, mascot, provider and playback logic. |
| Typography | Replace automatic comparison against bundled specimens in `cover-lettering.ts` and `local-artwork.ts`. Keep bundled interface and reading faces, and demo theme choices. |
| Inspector | Extend the existing Theme inspector for evidence, alternatives and corrections. |
| Providers | Spotify import supplies album names, Apple imports can supply Apple artwork, and YouTube uses embedded playback. Provider references and artwork rights are separate. Provider artwork is excluded from recognition unless explicitly cleared through an operator import. |
| API and storage | Keep Pages Functions, Clerk sessions, Neon HTTP and Drizzle migrations. Verify new migrations on isolated PostgreSQL before rehearsal on Neon. Keep existing preferences and song overrides readable. |
| Inference | Run font processing and OCR outside Pages. Start with operator-supplied, hash-bound files and a private catalog. Keep generated files, credentials and rights records outside Git unless deliberately cleared. |
| Dependencies | Evaluate fontTools, Pillow/FreeType/RAQM and Tesseract for catalog and recognition. No additional database or paid service is required for local verification. |
| Deployment | Production deployment and migrations require separate authorization. Catalog publication must be independent of frontend source or fixed classifier training. |

## Gates

| Phase | Status | Components and verification |
| --- | --- | --- |
| 1. Catalog and licensing | Complete with documented limitations | `typography/catalog.py`, starter source adapter, catalog publisher and delivery API. Ingested and published 21 pinned fonts to isolated PostgreSQL. Outer worker deployment and integration gates remain separate. |
| 2. Detection and retrieval | Blocked | `typography/recognize.py` detects real title regions and rejects uncertain matches. V5 indexed retrieval was 15/15 on the original evaluation and 38/40 on fresh synthetic labels. V7 placed the source in the retrieval top five on 20/26 multilingual synthetic titles. V11 associated 6/17 printed titles in the 19-cover corpus and 0/6 in the held-out split. A larger corpus, independent typeface labels and generalization across scripts and stylization remain open. |
| 3. Reranking | Complete with documented limitations | Same-text overlap and nine or fewer variable-axis specimens per candidate. V5 controlled top-five after reranking was 15/15 on original labels and 39/40 on fresh labels. No broad independent evaluation of transforms, typography scripts, or variable axes. |
| 4. Procedural typography | Blocked | `TypographyTitle.tsx`, `typography.css`, the existing palette and lyric stage produce procedural lighting, texture, sizing, alignment and motion effects. Synthetic screen captures are available. Discovery rights and human fidelity rubric remain open. |
| 5. Profiles and jobs | Complete with documented limitations | Migrations `0005` and `0006`, Pages routes, isolated worker, alias and profile tests, deduplication and lease recovery. Local warm profile requests reused the persisted snapshot under load. Hosted migration, operating budgets and hosted cache latency remain unmeasured. |
| 6. Shaping | Blocked | Browser shaping, on-demand catalog fallback and line-level rendering at unsafe word boundaries. Eleven script samples ran in the player. Chromium and WebKit regression tests cover timed splits, regional Chinese delivery errors and the YouTube transcript fallback. Complete glyph and shaping evidence across browser hosts and language subsets remains open. |
| 7. Verified knowledge | Complete with documented limitations | Reviewed source records, conflicts, provenance and independent delivery gating. Tested restricted attribution without serving the font. A reviewed metadata-only BRAT record documents Arial at the family level and the intentionally rasterized cover treatment. Profile and scheduler regressions verify title OCR bypass, retained completed recognition for other roles, and unknown-release queueing. Whole-artwork jobs can defer other unresolved roles. No variant or delivery rights were established. |
| 8. Custom lettering | Complete with documented limitations | Reviewed, hash-bound transparent raster and restricted SVG path formats. Tests reject external SVG resources. Official assets require an appropriate grant and have not been obtained. |
| 9. Corrections and preferences | Complete with documented limitations | Device and Clerk-scoped versioned choices, preview and reset, plus separate factual and quality reports. Tests cover isolation and persistence. Broader cross-release preference learning and moderation tooling remain open. |

## Data flow and service boundaries

Release aliases resolve to one reviewed edition. Edition grants bind exact
artwork bytes to the worker input. The worker builds model-specific descriptors,
records OCR bounds, retrieves eligible catalog variants, reranks with same-text
specimens and stores the pool with its model and catalog versions. Pages resolves
a profile from that result, verified attributions and authorized lettering.
Profiles are content-addressed snapshots. Approved edition lookups can enqueue one job per input version. The public font
and asset routes use the active catalog. Account routes apply a Clerk owner to personal adjustments and
feedback. The player applies typography after the face loads and at a lyric
boundary when playback is active. The local player can start from a neutral or
artwork-inspired profile while the optional catalog request runs.

## Recognition study

The [benchmark script](../../typography/evaluate.py) generates original covers
with pinned OFL faces, distinct family groups for calibration and evaluation,
and blank and unknown-font controls. “Unknown” means the font was removed from
the evaluation catalog. This study uses upright Latin lettering. It exercises
loading and ranking, with limited realism for commercial albums and logos.

| Metric | V1 held-out | V3 held-out | Initial target |
| --- | ---: | ---: | ---: |
| Top-five retrieval recall, indexed faces | 10/15 | 14/15 | ≥95% |
| Top-five after same-text reranking | 13/15 | 15/15 | ≥95% |
| Accepted match precision | 12/12 | 13/13 | ≥95% |
| Rejection of unknown or blank samples | 9/9 | 9/9 | ≥90% |
| Detected title region, indexed samples | 13/15 | 15/15 | Diagnostic |
| Median analysis time, 24 held-out samples | 309 ms | 283 ms | Local observation |

V2 added capitalization-aware glyph and proportion features. V3 retried OCR
using visually detected flat-background bands, with the same match and margin
rules. V3 figures are repeated-test results after examining failure modes.
They do not establish independent final generalization. The report regeneration
concurrent with browser checks reproduced the counts, with 1,610 ms median
worker time on the loaded host. For scale, 13/13
precision and 9/9 rejection have approximate Wilson 95% lower bounds of
77% and 70%, respectively. The parent Python peak RSS was about 62 MiB.
Separate OCR process peak RSS was about 43 MiB. One local durable-job smoke
reported 1,356 ms from claim through writeback, including an uncached startup,
and its public profile resolved as a visual approximation using Archivo.
The subsequent import and profile read exercised the explicit derived-data
grant and the revision-aware release import.

## Original release references

Retain these cases for comparisons where permissions allow. Commercial artwork,
typographic artwork, and previous screenshots remain in the private audit folder.
The current benchmark did not OCR, embed, redistribute or quality-score them.

| Regression cases | Reserved cases |
| --- | --- |
| Abbey Road (Remastered) | Metallica (Remastered) |
| Kind of Blue | Discovery |
| Jubilee | Punisher |
| Unknown Pleasures (2019 Digital Master) | A Moon Shaped Pool |
| The Dark Side of the Moon | |
| Vespertine | |
| The Beatles (The White Album) | |
| The Velvet Underground & Nico (45th Anniversary Edition) | |
| Carrie & Lowell Live | |

The original 13 releases remain excluded from automated analysis. The
independent study below covers 19 openly licensed releases. The first controlled
study used 39 generated covers. Human compatibility and visual-rubric scores
remain unmeasured.

## Independent cover recognition

The [reviewed corpus](../../typography/corpus-independent.json) contains 19
releases by 12 artist groups with Creative Commons artwork licenses. Each
entry links to its rights and attribution record and pins the inputs by SHA-256.
Eighteen covers use the original image bytes. The licensed *On the Northline*
cover uses a 960-pixel PNG prepared from the pinned 3,595-pixel original to
stay within the worker's image limit. At the time, the target was 500 releases.

Artwork and artist groups were assigned to development, calibration and
held-out sets before OCR. The [evaluator](../../typography/evaluate_corpus.py)
reports album-title association against release metadata, literal OCR
transcription, and independent title box overlap at intersection-over-union
of at least 0.50. One printed title can occupy several boxes. The pooled
result describes this collection. The reported Wilson intervals assume
independent observations and therefore do not account for related releases.
The first ten covers used the English OCR pack. Four of the seven covers
originally held out came from one artist group. This table records the original
V7 split before its results were inspected.

| Measure | Development | Calibration | Held-out | Pooled |
| --- | ---: | ---: | ---: | ---: |
| Releases | 1 | 2 | 7 | 10 |
| Printed title associated with release | 0/1 | 1/1 | 1/6 | 2/8 |
| Literal printed title transcribed | 0/1 | 1/1 | 1/6 | 2/8 |
| Annotated boxes overlapping OCR | 0/1 | 1/1 | 6/10 | 7/12 |
| False title association on an untitled cover | 0/0 | 0/1 | 0/1 | 0/2 |

*The Technicolour Liquid Audio Machine* produced both title fragments as
separate OCR regions, leaving the complete title unassociated. *On the
Northline* was read with one final letter wrong. The run returned zero accepted
font matches. No release had independently verified typeface ground truth,
so the denominators for retrieval recall, accepted-match precision, and
out-of-catalog rejection are zero. The evaluator separately tracks rejection
after ranking and cases withheld by the profile, which can also occur when
OCR fails or when regions disagree on an accepted font. Keep the inspected held-out examples
out of any future independent score for changes tuned against them.

The isolated PGlite worker completed all ten analysis jobs on their first
attempt. All ten artwork aliases returned resolved profiles with the
neutral title fallback, and every profile's OCR text, region role and match
agreed with the standalone report. This checks the local profile path for
the corpus. Hosted behavior remains open.

### V8 split-title recognition

The worker associates two or three high-confidence, vertically ordered rows
when they form the exact normalized release title in one orientation. For
spaced alphabetic titles the rows must break at a word boundary. The worker
keeps each row's text, confidence and rectangle and does not rank fonts on
the grouped evidence. Whole-title reads and verified font claims keep their
existing paths.

On the original ten covers V8 recovered both title fragments of *The Technicolour
Liquid Audio Machine*. It raised title association from 2/8 to 3/8 while literal
whole-title transcription stayed at 2/8. The local durable job persisted both
fragments with neutral title fallback. Four generated covers at 0°, 15°, −30°
and 90° recovered both artificial title rows. The original synthetic recognition
suite retained 15/15 top-five recall, 14/14 accepted-match precision, 6/6 unknown
rejections and 3/3 blank rejections on its evaluation subset.

The current manifest moves the inspected groups to development or calibration
and holds out six newly obtained artist groups. Each of the nine added releases
has a manual title annotation and uses the English OCR pack. The added covers
include self-titled releases, low-contrast titles and small lettering. The
expanded set still lacks independently documented typeface labels.

| Expanded corpus | V7 | V8 |
| --- | ---: | ---: |
| Title association across 19 covers | 2/17 | 3/17 |
| Title association on six newly held-out artist groups | 0/6 | 0/6 |
| Literal whole-title transcription | 2/17 | 2/17 |
| Annotated boxes overlapping OCR | 10/23 | 10/23 |
| False title association on an untitled cover | 0/2 | 0/2 |

Both versions used the same 19 inputs and catalog. The pooled improvement
comes from the development case that motivated the change.

### V9 artist and title on one OCR line

When one OCR line contains both the complete album title and artist credit,
the worker checks for a unique word boundary with sufficient OCR confidence
and separate, vertically aligned rectangles. It derives each region from
its own OCR word boxes. The title's visual comparison uses a crop that stays
inside its horizontal bounds. Ambiguous partitions remain unresolved, and the
region limit preserves both sides of a recovered credit.

On *What We Bring*, V9 separated `BEN WENDEL` from `WHAT WE BRING`.
The title box overlapped the manual annotation at 0.853 IoU. The local
worker stored both regions and 12 title candidates. No candidate cleared the
acceptance gates, so the profile kept neutral fallback.

In a four-cover generated test, two Archivo titles with nearby Instrument
Serif artist credits correctly matched Archivo in both reading orders.
The worker withheld a match for a Bebas Neue title when its source face was
removed from the evaluation index. It also left a repeated-word line
unassigned when two different artist/title splits fit the metadata.

| Expanded corpus | V8 | V9 |
| --- | ---: | ---: |
| Title association across 19 covers | 3/17 | 4/17 |
| Title association on six held-out artist groups | 0/6 | 0/6 |
| Literal whole-title transcription | 2/17 | 3/17 |
| Annotated boxes overlapping OCR | 10/23 | 11/23 |
| False title association on an untitled cover | 0/2 | 0/2 |

*What We Bring* was a development case. The six held-out titles remain
unassociated. The evidence still does not support an independent estimate
of typeface-identification accuracy.

### V10 low-contrast title recognition

A bounded OCR pass subtracts a blurred luminance background and amplifies
the local contrast. It runs when the original OCR and deskew passes leave
the title unresolved. The worker reserves up to four seconds within the
existing OCR budget for this attempt. It accepts one exact metadata title
reading at 0.90 confidence or higher. The coordinates stay in artwork space,
and font ranking uses the original image and existing acceptance gates.

On *Wobble*, V9 returned no OCR regions. The local V10 profile stored
`WOBBLE` at 0.962 OCR confidence with 0.674 overlap against the annotated
box. The original image produced 12 candidates. None qualified for a visual
match, so the profile kept neutral fallback. This is a development case
with no verified typeface label.

In an additional controlled comparison, V9 recovered 0/6 faint titles and
V10 recovered 4/6 across lighter and darker lettering on gradients. Three
title-absent controls contained a smooth gradient, a repeated shape pattern,
or an artist credit. Neither model associated a title on those controls.
No faint-title fixture produced an accepted typeface.

| Expanded corpus | V9 | V10 |
| --- | ---: | ---: |
| Title association across 19 covers | 4/17 | 5/17 |
| Title association on six held-out artist groups | 0/6 | 0/6 |
| Literal whole-title transcription | 3/17 | 4/17 |
| Annotated boxes overlapping OCR | 11/23 | 12/23 |
| False title association on an untitled cover | 0/2 | 0/2 |

The sole new title association in the licensed corpus was *Wobble*. The
original generated evaluation preserved 15/15 top-five recall for known
fonts, 14/14 precision for accepted matches, 6/6 unknown-font rejections,
and 3/3 blank-cover rejections. The seven controlled orientation and
lettering cases passed their expected outcome checks within the revised
retry budget.

### V11 sharpening retry

A development-only preprocessing probe recovered one previously missed title
across six printed-title misses. The grayscale sharpening pass now runs after
local contrast when upright OCR found text and time remains in the existing
budget. The worker requires one complete exact metadata reading with confidence
of at least 0.90. A second complete region at 0.80 or higher makes the evidence
ambiguous. Font ranking still compares ink from the original image. The
contrast retry retains its existing time reservation, so a slow analysis may
skip sharpening.

The local worker completed an approved job for *On the Northline*. Its persisted
album profile recorded `on THE NORTHLINE` at 0.910 OCR confidence and kept the
neutral title fallback. The detected box overlapped the hand annotation at
0.450 IoU, below the 0.50 criterion.
The case came from development and has no independently verified typeface.

| Expanded corpus | V10 | V11 |
| --- | ---: | ---: |
| Title association across 19 covers | 5/17 | 6/17 |
| Title association on six held-out artist groups | 0/6 | 0/6 |
| Literal whole-title transcription | 4/17 | 4/17 |
| Annotated boxes overlapping OCR | 12/23 | 12/23 |
| False title associations on untitled covers | 0/2 | 0/2 |

The pooled Wilson 95% intervals for title association were 13%–53% in V10 and
17%–59% in V11. The original generated evaluation retained 15/15 top-five
recall, 14/14 accepted match precision, 6/6 unknown rejection and 3/3 blank
rejection. The seven controlled orientation and lettering checks also passed.
These runs leave held-out association and independently labeled real-cover
font retrieval open.

### Sain Records held-out pilot

Wikimedia Commons listed 498 files in the Sain Records cover collection. The
metadata query returned CC BY-SA 3.0 for all 498, and 495 had the confirmed
permissions category. These are candidate counts. Artwork eligibility,
artist and edition groups, and title boxes still require review before the
files can enter the benchmark. [Sain Records cover collection](https://commons.wikimedia.org/wiki/Category:Sain_(Records)_Ltd,_album_covers)

The [pilot manifest](../../typography/corpus-sain-pilot.json) separately locks
two permission-confirmed 400 × 397 covers from distinct artist groups.
Both title annotations were made before running OCR. Using the same V11
worker and English OCR pack, the pilot associated and exactly transcribed
`Ann!` at 0.964 confidence. It missed the thin, low-contrast title
`alleluia`. Title association, literal transcription, and box overlap
each scored 1/2. Neither release has independent typeface ground truth.
These two cases remain separate from the historical 19-cover comparison.

### Sain Records expansion, first batch

The [first expansion manifest](../../typography/corpus-sain-expansion-1.json)
adds eight hand-annotated covers, bringing the licensed evaluation across the
three manifests to 29 covers against the target in use at the time. Rights metadata, published release
credits, media dimensions and duplicate names reduced the candidate list
before sampling. The first eight of the 24 selected files downloaded before
Wikimedia returned a rate limit. Their byte counts and SHA-256 hashes were
verified. Checks across all 29 covered exact duplicates, a coarse perceptual
hash screen and known artist or release relationships.

Track credits linked the Welsh male choir compilation to Côr Godre’r Aran’s
*Evviva!* and linked *Perlau Ddoe* to the Hennessys. The final grouping puts
the linked releases in the same split. The choir compilation moved from the
preliminary held-out group to calibration. [Welsh male choir compilation](https://na-nog.com/products/gorau-corau-meibion-sain-scd2012-5016886201221) · [The Hennessys on Perlau Ddoe](https://s.awa.fm/track/21c57f1445363bbe6097)

| V11 title measure | Development | Calibration | Held-out | Total |
| --- | ---: | ---: | ---: | ---: |
| Any album-title association | 1/4 | 0/3 | 1/1 | 2/8 |
| Album-title association at OCR confidence ≥0.80 | 1/4 | 0/3 | 0/1 | 1/8 |
| Exact transcription in one OCR region | 1/4 | 0/3 | 0/1 | 1/8 |
| Annotated boxes overlapping any OCR region | 1/5 | 3/4 | 1/1 | 5/10 |
| Annotated boxes overlapping an associated title region | 1/5 | 0/4 | 1/1 | 2/10 |

The pooled Wilson 95% interval for any title association is 7%–59%. Box overlap
uses at least 0.50 intersection over union. Exact transcription gives credit
when one OCR region contains the entire reference, including printed
punctuation and case. It can miss a correct reading spread across several
regions. This is an English-pack OCR evaluation on Welsh and bilingual
prints. The batch has no independently documented typefaces and no accepted
font assignments.

An isolated database resolved all seven typography roles for all eight
editions. Artwork-alias lookups returned distinct persisted V11 profiles with
neutral album-title fallback. The first worker run completed eight jobs.
Repeating the same processing command ran zero jobs.

### V12 localized title-fragment retry

When the previous OCR passes cannot associate a title, V12 can retry one area
around an upright reading of the exact title suffix. This requires a suffix
confidence of at least 0.90 and one spatially distinct weak reading of the
expected prefix nearby. Multiple measurements of the same area are allowed.
The retry uses the unmodified pixels in that area at up to 3× scale, with
a 960-pixel edge limit, and shares the original deadline. It requires one
matching crop row with confidence of at least 0.90 and no second crop row at
0.80 or above. The pair must also pass the original title-fragment alignment
and ambiguity rules. Both rows retain their own geometry and withhold font
ranking. Longer analyses may consume the budget before this retry runs.

On the development cover *Thoughts & Memories*, the retry recovered
`Thoughts` at 0.963 alongside `Memories` at 0.934. The resulting stored
profile kept neutral album-title fallback. The two individual boxes do not
reach 0.50 intersection over union with the single annotated title block.

| Sain first batch | V11 | V12 |
| --- | ---: | ---: |
| Any album-title association | 2/8 | 3/8 |
| Album-title association at OCR confidence ≥0.80 | 1/8 | 2/8 |
| Exact transcription in one OCR region | 1/8 | 1/8 |
| Annotated boxes overlapping an associated title region | 2/10 | 2/10 |

The worker used the same eight locked inputs and catalog. The one changed
case was the development cover that motivated the crop. The pooled Wilson
95% interval for V12 title association is 14%–69%. The 19 historical covers
and two held-out pilot covers retained identical OCR regions. The 39 original
generated cases retained their V11 recognition outcomes, and all seven
orientation and lettering stress checks passed. These runs leave the gain in
held-out recognition unverified.

### Sain Records expansion, second batch

The [second expansion manifest](../../typography/corpus-sain-expansion-2.json)
adds 10 annotated, hash-verified covers. The combined licensed corpus now
contains 39 covers across four manifests, with 18 development, nine
calibration and 12 held-out cases. Eighteen of the 24 selected expansion
files have staged. Wikimedia rate-limited the remaining six.

The choral releases stay in calibration. *Brothers in Harmony* links to the
first compilation through Band Cory, and the first compilation also credits
Côr Godre’r Aran. The separately printed volume marker on Dafydd Iwan a’r
Band’s *Yn Fyw!* binds the case to Sain SCD2296. The annotated title region
excludes the volume marker. [Festival credits](https://sainwales.com/products/the-london-welsh-festival-of-male-choirs-gwyl-corau-meibion-cymry-llundain-2010) · [Compilation credits](https://na-nog.com/products/gorau-corau-meibion-sain-scd2012-5016886201221) · [Dafydd Iwan discography](https://wici.porth.ac.uk/index.php/Iwan%2C_Dafydd_%28g.1943%29)

V12 associated none of the ten printed titles. It produced OCR regions
overlapping five of 15 annotated boxes at 0.50 intersection over union or
higher. The cases used the English OCR pack, including the Welsh and
bilingual covers. The batch includes small lettering, a rotated title and
multi-line bilingual layouts. It adds no independent typeface ground truth.
Each case stayed in the results after evaluation.

All ten editions resolved to distinct persisted profiles in the isolated
database, with all seven roles and neutral album-title fallback. Processing
the same ten jobs again added zero analysis runs.

### Sain Records expansion, third batch

The [third expansion manifest](../../typography/corpus-sain-expansion-3.json)
covers the final six files in the 24-cover selection. All six were annotated
before evaluation and passed the file locks, duplicate screens and combined
split checks. The complete licensed set now has 45 cases across five
manifests, with 20 development, nine calibration and 16 held-out cases.
The Gwawr Edwards and Maldwyn Theatre releases remain grouped with their
previous held-out cases.

V12 associated none of the six titles and produced OCR regions overlapping
four of eight annotated boxes at 0.50 intersection over union or higher.
Across the 43 printed titles in the complete licensed set, it associated
10 titles, including two of 16 held-out titles. The new cases add a
blackletter artist wordmark, distressed title lettering and Welsh title
text. All use the English OCR pack. Typeface ground truth is still missing
for the licensed cases.

The isolated database resolved all 24 Sain expansion editions into distinct
V12 profiles. Each snapshot contained all seven typography roles and used
neutral fallback for the album title. The final batch completed six jobs.
Running the same job process again added zero analysis runs.

## Player and shaping measurements

The [browser capture script](../../scripts/typography-visual.ts) drove the actual
player with generated audio and three covers in Chromium at 1440 × 900 and
390 × 844. The baseline was built from `3d766758` and the candidate used the
local catalog created by the worker. The candidate captures included the
Archivo approximation, a procedural treatment, and a cover with no lettering.
The comparison captured 12 views and reported zero horizontal overflows or
title clipping by scroll-width measurement. The render-frame p95 was 16.8 ms
for both builds over 180 samples per build. Median play-control appearance was
127.5 ms before and 120.5 ms after, six page preparations each. Those short
local measurements do not establish a production performance gain or budget.

Eleven original phrases exercised Latin, Cyrillic, Greek, Arabic, Hebrew,
Devanagari, Thai, Japanese, Korean, Simplified Chinese and Traditional Chinese.
Chromium reported corresponding platform or loaded web fonts for all eleven.
For the Arabic fixture, deliberately timed pieces of one joined word displayed
as a single RTL phrase with zero word-span boundaries. This is a Chromium smoke
test. It does not establish glyph coverage for every character or platform,
and it does not verify visual shaping correctness across a broad corpus.

[Browser regression tests](../../tests/browser/lyric-shaping.pw.ts) exercise
timed parts that cut through a decomposed Latin accent, an English word with
an `ffi` sequence, an Arabic phrase containing Latin text, a Myanmar conjunct,
and a Hangul syllable written as jamo. The player keeps one paragraph of
uninterrupted text active over each pair of timestamps. Imported TTML with
word boundaries and Chinese cues timed at whole grapheme boundaries still
advance the highlight based on the media clock.

The main player and YouTube player share reading font selection for timed
lyrics, untimed transcripts and translations. The browser tests exercise a
`zh-Hans-SG` lyric with failed subset and full-font downloads, and a
`zh-Hant-TW` YouTube translation that falls back when its catalog lookup
fails. These checks verify the font request sequence, readable layout and
timing on test devices. A separate test with the pinned catalog held the
Simplified Chinese subset response open. The Thai font rendered while that
response was pending. Chromium attributed all five Chinese glyphs to the
downloaded subset after release. Over two engines and two viewport sizes,
Thai and Chinese text widths changed by up to 11.5 CSS pixels, line box
heights changed by less than 0.02 CSS pixels, and the tested lines fit
horizontally. These measurements cover two short cues, with broader
cross-platform glyph coverage and layout stability still open.

The catalog has 21 WOFF2 files totaling 23,909,768 bytes. The largest face is
7,781,144 bytes, which remains a risk on a slow connection even though it is
loaded selectively. Static title and shader performance are separate from the
recorded frame cadence. Hosted query latency, browser memory, rate limits,
edge cache performance and production font transfers remain unmeasured.

### Warm profile delivery

The profile lookup reads the active edition, catalog version, claims and
lettering in one statement before using those inputs to resolve the snapshot.
An integration fixture reuses the ID and timestamp of a pre-change snapshot
containing conflicting claims and authorized lettering. A mixed active catalog
produces a different snapshot, and restoring the catalog reuses the prior
snapshot.

The direct API handler was exercised against the same local PGlite database
and previously stored *Wobble* profile. Across five alternating runs per
implementation and concurrency level, all 1,600 responses returned the
same 4,813-byte JSON body and 45-second cache header. The candidate used four
SQL statements per request, down from seven. Both implementations performed
zero writes and returned zero errors.

| Concurrent requests | Baseline median run p95 | Candidate median run p95 |
| --- | ---: | ---: |
| 1 | 15.3 ms | 13.2 ms |
| 8 | 93.8 ms | 91.5 ms |
| 32 | 291.1 ms | 244.6 ms |

Run-level p95 ranges overlapped at each concurrency. At concurrency 32
the baseline ranged from 260.2 to 362.5 ms and the candidate from 227.1 to
332.8 ms. The statement count verifies a reduction in database work
for this request. The timings reflect a single local database, one resolved
profile and no network transit. Hosted Neon, the edge and the browser cache
require separate measurements.

### Unified visual review

The [review generator](../../typography/review.py) combines 12 before-and-after
player screenshots across three generated covers, the controlled V12 OCR
results, 45 covers across five independent manifests, and 29 locally
persisted profiles.
The generated comparison includes title-region overlays, two OCR specimens,
candidate ranks and similarities, measured horizontal clipping, and captioned
track-title fonts and materials. The independent cases show annotated title
transcriptions, attributed artwork references, OCR bounds, and automated
findings. The review flags a missed title box even if an unrelated OCR region
overlaps that box. The 28 supplied licensed-edition album-title snapshots
all resolved to neutral fallback. Cases without a snapshot remain
distinguishable from a neutral decision. The archive embeds generated artwork
and specimens.

The review also pairs 12 Chromium captures for three licensed releases across
desktop and mobile. The previous rendering uses `3d766758` and the updated
rendering uses `c77ef1ce`. The local player loaded each exact licensed cover
with generated audio and matched the updated artwork hash to its resolved
profile. Capture checks associate the profile response with the rendered
inspector, fingerprint the served entry bundles, and verify the mask color
before writing each PNG. The shared images mask the cover artwork. The cases cover a
recovered title fragment, a rotated-title miss and a long bilingual-title
miss. The measured player and track-title boxes had no horizontal clipping
or overflow in the 12 captures. The saved album-title profiles retained
neutral fallback. The captions show the captured track and album heading
fonts and styles. The displayed treatments still reflect local artwork
direction, with metal and neon materials in these captures.

The OCR disclosures include 24 same-text PNG specimens from the top three
recorded candidates per title region where the exact benchmark catalog permits
delivery and the font covers the text. Each specimen uses the recorded axis
settings. The candidate ranks describe OCR evidence. The player captions
describe the rendered choices. The 48 selected-font specimens crop the track
titles and album headings directly from the 24 player captures. They retain
the visible text treatment in each capture. The licensed previews still use
DM Sans for the album headings. The refreshed Signal Room profile resolves
the album title to an Archivo visual approximation.

The rendered review passed at 1440 × 900 and 390 × 844 in both Chromium and
WebKit. Each run decoded 101 local PNGs after opening the comparisons and OCR
disclosures, counted 48 cases and 45 credited source links, and exercised the
five filters, keyboard disclosure and reset. None had horizontal page overflow or script
errors. These checks cover the review interface. The player screenshots use
Chromium. The licensed comparison covers three of the 45 licensed cases.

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

Human scores are pending. The screenshots support a static comparison for
the three generated cases and three licensed cases. Human compatibility and
motion integration across both builds remain unevaluated.

## Standards review

Two independent preference defects were fixed. The Save control now waits for
the selected face's own metadata and load result. An earlier GET response can
no longer overwrite a later saved preference within the same account and role.
The reviewer also exercised release imports against isolated PostgreSQL after
the fix for partial writes and confirmed that failed lettering validation
preserves the prior edition and that omitted claims retire from current resolution.

## Spec review

The review found six material gaps in the first integrated commit. Follow-up
changes added recognition-report filters and specimens, stable local override
identity, role font consumption, approved-edition enqueueing, and procedural
catalog candidates for curated treatments. General perspective estimation, independent classification of handwriting and decorative lettering, broader preference
learning, and real-release recognition and fidelity validation are still open.

The final two-project browser run passed 126 tests on Chromium desktop and
WebKit compact. Four private mascot tests were skipped because the private assets
were unavailable in this worktree. The Pages runtime smoke, migration consistency,
typecheck, lint and eight Python tests passed. The 209-test Vitest run passed
under the default timeout once the browser run finished. An earlier concurrent
run timed out in an existing migration fixture, and a rerun with a temporary
20-second per-test limit passed.

## Rotation and connected lettering

The v4 worker projects detected bounds back onto the artwork and reports the
original orientation in degrees counterclockwise. It tries a bounded set of
rotations when title OCR is weak. If a flat horizontal band has credible OCR,
it estimates small skew from the lettering mask before running another pass.
The uppercase Latin connected-ink check can withhold a visual match when a
long joined section has no equivalent in the best candidate. This evidence
does not establish custom or official attribution.

Re-run the controlled checks with:

```sh
python typography/evaluate.py /path/to/catalog /path/to/upright-review
python typography/evaluate_transforms.py /path/to/catalog /path/to/transformed-review --check
```

V4 reproduced the 39-cover benchmark counts for V3, including held-out
top-five retrieval of 14/15, reranking of 15/15 and unknown or blank rejection
of 9/9. A separate seven-cover stress set recovered all four known faces at
15°, −15°, 30° and 90°. The joined display face was withheld, the artist
label was recovered at −90° in the artist role, and the out-of-catalog
rotated face was rejected. All seven expected outcomes and orientations
passed the executable stress-set check. The same check scored v3 at 0/7.
V3 missed all four transformed indexed titles and accepted the joined
display lettering as Oswald. The v4 model also processed an approved job
through the local database and returned Archivo via the profile resolver. The stress set uses original flat-background Latin specimens from
pinned fonts. Broader background styles, perspective, handwriting, curved
lettering and multilingual OCR remain unverified.

The standards and spec reviews reproduced two defects in the initial v4
commit. Vertically separated marks could be merged by their horizontal
projection, and a rotated artist name was discarded when no title was found.
The fixes measure connected components, preserve separate artist evidence,
and apply the OCR timeout policy at the point each retry starts. The
connected-ink thresholds still need a separate, more varied calibration set.

## Chinese font delivery

The catalog can now publish an optional web subset of an explicitly approved
OFL face. The subset preserves OpenType layout features, variable weight, license
and copyright metadata, and uses a distinct family name. The browser selects the
subset only when its character map covers the required text supported by the
parent. The Chinese subsets include common Latin and CJK punctuation. An uncovered
character, variation selector or failed subset load uses the full face. This
adds no database migration.

| Reading face | Full WOFF2 | Common-character WOFF2 | Reduction |
| --- | ---: | ---: | ---: |
| Simplified Chinese | 7,781,144 bytes | 669,108 bytes | 91.4% |
| Traditional Chinese | 5,424,168 bytes | 725,456 bytes | 86.6% |

The [browser verification script](../../scripts/typography-subsets.ts) checks
the actual player and catalog in isolated PostgreSQL. Seven cases passed each
in mobile Chromium and WebKit.
For each locale it confirms the smaller transfer on covered lyrics, the full
transfer for a glyph outside the subset, and the full transfer after a
simulated subset outage. A separate case delays font metadata and stalls the
subset to cover the full-font retry deadline. Chromium also checks that all
glyphs in the mixed-script phrases come from the selected downloadable face. The percentages
apply to these published renditions. Corpus-wide hit rate, Korean payloads and
production font delivery remain unmeasured.


## OCR frame rules and fresh labels

V5 excludes an outer OCR token that resembles a narrow vertical rule and
extends past both edges of the text band. This preserves internal punctuation
and keeps the matched specimen and bounds focused on the title. In the
original benchmark, OCR had read the frame around Bungee's lettering as
pipes. Removing the rule tokens resolved the remaining top-five miss without
changing the match or ambiguity thresholds.

| Evaluation | Indexed top-five retrieval | Indexed top-five after reranking | Accepted match precision | Unknown or blank rejection |
| --- | ---: | ---: | ---: | ---: |
| Original V4 | 14/15 | 15/15 | 13/13 | 9/9 |
| Original V5 | 15/15 | 15/15 | 14/14 | 9/9 |
| Fresh labels V4 | 38/40 | 39/40 | 34/34 | 24/24 |
| Fresh labels V5 | 38/40 | 39/40 | 34/34 | 24/24 |

Run the fresh evaluation with `python typography/evaluate.py /path/to/catalog
/path/to/review --fresh-labels`. Eight previously unused titles include
mixed case, different widths and changing placement. They reuse the prior
font families and illustration motifs. The Bungee `HARBOR BELLS` fixture is
an overlap stress case because the centered lettering reaches the drawn side
rule. It remains in the evaluation and missed initial top-five retrieval.
The other fresh retrieval miss was a low-confidence Bungee line with an
inserted OCR word space. The seven transformed fixtures also retained their
expected outcomes in V5. The fresh cases have 16/16 unknown-font and 8/8
blank-cover rejection. All 40 indexed cases produced a title region and
39/40 transcribed the title correctly when capitalization was ignored.
A tall outer pipe with frame-like geometry can still be ambiguous, and the
controlled samples do not establish performance on independent real artwork.


## Perspective normalization

V6 can rectify a horizontal trapezoid in uppercase Latin lettering. It
estimates two edges from separated glyph bands after OCR and checks how many
bands support the fitted geometry. Matching uses the rectified ink only when
the height difference and fit agreement pass the geometry bounds. This
decision uses observed glyphs alone. The output canvas preserves ink outside
the fitted edges, such as detached accents. The worker retains the artwork bounds and
records the estimated right-to-left height ratio and number of supporting
bands. Match thresholds remain unchanged.

| Generated comparison group | V5 | V6 |
| --- | ---: | ---: |
| Accepted source face on projected lettering | 0/12 | 3/12 |
| Source face ranked first after same-text reranking | 7/12 | 12/12 |
| Accepted source face on upright controls | 6/6 | 6/6 |
| Unknown-font rejection | 6/6 | 6/6 |

The [perspective benchmark](../../typography/evaluate_perspective.py) generates
24 covers from pinned OFL faces. It includes six indexed families and two
withheld families, using source-height ratios of 0.65, 1 and 1.48.
The raw retrieval top-five was 12/12 before and after correction. In the
local job smoke test, the projected Archivo title resolved to a visual match
with an estimated ratio of 1.4938 for the 1.48 source projection. All 13 bands
supported the fit, and the stored profile retained the geometry.

The original 39-cover evaluation and seven rotation and connected-lettering
checks kept their prior outcomes. These data exercise a restricted transform.
Nine of twelve projected faces were still withheld by the match gates. The
worker does not yet establish recovery for general camera perspective,
overlapping or curved lettering, complex backgrounds, or mixed scripts.

A separate generated validation crosses three different labels with all three
ratios. It uses four indexed families and two excluded families different
from those in the controlled projection study. The v5 and v6 workers process
the same generated images and catalog.

| Validation measure | V5 | V6 |
| --- | ---: | ---: |
| Projected indexed source in raw top five | 16/24 | 19/24 |
| Projected indexed source ranked first after reranking | 9/24 | 19/24 |
| Accepted projected indexed source | 0/24 | 7/24 |
| Accepted upright controls | 12/12 | 12/12 |
| Unknown faces withheld | 18/18 | 18/18 |

Both workers detected 23/24 projected indexed titles and ranked 19/24. The
V6 source face ranked first in all 19 ranked cases. All 18 unknown titles
were detected and 17 produced candidates. The fresh-label baseline checks
also held at 38/40 retrieved top five and 39/40 reranked top five. Run
`python typography/evaluate_perspective.py /path/to/catalog /path/to/review
--validation` to reproduce the validation. This adds evidence from new
fonts and titles within the same projection family. It leaves real-release
perspective and generalization open.


## Multilingual OCR and spacing

V7 installs and verifies [11 OCR language packs](../../typography/ocr-models.json)
from a pinned Tesseract Fast revision. The release grant selects the packs in
priority order. An unavailable or mismatched pack fails the configured worker
job. The renderer can recover the edition's spacing for Thai and CJK specimens
when the letters, marks, case and punctuation agree with OCR. Mixed-direction
specimen comparison ignores OCR direction marks. Published evidence preserves the
OCR transcription and its bounds.

The [multilingual benchmark](../../typography/evaluate_multilingual.py)
uses 26 generated covers with pinned OFL fonts and compares both versions with
Tesseract 5.5.5, the same catalog and byte-identical covers. V6 was provided the
same pinned models and its TSV preset manually. V7 used a clean installation from
the model lock file.

| Measure | V6 | V7 |
| --- | ---: | ---: |
| OCR associated with the supplied title | 22/26 | 22/26 |
| Literal OCR transcription of the supplied title | 12/26 | 12/26 |
| Source in retrieval top five | 20/26 | 20/26 |
| Source ranked first after visual comparison | 18/26 | 19/26 |
| Source accepted as an exact visual match | 5/26 | 5/26 |

The benchmark supplies the language packs and title text for each cover. Eight
ranked cases had one compatible family and could measure coverage without a
comparative identification. The two Thai titles improved from 0.40 and 0.46 similarity to 0.90 and
0.96. Both reached the ranking stage with one compatible family, so the worker
withheld exact identification. The four missed title readings were one Greek,
one Hebrew, one Simplified Chinese and one mixed Arabic–English cover.
One Japanese and one Simplified Chinese title were detected below the confidence
required for ranking. Coverage in a larger catalog and precision with unfamiliar
fonts still need independent evaluation.

A fresh local PGlite database published the 21-face catalog, imported the
generated Japanese–English edition, processed one V7 job, and returned its
album-title evidence through the YouTube alias. The four visually tied CJK
variants remained unconfirmed. A legacy grant with a duplicated language
processed under a separate key and returned identical recognition evidence. The Docker daemon was unavailable and the worker
image remains unverified.

With the [local runbook](runbook.md) dependencies and packs installed, run the
benchmark with:

```sh
TYPOGRAPHY_TESSDATA_DIR=/tmp/chromo-tessdata \
  python typography/evaluate_multilingual.py /tmp/chromo-catalog /tmp/chromo-multilingual-review
```

## Full browser regression

Playwright passed 600 tests across Chromium and WebKit on desktop, tablet,
mobile and compact viewports. Sixteen private mascot tests were skipped
because the private assets were unavailable. The catalog font and artwork
upgrade checks passed in both engines at all four sizes. The run used
`26dac273`. The subsequent artwork grant fixes affect server retention and
passed all 252 TypeScript tests, including the database regression for
withdrawn artwork.

An OCR-derived profile insert locks its edition row for the grant check.
If withdrawal wins the lock, the request cannot recreate a purged profile.
If the insert wins, withdrawal waits and then deletes the saved profile.
A database regression withdraws the grant after lookup reads the OCR result
and before it saves the profile.

The profile API sends `Cache-Control: no-store` for pending recognition
and for resolved profiles derived from OCR. This applies even when the
grant permits derived rendering but withholds the raw OCR evidence. Warm
lookups can still reuse the persisted profile while the grant remains valid.

The player also skips its cross-album memory cache for pending and
OCR-derived profiles. Returning to a cover requests a fresh profile, so a
withdrawn result does not reappear from the old entry. Chromium and WebKit
passed the album-return and next-cue upgrade regressions at all four viewport
sizes. Those playback tests use simulated profile responses.

The generated review report passed separately on Chromium and WebKit at
desktop and mobile sizes. Each run checked 48 cases, decoded 101 images, and
verified the filters, keyboard controls, and layout width.

## Attribution evidence in the review report

The generated `typography-knowledge-review.html` adds an attribution
filter and shows the edition, role decisions, claim status, source links, and
available substitute or lettering details. It can show a saved profile
without an artwork benchmark or player capture. The local BRAT profile
shows the documented Arial family attribution and the neutral rendering
decision for the exact reviewed edition.

The report contains 49 cases and 101 images. The browser check exercises
every displayed filter choice and keyboard disclosure on desktop and mobile.
A regression covers conflicting evidence and rejects non-HTTPS citation
links. Real conflicting typeface claims and independent human fidelity ratings
remain open.

Profiles now record original font delivery separately from attribution and
the chosen rendering. The report distinguishes a missing catalog entry,
unavailable delivery assets, invalid delivery metadata, and a glyph coverage
gap. BRAT shows a documented original family absent from the active 21-face
catalog. Older snapshots may lack delivery status. Catalog availability
describes Chromo's delivery decision and does not establish third-party
license terms.

## Real alternate-edition rehearsal

Apple Music gives the standard 15-track BRAT and the expanded 18-track
release separate listings and track IDs for 360. Both were imported into
the same isolated database in the integration test. The standard reference
returned the reviewed Arial family attribution. The expanded reference
returned its own neutral profile without that claim. A request containing
both references returned no profile. Neither manifest grants artwork
analysis, and the rehearsal used metadata only.

The report includes both edition profiles and the evidence behind their
references. With the expanded edition, it contains 50 cases. Chromium and WebKit passed
on desktop and mobile. Hosted edition resolution remains unverified.

The report now includes rejected edition lookups. The Edition lookup filter
separates a conflict between known editions from a lookup containing an
unmapped reference. Local inspections exercised both outcomes using BRAT
track references. The combined lookups returned no profile, and the report
lists what each reference resolved to on its own. The report now has 52
cases, including the two rejected lookups.

## Native PostgreSQL withdrawal rehearsal

An isolated PostgreSQL 17.12 instance applied the checked-in migrations.
Two independent connections exercised the current repository and edition
import against a synthetic granted cover. A third connection verified the
blocked statements with `pg_blocking_pids`.

When withdrawal locked the edition first, the profile save waited and then
rejected its stale OCR result. When the profile save locked it first, the
edition import waited and then deleted the derived snapshot and cleared the
OCR job result. Both sequences ended with zero derived snapshots. This
rehearsal used a local Unix socket. Managed Neon and edge behavior still
need hosted verification.

Publication and private retention can be withdrawn separately. The profile
lookup rechecks both permissions before returning a saved OCR snapshot or
creating one with raw evidence. If publication changes during lookup, that
response omits the stale evidence. A fresh lookup returns derived rendering
with the OCR evidence redacted while private retention is still permitted.
The database regression covers both an existing snapshot and a new save.
The native PostgreSQL withdrawal rehearsal also passed again with the
updated query.

## Paired human fidelity scoring

`typography/evaluate_fidelity.py` compares the existing rubric across two
builds. Ratings pair by edition, reviewer, browser, and viewport. Complete
rubric scores and compatibility judgments have separate denominators, so
a static comparison can contribute a compatibility judgment when motion
cannot be scored. Each edition contributes equally to the mean. Compatibility
requires a majority of paired observations for that edition, and the report
counts ties and incomplete pairs. Use a separate input for held-out editions
when evaluating the held-out target.

The scorer passed synthetic arithmetic and validation checks. The real
ratings file is empty, so mean score, compatibility, and improvement are
unmeasured. Independent reviewers must supply those observations.

The CSV uses one row per build and observation. Use pseudonymous reviewer
IDs and record a reason for each rating. Leave unscored values blank.

```text
edition,reviewer,browser,viewport,build,compatible,reason,letterform,aesthetic,readability,material,composition,motion,technical
```

```sh
python typography/evaluate_fidelity.py ratings.csv BASELINE_BUILD CANDIDATE_BUILD
```

## Gazzetta attribution rehearsal

The reviewed metadata for Taylor Swift's *The Life of a Showgirl* applies
to the album-title role on US Apple Music release 1833328839. Fast Company
reports designer Edwin Moreira's confirmation of Gazzetta, and Wallpaper
identifies the family in the title on the pictured cover. The claim
identifies the family. It leaves the variant unspecified.

The local CLI resolved the standard track reference to the documented
Gazzetta family, recorded that the original is absent from the active
catalog, and returned neutral rendering. The separate Track by Track
reference returned no profile. No artwork or font binary was imported.
The report now includes this 53rd case. This is a source-backed curation
case for the resolver. An independent precision benchmark still requires
separately labeled editions.

- [Designer interview](https://www.fastcompany.com/91392024/taylor-swifts-life-of-a-showgirl-album-typeface)
- [Cover typography coverage](https://www.wallpaper.com/art/music/taylor-swift-life-of-a-showgirl-font-gazzetta)
- [Edition and track reference](https://music.apple.com/us/album/the-fate-of-ophelia/1833328839?i=1833328840)

Reviewed profiles and previously unresolved results now follow the same
fresh-lookup policy as OCR-derived profiles. This lets a returning listener
pick up a withdrawal or correction as soon as the API observes it. The
player requests the profile without reusing an older HTTP response or
keeping a separate cross-album profile cache. It keeps the active profile
during a failed background refresh and still applies a successful playback
upgrade at a lyric cue. A return to a cover can briefly show the local
fallback while the server responds.

The Chromium and WebKit run passed 24 checks across desktop, tablet,
mobile, and compact viewports. It exercised fresh lookups for reviewed and
OCR-derived profiles and a delayed upgrade during playback. The browser
checks use simulated API responses. The route integration separately
verifies the cache policy for a reviewed attribution.

The recognition worker checks the current job identity before reading the
artwork file and again before saving. Changes to the queued title, artist,
or OCR language settings invalidate the old identity. A regression changes
the artist before OCR and again during OCR. Both runs leave the old job
stale with no saved result. The same test verifies that withdrawal during
OCR still leaves the job restricted and empty.

The updated worker reprocessed Ben Wendel's licensed *Frame* cover in an
isolated database. The lookup first showed pending recognition. Pinned V13
OCR then recovered album-title and artist-name regions. Neither region met
the match threshold.

The full browser run on `0b1d73d1` found one WebKit mobile test failure.
The trace captured an HTTP 200 response containing a 1 × 1 PNG from the
test's canvas generator. The test now serves a fixed 128 × 32 fixture and
still verifies that the wordmark renders at its intrinsic width.

With the fixed fixture, the full browser suite passed 616 tests across
Chromium and WebKit at all four viewport sizes. The 16 private mascot
checks were skipped because the assets were unavailable. This was a local
browser run.

## Merge and hosted verification status

The local CHROMO-03 branch at `f151871c` includes the current CHROMO-02
head `0165812f`. Git computed a clean merge tree against remote main
`29196520`. GitHub still reports CHROMO-02 PR #10 as a blocked draft.
The CHROMO-03 branch has no remote head or open PR, so local results do
not establish hosted checks for CHROMO-03.

The hosted acceptance run needs an isolated preview with a managed Neon
target. Independent labels and human ratings are still needed for the
attribution precision and fidelity gates. The 45-cover recognition run
also fell short of the original 500-cover target.

The OCR benchmark now reports independent typeface label coverage and
the number of accepted title matches alongside precision. Recomputing the
recorded V13 results found zero independent labels among 43 printed titles
and zero accepted title matches. The held-out split had zero labels among
16 printed titles. Precision is undefined for these results.

The connected Cloudflare account returned no matching Chromo Pages project.
Hosted verification still needs the correct account or a preview URL and
an isolated managed Neon target.

Rejected edition inspections now read active reference mappings directly
when explaining the outcome. That diagnostic read does not resolve
individual profiles or enqueue recognition. The local BRAT conflict and
unmapped-reference inspections still returned their expected results.

A fresh isolated edition-inspection rehearsal combined the OCR-eligible
*Frame* cover with the BRAT track reference. The CLI reported both mapped
editions and returned no combined profile. Direct database counts showed
zero jobs and zero snapshots. The single-reference *Frame* control then
returned pending recognition and created one job and one snapshot.

The report now marks human review independently of automated findings.
Pass `--fidelity-summary` with the scorer's JSON output to display paired
review counts by edition. Use the saved profile's edition key when
available or the corpus case ID for an unprofiled cover. The current report
shows 51 pending cases and two edition-lookup diagnostics. Chromium and
WebKit passed desktop and mobile checks for all 53 cases.

Human review counts attach to a player comparison only when the baseline
and candidate build IDs match all displayed captures for that edition.
Older captures without build IDs stay pending. A regression covers matching
and stale ratings, and the regenerated 53-case report passed Chromium and
WebKit on desktop and mobile.

The fidelity handoff includes prefilled development and held-out worksheets.
They cover one development edition and two held-out editions, with four
rows per edition for desktop and mobile across both captured Chromium
builds. Screenshot hashes were checked against the capture manifests.
The worksheets leave reviewer IDs, scores, compatibility and reasons blank.
They cover static captures. Complete rubric scores still require live
playback observations for motion.

The release check at `92e80f34` passed migration consistency, local Pages
smoke and Git's merge simulation against remote main. The upstream
CHROMO-02 pull request was still a blocked draft at the time of the check.

A database-backed MusicBrainz regression simulates a 503, a successful
empty retry, and a repeated lookup. The first response produces no cached
miss. The successful retry stores the miss and the third lookup reuses it.
The test uses a simulated provider response and the real miss store.

MusicBrainz lookup now rejects responses explicitly marked as a later page.
The operator requests the first page, so a later page cannot establish a
miss or a unique candidate. The lookup cache version was bumped to exclude
observations from the older validation rules. The integration test checks
that a simulated later-page response does not cache a miss.

The [held-out source audit](knowledge-engine.md#held-out-typeface-source-audit)
records why three cases still lack a typeface label. Album identity and
later label branding cannot establish the evaluated cover title's typeface.

The [open font delivery audit](knowledge-engine.md#open-font-delivery-candidate)
records why the album campaign's Solide Mirage typeface does not yet
qualify for the exact front-cover rendering rehearsal.

The resolver now tests an inferred font and its alternatives against the
normalized album or artist text before offering them for rendering. The
integration regression verifies that a match whose available face lacks
required glyphs falls back while the saved OCR result remains available.

Variable settings for an inferred font now come from the OCR region that
accepted the match. A rejected region can list the same font with different
axis values. The regression verifies that those values cannot override the
accepted region's settings for either album title or artist name.

The playback upgrade regression now loads a real variable font and verifies
the album heading's computed weight-axis setting after the lyric cue.
Chromium and WebKit passed at all four viewport sizes. The profile response
is simulated in the browser test. Database integration separately verifies
that an accepted OCR region supplies the axes.

The review report's Resolution filter includes every stored rendering role.
A verified artist-name font can match the filter even when the title uses
a fallback. The regenerated 53-case report passed Chromium and WebKit
checks at desktop and mobile sizes.

`typography/evaluate_knowledge.py` scores saved resolver profiles against
separately sourced edition and role labels. It reports attribution
precision, edition accuracy, rendering methods, missing observations and
unlabeled accepted roles by development and held-out split. The precision gate uses
one outcome per edition. All accepted roles must be correct for the edition
to succeed. The scorer rejects editions shared across development and held-out
splits. The interval still assumes the distinct editions are independent. An empty-input run
correctly reports the 98% gate as inconclusive. Automated scoring does not
establish perceptual fidelity on its own.

The scheduler, profile lookup and worker now skip OCR for roles already
resolved by reviewed typeface evidence or exact, deliverable lettering.
The worker checks before reading artwork and again before saving the
result. A changed role invalidates the old scope, while unresolved roles
remain eligible for the next queue pass. Previously completed evidence
remains available. A fresh run on the licensed Frame cover confirmed that
unresolved title and artist regions still reach the real OCR engine.

Local verification passed 254 TypeScript tests, 62 Python tests and
35 subtests, typecheck, lint, migration consistency and Pages smoke.
Hosted checks and the independent precision and fidelity targets remain
unverified.

The post-review full browser run passed 616 tests across Chromium and
WebKit, including variable-font playback upgrades. Sixteen private mascot
checks were skipped because their assets were unavailable. The knowledge
benchmark regression verifies that 250 repeated observations of one edition
provide only one edition outcome for the precision gate.

## Hosted CHROMO-03 preview

[Draft PR #11](https://github.com/myntchoc/chromo/pull/11) targets
`album-presentations`. Its CI now runs for that stacked base. A protected
[Pages preview](https://feat-album-typography.chromo03-preview.pages.dev)
first served guest-only application commit `9b8edf64`. The dedicated Pages
project has only preview deployments. The isolated Neon branch `chromo-03-preview` was
created from schema only and uses a fresh `chromo03` database with 11
migrations at initial setup and a restricted runtime role.

The guest-only build uses `CF_PAGES=1`, `CHROMO_BUILD_ENV=preview` and
`CHROMO_PREVIEW_GUEST_ONLY=1` with no Clerk publishable key. The build
rejects this mode for production. Preview middleware still gates every
route. Automated checks verified an anonymous denial, a secure session
cookie and denial on the immutable deployment hostname. Clerk account
flows are outside this guest-only preview.

The live API resolved the seeded BRAT claim and reused its profile ID.
Pinned V13 OCR on the licensed Frame cover returned title and artist
regions through the hosted API. Archivo's downloaded WOFF2 matched its
advertised hash and its conditional request returned 304. The restricted
preview role needed column-level UPDATE on `typography_editions.key` for
the guarded snapshot's PostgreSQL row lock. Its grants exclude UPDATE on
release, artwork grant and active state, and exclude INSERT and DELETE on
the edition table. This grant was applied only to the isolated branch.
No production deployment or database changes were made.

The hosted browser matrix passed 24 checks in Chromium and WebKit across
desktop, tablet, mobile and compact viewports. The cue-boundary,
variable-font, wordmark and profile-refresh checks use intercepted
typography fixtures against the deployed frontend. Separate unmocked
checks in both engines verified that guest audio controls load and the
live BRAT and Frame profiles are reachable. Independent attribution
precision and fidelity remain inconclusive.

## Automated draft review

The protected preview returned the same saved BRAT profile ID on every
request. The unknown reference returned a null profile each time. Five
alternating warm requests per path produced the following client-observed
latencies, including the network and JSON parsing.

| Preview path | Median | Observed range |
| --- | ---: | ---: |
| Reviewed profile | 297 ms | 251 to 371 ms |
| Unknown reference | 92 ms | 87 to 315 ms |

The sample establishes a warm preview observation. A controlled cold
run, a comparable baseline, and a performance budget verdict are still
open. The independent knowledge scorer returned inconclusive for both
splits with zero labeled cases.

Chromium and WebKit passed 32 targeted playback checks across desktop,
tablet, mobile, and compact viewports. The build used profile fixtures.
Both engines also opened the current review report on desktop and mobile.
Each run checked 53 cases and decoded all 101 images. The licensed
screenshots matched all 24 recorded hashes. The held-out fidelity
worksheets contain eight cases and zero completed ratings, so perceptual
improvement remains unmeasured.

The pinned V13 run processed all 45 staged covers. It associated 10 of 43
printed titles and two of 16 held-out printed titles. Neither of the two
covers without printed title text produced a false title association.
The corpus supplied zero independent typeface labels and yielded zero
accepted title-face identifications. That run fell short of the original
500-cover target.
The generated benchmark included the correct face in its reranked top
five for all 40 indexed examples and rejected all 16 unknown and eight
blank examples. All seven transform
cases passed after the artist fixture began checking its expected
Orbitron match and the absence of an album-title region. The multilingual
runner now stops before scoring when Pillow lacks RAQM text shaping.

Review reproduced two persistence bugs. Repeating a multi-field override
created a duplicate revision because PostgreSQL JSONB reordered its keys.
The repository now compares both values in schema order. Two concurrent
feedback requests also exceeded the rolling hourly cap. Migration 0011
serializes submissions per account before it checks the quota. The
two-session PostgreSQL regression ended at 10 reports after the fix.
The isolated preview branch applied migration 0011 and retained 12
journal entries on reapply.

With RAQM enabled, V12 and V13 produced identical result counts on
the same 26 multilingual covers and 54 perspective fixtures. V13
associated 22 multilingual titles and found the correct font in the
retrieval top five for 20 cases. For the perspective benchmark, V13
retrieved the source in the top five for 21 of 24 projected indexed
cases and accepted the correct result for eight. All 18 unknown
perspective fixtures withheld an exact match.

The 98% verified-attribution gate compares the unrounded lower Wilson
bound. A synthetic regression confirms that 188 perfect edition outcomes
remain inconclusive and 189 reach the threshold. Those fixtures test
the gate calculation. The independent knowledge label set is still empty.

## Expanded real-cover evaluation

The real-cover target changed from 500 to 100 distinct rights-qualified
covers. The change applies to corpus size. The existing 98% edition-level
verified-attribution gate retains its original sample and confidence rules.

The [recognition benchmark](recognition-benchmark.md) records the pinned
full-cover run, case-level predictions, and stage failures. The
[source qualification audit](source-qualification.md) records rights,
edition binding, artwork grouping, and exclusions. The
[scoring contract](scoring-contract.md) defines which observations count
in each metric and shows the independent check of the Wilson calculation.

The full-cover runner receives title, artist, and language metadata.
It uses the pinned font catalog to rank OCR regions. Its results describe
that metadata-assisted pipeline. They do not measure lookup of a known
edition or font delivery. Historical held-out cases remain in their
original split and serve as regression evidence after prior exposure.

The previous frozen V13 run processed 63 distinct real covers
across 47 artwork or artist groups. It associated 11 of 45 known printed
titles and two of 16 in the historical held-out split. Neither documented
title-absent cover produced a title association. Sixteen new covers have
no title annotation and stay outside those denominators.

The only independently documented visual typeface label is the
out-of-catalog Ginga title on *Spiral*. V13 withheld a face because it
returned no title region. The ranker had zero eligible cases of this
kind. No case produced an accepted title face, so real-cover exact-face
precision remains undefined.

The rerun reached the revised target with 100 locked covers. The 37
additions use existing Sain permissions and enter the development split
with unreviewed title status. The printed-title denominator stays at 45.
V13 associated 11 of those titles and accepted zero exact title faces
across all 100 covers. The historical held-out result stayed at two title
associations among 16 printed titles. The pinned inputs and predictions
are linked from the recognition benchmark.

## Resolver replay isolation

The metadata-only replay returned three exact edition profiles with
neutral rendering and no verified attributions. A fixture that reused
the existing BRAT edition key originally retired its control claim.
The benchmark now rejects duplicate edition keys and passes only
validated metadata to the release importer. After this change, the
held-out API responses and combined scorer output reproduce the saved
results. The 98% gate remains inconclusive.

A fresh local production-mode build passed 32 targeted playback checks
in Chromium and WebKit across desktop, tablet, mobile, and compact
viewports. The checks cover unavailable fonts, a catalog font upgrade
at the next lyric cue, and revalidation when revisiting albums with
OCR-derived or reviewed profiles. The browser checks use profile
fixtures. The live protected preview also passed the separate health,
access, reviewed-profile, and unknown-reference probes.

## Stacked squash rehearsal

PR #10 targets main and PR #11 targets the PR #10 branch. Main requires
squash commits and restricts branch updates to the configured
pull-request maintainer. Both PRs remain drafts.

A local rehearsal against main `29196520`, PR #10 `5ad37532`, and
PR #11 `5a7ebf0e` found ten conflicts when retargeting PR #11 directly
after the base squash. The base squash has the same tree as PR #10,
but it has a different commit history. The direct retarget compares
overlapping edits against an older shared ancestor.

The successful rehearsal first synced the PR #10 branch into the PR #11
branch. It then resolved the reconciliation merge with the original PR
#10 head as the three-way base. The final local squash produced the exact
PR #11 tree with two commits above main. This preserved the intended
application content and retained both PRs as separate squash commits.

Re-run the tree check at landing time with the exact merged PR #10 head
and its squash commit on main. Include any intervening main changes in
the three-way merge and verify the reconciled tree before retargeting
PR #11. Run the required checks on the resulting head.
