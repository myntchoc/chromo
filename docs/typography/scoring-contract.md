# Typography scoring contract

The benchmark tests two separate claims. The knowledge scorer evaluates
edition resolution and documentary attribution by text role. The corpus
scorer evaluates how real cover images move through the recognition
pipeline. Neither scorer rates perceptual fidelity.

## Verified attribution

`evaluate_knowledge.py` compares saved profiles with a separate file of
expected editions and role labels. It counts only
`roles[role].identification.status == "verified"` as an accepted
attribution. A correct acceptance must have the expected edition key
and exactly the expected font identifier for that role. The identifier
can encode a documented family or documented face. The scorer gives no
partial credit across different identifiers or specificity levels.
`arial.family`, for example, says nothing about the digitized variant
or weight.

An omitted role label is unknown. A verified output for that role on a
correct edition is unassessed and makes the gate inconclusive. An explicit
`null` role label indicates a documented negative. A verified answer on a
wrong edition, a negative role, or without a font identifier is incorrect.
A missing response is distinct from an observed `profile: null`. A null
profile resolves an expected reject correctly and contributes no accepted
roles. Proposed, probable, conflicting, and absent identifications
contribute no accepted roles. The coverage denominator counts observed
cases with at least one positive label, and its numerator counts cases
with at least one correct verified role.

The raw role precision is correct assessed accepted roles divided by
all assessed accepted roles. The interval gate uses one outcome per
expected edition with any verified role and requires every accepted role
across its observed responses to be correct. Repeated observations add
role counts but can contribute at most one edition outcome. An edition
cannot cross splits. An erroneous attribution for a case with no expected
edition counts in role precision without introducing an edition outcome.
The input format does not enforce artwork-family group boundaries. Build
a held-out roster with related artwork grouped before it reaches the
scorer. The Wilson interval assumes the scored editions are independent.

The gate is inconclusive with missing observations, any unassessed
accepted role, or no assessed accepted roles. With complete assessment it
fails when observed role precision is below 98%. Otherwise the gate passes
only if the unrounded lower endpoint of the two-sided 95% Wilson interval
on edition outcomes reaches 0.98 using fixed `z = 1.96`. The reported
`byEdition.wilson95` endpoints are rounded for display.
`verifiedAttributionGate.wilson95Lower` exposes the unrounded lower
endpoint used by the check. A zero denominator yields null. The pooled
summary is descriptive and cannot substitute for held-out results.

Runtime `verified` requires an active, reviewed, official or documented
typeface claim for the exact edition and role without a conflicting
reviewed face or variant. A reviewed import must carry a pre-existing
review date and reviewer or review mechanism. Corroborated evidence from
independent original publications can support `probable`. Proposed,
withdrawn, custom-lettering, and visual-inference records do not establish
a verified typeface. Modified-typeface documentary claims can identify the
source family without proving the exact final artwork or permitting font
delivery. Same-family variants, substitutes, authorized lettering, and
neutral rendering are separate decisions. A verified family can render
with neutral typography when no suitable authorized face is available.

## Full-cover visual recognition

`evaluate_corpus.py` checks original and prepared artwork locks and rejects
duplicate SHA-256 hashes and groups split across partitions. Grouping also
requires manual source evidence for crops, alternate encodings, shared art,
or closely related artwork. Hashes alone do not detect visual duplicates.
Each reported partition uses the same metadata-assisted recognition call
with edition title, artist and language hints. It attributes regions and
ranks indexed faces without consulting stored edition-specific answers.

- Printed-title association is any album-title region divided by printed
  title cases. The confident subset requires region OCR confidence of at
  least 0.80. Literal transcription uses exact text equality anywhere in
  the reported regions. Annotated overlap uses intersection over union of
  at least 0.50 and a denominator of labeled boxes.
- Retrieval top five uses the pinned indexed face or variant identifier.
  The denominator includes every printed case with an independently
  identified indexed variant, including cases with no associated region.
  Family-only evidence does not establish a visual variant.
- A case is accepted when any album-title region reports a non-null
  match. One distinct matching face is a correct outcome for an indexed
  labeled case. Multiple distinct accepted faces count as a conflict and
  cannot be correct. Repeated regions with the same ID do not create
  extra accepted outcomes.
- Visual precision uses accepted cases with independent typeface labels
  or a documented absent title. Accepted unknowns are reported as
  unverified and stay outside that denominator. A documented no-title
  cover supports a separate false-association measure. A case with no
  accepted face is an abstention.
- An outside-catalog negative requires documented lettering evidence and
  an index check. The scorer reports complete rejection for the subset
  with ranked title candidates. It separately reports withheld unique
  matches across all outside cases. That broader measure can include
  conflicting predictions. Custom lettering or a missing label does not
  silently become an outside-catalog case. An explicit treatment and
  evidence are required before interpreting any such result.
- Artist metrics count covers with a region, candidate, or accepted match.
  They do not establish artist typeface precision. This scorer does not
  evaluate actual font delivery or title readability.

Synthetic transformations and repeated historical held-out runs are
diagnostics. They do not make the real-cover cohort independent or
increase its distinct cover count.

## Known-record evaluation

The development fixture replays three edition lookups through the API on
a fresh in-memory PostgreSQL database using the existing reviewed imports.
The labels retain independently published source statements and exact
provider references. Prediction capture reads only case identifiers and
query references. It imports existing product knowledge from the three
pinned release files, so successful results demonstrate lookup behavior
for seeded records. They do not provide independent held-out accuracy,
cover-image rights, or an OCR benchmark.

| Development measure | Result |
| --- | --- |
| Correct edition outcomes | 3/3, including one rejection of conflicting references |
| Verified family-level roles | 2 correct, 0 incorrect, 0 unassessed |
| Positive label coverage | 2/2 observed cases |
| Distinct editions with accepted roles | 2/2 correct |
| Missing observations | 0/3 |
| No accepted attribution | 1/3 lookup cases |
| Neutral title rendering | 2/3 lookup cases |
| Authorized originals and substitutes | 0/3 each |
| Observed role precision | 2/2, with an edition lower bound of 0.34237195288961925 |
| Development precision gate | Inconclusive |
| Held-out precision gate | Inconclusive, zero eligible editions and no interval |

BRAT and The Life of a Showgirl contribute family-level metadata only.
The expanded BRAT edition lacks an independent front-cover font label.
The two edition-specific 360 references are an explicit resolver negative.
No artwork was fetched or processed for these lookups. No new claim was
reviewed or promoted. See the [source statements and release references](benchmark/known-record-labels.json).

The source baseline is `84d4d814fed3a12cfcfc40074dba665d1f7b4d5f`.
Use the committed scorer and capture script with the checked-in Node
version, locked npm dependencies and Python typography dependencies.
Run from the repository root. Capture uses no catalog assets or OCR
because the fixture exercises documentary attribution with no artwork
hash or grant. Only the response’s `resolvedAt` time varies by run.

```sh
work=$(mktemp -d)
./node_modules/.bin/tsx scripts/typography-known-record-check.ts \
  docs/typography/benchmark/known-record-labels.json "$work/predictions.json"
python typography/evaluate_knowledge.py \
  docs/typography/benchmark/known-record-labels.json "$work/predictions.json"
```

The [captured profiles](benchmark/known-record-predictions.json) and
[scored results](benchmark/known-record-results.json) preserve the inputs
and measured denominators. With independent high-precision Decimal
arithmetic, the algebraically rearranged lower bound
`(2k + z² − z√(z² + 4k(n − k)/n)) / (2(n + z²))` gives the following
values before display rounding. The existing regression exercises the two
decision rows directly.

| Correct / distinct editions | Independent lower bound |
| --- | --- |
| 2 / 2 | 0.3423719528896192823883867433579841 |
| 188 / 188 | 0.9799751461622505233484291206912369 |
| 189 / 189 | 0.9800789871065164362876059937274945 |
| 197 / 200 | 0.9568335194437211193072830749007710 |

## Unseeded documentary coverage

Three exact releases with independent edition and text-role documentation
form a separate held-out coverage cohort. The labels record the original
typographic evidence, release identifier, artwork variant, and source
lineage. They are external documentary identities. The unchanged precision
scorer needs an expected product edition key and font identifier. The
existing catalog and knowledge records provide no such identity mapping
for these cases.

| Exact release | Documentary role and label | Specificity |
| --- | --- | --- |
| Joy Division, *Substance*, original 1988 Factory CD | Album title, New Alphabet | Historic design in a stylized treatment that predates digitization |
| Alex Van Pelt, *Cabin Fever*, 2025 US Apple Music release | Album title, Solæ | Source typeface for the hand-drawn title logotype |
| Aloïse Sauvage, *Dévorantes*, 2020 LP | Artist name, Surt Extended | Documented width and family. The weight is unspecified. |

The assessment uses the exact lookup references from
[the documentary labels](benchmark/held-out-documentary-labels.json)
with a fresh in-memory database at baseline `e8ea00f3`. It imports only the
three existing fixtures used in the known-record replay. The local API
returned HTTP 200 for all three queries. All three returned
`profile: null`, so edition resolution and verified attribution coverage
were both 0/3. There were three abstentions, zero missing observations, and
zero accepted roles. A documented real edition without a profile contributes one coverage
miss and zero accepted roles. Since none
returned a profile, neutral rendering was unobserved for this cohort.
See the [actual observations](benchmark/held-out-documentary-observations.json).

```sh
work=$(mktemp -d)
./node_modules/.bin/tsx scripts/typography-known-record-check.ts \
  docs/typography/benchmark/held-out-documentary-labels.json \
  "$work/documentary-observations.json"
diff -u docs/typography/benchmark/held-out-documentary-observations.json \
  "$work/documentary-observations.json"
```

A new independent precision sample still has zero comparable accepted
editions and no measurable interval. The unchanged gate therefore remains
inconclusive. The formal scorer was also rerun on freshly captured
known-record profiles. It reproduced the development lower bound
0.34237195288961925 and the empty held-out interval. The coverage cohort
added no product claims, mappings, artwork bytes, or tuning rows.

The K-Type documentation for *A Moon Shaped Pool* describes Deansgate on
physical packaging and a commissioned Light weight. It does not specify
the exact text role and width on the release considered here. The Shawn
Mendes project describes a custom typeface for the *Shawn* campaign.
R.E.M. describes fonts created for albums and used across campaigns.
Those broader credits remain candidates because they do not identify a
comparable cover-role production identity for an exact edition.
[K-Type](https://www.k-type.com/a-moon-shaped-font/) ·
[Simon Abranowicz](https://simon.abranowicz.com/shawn-mendes/) ·
[R.E.M.](https://remhq.com/news/r-e-m-releases-font-collection-3/)

## Metadata-only resolver replay

The three original probes returned HTTP 200 with `profile: null` because
the replay database had no active edition aliases for their exact
MusicBrainz, Apple Music, and barcode references. The profile API reads
stored aliases. It resolves an edition only when all supplied references
match the same active edition. External provider discovery stays in the
separate operator workflow.

The second replay imports only release identity and exact provider aliases
through the existing release importer. The benchmark command validates
those optional inputs against a strict metadata-only shape. It accepts
a null artwork hash and rejects claim, lettering, or artwork grant fields.
It rejects duplicate edition keys before importing them, so replay fixtures
cannot replace the existing reviewed control records. The importer reads
the validated metadata from a private temporary file.
The three fixture manifests live under the benchmark directory. The
documentary font labels are separate from the imported release metadata.

| Measure | Existing imports | With metadata-only fixtures |
| --- | ---: | ---: |
| Exact edition coverage | 0/3 | 3/3 |
| Provisional neutral title profiles | 0/3 | 3/3 |
| Verified accepted roles | 0 | 0 |
| Missing observations | 0 | 0 |
| Held-out Wilson lower bound | No interval | No interval |
| 98% attribution gate | Inconclusive | Inconclusive |

*Substance*, *Cabin Fever*, and *Dévorantes* each returned the independently
identified edition with neutral rendering. All three abstained from a
verified typeface. The scoring inputs declare the expected edition keys
and leave product font identifiers unassessed. The development replay resolved four of four expected editions, including
the added expanded BRAT coverage case. It still returned two accepted
family matches with a lower bound of 0.34237195288961925.

Run from the repository root with the pinned Node and Python dependencies.

```sh
bench=docs/typography/benchmark
work=$(mktemp -d)
./node_modules/.bin/tsx scripts/typography-known-record-check.ts \
  "$bench/held-out-documentary-labels.json" "$work/held-out.json" \
  "$bench"/held-out-editions/*.json
./node_modules/.bin/tsx scripts/typography-known-record-check.ts \
  "$bench/known-record-labels.json" "$work/development.json"
jq -s add "$bench/known-record-labels.json" \
  "$bench/held-out-metadata-expected.json" > "$work/expected.json"
jq -s add "$work/development.json" "$work/held-out.json" > "$work/observed.json"
python typography/evaluate_knowledge.py "$work/expected.json" "$work/observed.json"
```

The [API capture](benchmark/held-out-metadata-observations.json) and
[combined scorer output](benchmark/held-out-metadata-results.json)
record this controlled replay. The original unseeded capture still
records the missing-alias case.
