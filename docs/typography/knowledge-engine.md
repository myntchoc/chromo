# Album typography knowledge engine

## Reconnaissance

This assessment was made against `feat/album-typography` at
`abfd0e93`. The [Phase 1–9 implementation checklist](implementation.md)
and [operational runbook](runbook.md) are the current implementation records.
The branch already contains the typography catalog, artwork permissions,
reviewed claim imports, exact and inferred profile resolution, edition aliases,
background OCR jobs, user font preferences, custom lettering, and the visual
review report.

The new CHROMO-03 scope extends those features. It does not replace their data
model or add another database or job queue.

## Gap analysis

| Phase | Existing behavior | Remaining work |
| --- | --- | --- |
| 7A Providers | Code-defined source registry, reviewed access policies, typed discovery outcomes, bounded calls, retry backoff and an injected rate-limit gate. Mock tests cover success, failures, timeout, review bypass, conflict and disabled access. | Deployment configuration and live verification. The operator MusicBrainz adapter is opt-in. Automated adapters remain disabled. |
| 7B Identity | Operator imports link Spotify, Apple, YouTube, artwork hashes, and canonical MusicBrainz/Discogs release identifiers, validated UPC/EANs and local-audio hashes to a distinct edition key. Hash-bound local metadata accepts track title, ISRC, disc/track numbers and duration. The profile API can require several references to agree on the active edition. | Extend automated matching beyond the operator barcode lookup. Verify stored candidates against live provider responses and independent edition evidence. MusicBrainz release-group IDs are metadata only and cannot resolve an edition by themselves. |
| 7C Acquisition | Reviewed imports require source type, retrieval date, evidence summary, lettering treatment, access and retention status, and a review mechanism/date. Provider results require equivalent provenance and stay proposed. | A legitimately sourced evaluation cohort. Community evidence uses the factual correction queue and operator acceptance. |
| 7D Evidence | Imports preserve immutable claim rows, increment revisions and link superseded claims. Official or documented identity stays verified even when the cover treatment is modified; rendering authorization remains separate. | Normalize family aliases further and evaluate complex conflicting sources on independently reviewed releases. |
| 7E Substitutes | Edition manifests can record a reviewed substitute for the album title or artist name. The resolver requires a matching verified attribution, licensed catalog delivery, and glyph coverage. The inspector shows the original family and stored reason. Licensed variants of the same catalog family take precedence over reviewed cross-family substitutes. | Measure human fidelity on independent covers. |
| 7F Resolution | Profile reads reuse completed recognition per role. A reviewed album-title attribution skips new title work without blocking an unresolved artist-name role. New jobs cover the exact set of missing roles; legacy jobs cover both. Personal overrides stay separate. Chromium and WebKit verify a late catalog lyric font applies on the next cue without interrupting local audio. | Chromium and WebKit also cover an artwork upgrade and return to a previously reviewed album. Verify hosted upgrades and warm-cache provider calls. |
| 7G Persistence | Editions, references, versioned knowledge, profiles and deduplicated recognition jobs persist. Catalog and model changes affect profile identity. Withdrawing an artwork analysis grant restricts queued and completed jobs and purges derived OCR results and profile snapshots. Import, scheduler, and profile tests cover the cleanup. Profile reads requeue a stale role scope when a reviewed claim is withdrawn. | Verify deployed provider limits and profile invalidation. Local album revisits request a fresh profile for reviewed and OCR-derived results. |
| 7H Corrections | The inspector accepts factual corrections with HTTPS evidence links and visual feedback. Operators can list pending or decided corrections, accept or reject reports, withdraw a reviewed claim, or restore a historical review as a new revision. Decisions can reference a matching correction. | Expand the original-versus-rendered explanation to other roles and verify the moderation workflow on the hosted database. |
| 7I Evaluation | A 45-cover, five-manifest licensed OCR set and masked player comparisons are available. | Independent typeface labels and held-out knowledge cases, cohort metrics and the outstanding real-world and hosted checks in the end-to-end acceptance table. |

## Reproduced branch baseline

At `abfd0e93`, type checking passed, all 212 TypeScript tests passed, all
49 Python tests passed, Biome lint passed, and `drizzle-kit check` passed.
These checks establish a starting point. They do not exercise the new identity
references or verify an external provider.

The 16.8 ms playback figure in the preceding implementation report is
historical. This reconnaissance has not repeated the performance benchmark, so
the current performance baseline remains unverified.

The existing recognition cohort has 45 licensed covers, of which 43 show
printed titles. V12 associated 10/43 printed titles and 2/16 held-out titles.
Its typeface accuracy cannot be measured because those covers lack independent
typeface labels. Do not count these figures as knowledge-engine coverage.

## Provider access boundary

MusicBrainz's API documentation requires a meaningful User-Agent and limits
clients to at most one request per second. Its public web service is described
as free for non-commercial use. Production eligibility, a shared rate limit,
request caching, and retention must be resolved before automatically enabling
the adapter. Unreviewed providers stay disabled for automated discovery.

The first live BRAT lookup returned HTTP 503. The API was not retried. This
does not establish whether the cause was this request, the shared host rate
limit, or service load. The provider is not verified against a live response.

The new [provider registry record](knowledge-provider-registry.md) keeps all
external metadata adapters disabled until their access policy and runtime
controls are complete. The existing reviewed local manifest path remains
usable. A fresh local PGlite import and profile read verified the BRAT record;
that verifies curated ingestion only, not a provider API.

Sources: [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API),
[MusicBrainz rate limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting),
[MusicBrainz database license](https://musicbrainz.org/doc/MusicBrainz_Database/License).

## First implementation slice

Canonical MusicBrainz release IDs, Discogs release IDs, checksum-validated
UPC/EAN values, and local audio SHA-256 identifiers can be represented as
distinct exact aliases. Local track metadata must carry the same audio hash as
the alias. A release-group ID belongs to edition metadata and cannot
independently resolve a profile. Operator-reviewed aliases link exact-release
references to their edition.

## Provider architecture slice

The shared registry records each source's capabilities, access mode, policy
review, enablement, retention, timeout, retry count, and minimum request
interval. Runtime adapters implement health and optional discovery methods.
The runner blocks unreviewed or disabled providers, returns only proposed
claims, preserves conflicting claims, and bounds provider work. A provider
with a request interval must be given a rate-limit gate before it can run.
The database now has a shared gate. External adapters remain disabled pending
configuration and live verification.

## Claim provenance and revision slice

New reviewed manifests require source type, exact source URL, retrieval and
review dates, evidence summary, lettering treatment, access permission,
retention policy, and either a reviewer ID or a review mechanism. The claim
also keeps its edition and role scope, typeface family/variant, foundry/designer
when documented, custom-modification flag and evidence tier. These fields live
in the existing claim JSONB; no database migration is required. Readers still
accept legacy claim records whose new provenance fields are absent.

Within one release manifest, an `id` identifies a claim lineage. Reimporting
identical evidence is idempotent. Changing it creates the next immutable
`claimVersion`, links it to the prior database claim ID with `supersedesId`,
and retires the previous active row. A correction does not overwrite its
history. Independent attributions use different manifest IDs. The current
manifest must list every claim intended to remain active for that edition.

Typeface identification and lettering treatment are separate. A reviewed
official or documented family attribution remains verified when the designer
also used rasterization or another modified treatment. The resolver still
serves only an authorized font, lettering asset, or fallback.

## Role-scoped recognition

Recognition jobs record their role scope. New jobs are keyed to the exact set
of uncovered OCR-supported roles: album title, artist name, or both. A
reviewed official or documented claim resolves only its own role, provided
reviewed sources do not conflict. When a profile read or scheduled worker sees
such a claim, pending work that includes that role is made stale and a new job
is queued only for roles still uncovered.

The additive migration gives existing jobs both roles as their scope, so
completed results stay reusable. Profile reads merge the newest result for
each role and enqueue only roles that no current job covers. A combined job
avoids scanning the same cover twice when both roles are unresolved. The
worker passes each job's scope to the recognizer. Artist-only analysis keeps
artist evidence and skips title-specific recovery and matching. The initial
OCR read still scans the whole authorized cover to locate the artist; the
recognizer does not repeat title-focused enhancement passes or return title
regions for an artist-only job.

Typeface candidates and matches are now retained for both supported roles.
Older v12 results are not treated as coverage for the v13 recognizer, so the
new artist matching behavior can be generated rather than hidden by a legacy
completed job. The complete V13 run on the five current manifests is recorded below. Independent
typeface labels and production workload metrics remain open.

## CHROMO-03 role-scope verification follow-up

Commit `954229f3` adds the additive role-scope migration, role-aware profile
resolution and worker inputs. Commit `a324cbf8` fixes the reviewed-claim
withdrawal path: when that role becomes unresolved again, a profile read
reactivates the existing stale or restricted job for that exact scope, clearing
its old result, lease and attempts. Grant invalidation uses NULL-safe source
checks so a missing source cannot leave derived OCR data available. The
regression test exercises adding and then withdrawing an artist claim and
confirms that the same artist-only job returns to `pending`.

The final verification on the current commit passed all 239 TypeScript tests,
including the 18 typography integration tests, type checking, Drizzle migration
consistency, Biome lint and the production build:

```sh
rtk bypass npm run test
npm run typecheck
npm run db:check
rtk bypass npm run lint
rtk bypass npm run build
```

The 50 Python tests passed on `954229f3`; the final environment did not have
`pytest`, so they were not repeated. No Python files changed in the follow-up.
The production build emits the existing large JavaScript chunk warning.
Chromium and WebKit desktop/mobile review is documented in the
[implementation checklist](implementation.md); this follow-up changes server
queue handling only and does not alter rendered UI. The original five-filter
report is archived as `typography-review.html`. The current publication in the
same visualization folder is `typography-knowledge-review.html`.

The role-scoped recognizer supports album-title and artist-name only. It has not
been measured on an independent cohort; legacy v12 statistics do not establish
v13 accuracy, typeface identification, or production readiness.

## Discovery batches and correction review

A discovery batch caps adapter attempts across releases and retries. It
reuses a confirmed miss until its TTL expires when the provider permits
metadata retention. Errors are not cached as misses. The batch shares its
budget within one process and accepts an injected rate gate. Its cache and
budget end with the batch. External adapters remain disabled.

Operators can read submitted factual corrections for one edition. The command
returns report IDs, timestamps, and evidence links. Reports do not alter
shared knowledge. A source still needs human review before an operator imports
it as an attribution revision.

```sh
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db corrections field-notes.first 25
```

Provider tests cover miss expiry, concurrent request caps, and a rate gate
that opens after timeout. A database integration test submits a correction,
retrieves its evidence by edition, and checks that the reviewed attribution
still resolves.

## Local upgrade verification

An isolated database test inserts a completed OCR job before migration 0007
and then applies the current migrations. The job retains its result and gains
both legacy roles. The test verifies migration compatibility. The current
resolver still requires the current OCR model version to reuse a result.

The local suite passed 243 TypeScript tests, type checking, lint, migration
consistency, and the production build. The build reports the existing large
JavaScript chunk warning. The hosted migration and production acceptance
scenarios remain open.

## Playback boundary verification

A browser regression delays the catalog response until local audio is playing.
The font loads while the first lyric still uses its prior font. The player
continues through the next cue and applies the loaded font there. The test
uses a fixture profile and real WOFF2 font bytes. It does not exercise hosted
discovery or live providers.

The catalog upgrade and late-artwork regressions passed all 16 checks across
Chromium and WebKit at desktop, tablet, mobile, and compact sizes.

```sh
npm exec -- playwright test tests/browser/album-transition.pw.ts --grep 'catalog typography upgrade|late artwork keeps'
```

CHROMO-03 incorporates `album-presentations` at `0165812f`. Conflict
resolution keeps the CHROMO-02 lyric glide and manual theme override behavior
alongside catalog role fonts and typography-aware motion. The integrated tree
passed the 16 playback checks, type checking, lint, and all 241 TypeScript
tests. GitHub reports CHROMO-02 PR #10 as a draft.

The integrated tree also passed 24 desktop regressions across both engines
covering glide, word timing, shaping, reading fonts, and theme overrides.

A profile can now report pending OCR even when a verified title makes it
resolved. The player keeps checking within its existing retry budget. The
pending flag lives on the response and does not change the cached profile
identity. The database regression verifies the flag clears when the artist
job completes. Four desktop and mobile browser checks verify that a resolved
fixture profile with pending work triggers another request and that the
resulting font waits for a cue boundary.

A transient refresh failure keeps the last successful profile for the
current release. Pending profiles continue to refresh within the request
limit. A successful empty response still clears the profile. The playback
regression injects a 503 between the initial profile and the recovered
upgrade, then checks that the cue boundary still controls the font change. It passed
on desktop and mobile in Chromium and WebKit.

## Reviewed substitute selection

Add a `reviewedSubstitutes` array to an operator-reviewed release edition
manifest. Each record names the role, the original font ID and family, the
substitute font ID, the review date, and the reason. The importer accepts
one record per supported role. Reimporting the edition without the record
removes the relationship from subsequent profiles.

The resolver preserves the original attribution. It first tries an authorized
original or lettering asset. A reviewed substitute requires a matching
verified attribution, an active catalog font with a delivery asset and
license notice, and coverage for the edition title or artist name. The
inspector shows the selected font, original family, and reason separately.

The integration test verifies operator import, role and edition isolation,
coverage rejection, catalog withdrawal, attribution withdrawal, and that
the restricted original cannot be downloaded. The fixture exercises the
selection path. No real album substitute has passed a human comparison.

Chromium and WebKit desktop checks loaded the fixture font during playback
and verified that the inspector showed the original family and substitution
reason. The local TypeScript suite passed all 242 tests.

A catalog family ID links the original to its licensed variants. The
resolver prefers the original slant, then the closest weight among variants
that cover the edition text. Matching display names alone cannot establish a
family relationship. Entries without a family ID retain the reviewed
substitute path. The integration test verifies that an eligible variant
takes precedence, a closer-weight variant without glyph coverage is skipped,
and the verified attribution retains the original font ID.

## Claim withdrawal and restoration

Use the operator CLI to list the history for a release edition.

```sh
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db claim-history field-notes.first
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db revise-claim /path/to/review-decision.json
```

The decision file contains `editionKey`, `currentRevision`, and a
`decision` object with `action`, `reviewerId`, `reviewedOn`, and
`reason`. Use `withdraw` to remove the active attribution. Use
`restore` and supply `restoredRevision` to reinstate an inactive reviewed
revision from the same claim lineage. An optional `reportId` must identify a
factual correction for the same edition and role.

Each decision appends a revision and retires the current revision in one
database statement. A stale decision cannot replace a newer revision.
Moderation details remain in operator history. Profiles serve the attribution
and source evidence with the new version, without exposing moderation details.

The local integration test submits a correction, races two withdrawals,
restores the first reviewed revision, and checks the public profile and the
operator audit trail.

## Hosted operator transaction path

The operator CLI uses a Neon WebSocket client for hosted commands. Edition
imports and moderation decisions take the same transaction-scoped lock per
edition before reading claim history. The public profile endpoint keeps its
HTTP database client.

Local tests verify that concurrent identical imports preserve a single
revision and that a rejected reference collision leaves the previous
profile and claim history intact. The local CLI also imported a fixture into
an isolated database and resolved it through `inspect`. The hosted Neon
rehearsal remains open.

## Corroborating edition references

A profile request can repeat the `provider` and `id` parameters in matching
order, up to eight pairs. The resolver requires every distinct reference to
identify the same active edition in one database read. A missing reference
or a disagreement returns an empty profile. A single verified reference
continues to work as before. This check uses stored references and does not
infer a new mapping.

Profile responses use `Cache-Control: no-store`. The browser rechecks the
profile on each album visit, and pending recognition can refresh during
playback. The database can reuse a currently authorized snapshot without
calling a discovery provider.

## Shared discovery controls

Migration `0008` adds a provider request counter and a cache for confirmed
misses. The database gate reserves each attempt atomically. It applies both
the minimum interval and the provider's configured hourly budget, using UTC
hour boundaries. Retries also require a reservation. A rejected reservation
does not call the adapter.

Batches that use the database miss store share confirmed misses until expiry.
The store retains a hash of the provider policy and edition input, plus the
expiry time. It stores no source response and skips retention when the policy
prohibits it. Provider errors do not create miss records.

The isolated database tests verify requests across independent batches,
minimum intervals, cancellation, cache expiry, and concurrent admission.
This covers the storage and control path with fixture adapters. Hosted
configuration and live adapter verification remain open.

## Operator MusicBrainz lookup

The `lookup-musicbrainz` command searches releases for a stored edition with
one distinct reviewed or observed barcode. A later trusted observation with
the same primary exact release ID can add public barcode evidence to an
existing edition. Multiple distinct barcodes block lookup, including reuse
of a cached proposal. It checks the returned barcode, album title, and
credited artist. One candidate is a proposal. Multiple matching releases or
an incomplete result set remain ambiguous. The command prints the provider,
edition key, candidates, and check time. It stores the latest proposal or
ambiguity for that edition, with provider, method, and unreviewed status. It leaves shared references and
verified typography untouched.

The operator sets `TYPOGRAPHY_MUSICBRAINZ_ACCESS` to `noncommercial` or
`commercial-approved` only when authorized for that use, and supplies a
maintainer contact URL in `TYPOGRAPHY_MUSICBRAINZ_CONTACT`. The command uses
the shared database gate, an hourly cap, and a one-hour confirmed-miss cache.
It sends a contact-bearing User-Agent and allows one attempt per command.
The hourly cap defaults to 60. The worker and playback do not invoke this
command.

```sh
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db lookup-musicbrainz field-notes.first
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db musicbrainz-evidence field-notes.first
```

Fixture tests cover policy denial, a warm miss, rate denial, a single
proposal, duplicate barcodes, truncated results, and a service failure.
The local CLI smoke check verified that missing access configuration blocks
the request. No live request ran in this check.

See the [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API),
[release search fields](https://musicbrainz.org/doc/MusicBrainz_API/Search/ReleaseSearch),
and [application rate limits](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting).

Migration `0009` stores the latest candidate result per edition. The
`musicbrainz-evidence` command reads that record without a provider request.
The lookup reuses it within one hour only if the access mode, barcode,
metadata, and artwork identity still match. Older results remain available
to operators with their check time. They do not bypass request limits.

The isolated database test confirms that an ambiguous result survives
across lookup calls, that expiry and edition changes prevent reuse, and
that a candidate ID cannot resolve a profile. Hosted provider and migration
verification remain open.

## Accept community evidence

A factual correction with an HTTPS source enters the existing review queue.
Operators can list corrections for an edition and accept independently
reviewed evidence with the CLI.

```sh
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db corrections field-notes.first
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db accept-correction /path/to/review.json
```

The review file contains the `editionKey`, a `claimId` for the lineage,
a `claim` with reviewed source metadata, and a `decision` with
`action: "accept"`, `reportId`, `reviewerId`, `reviewedOn`, and
`reason`. When replacing an active revision, include its ID in
`currentRevision`. The report must match the edition, role, and source
URL. The CLI appends a reviewed claim and stores the decision in operator
history. A report can be accepted once.

An edition reimport preserves moderation revisions for claim lineages it
does not include. Operators can withdraw or restore the accepted evidence
using the existing revision commands. The integration test verifies the
submission, review, publication, private audit details, and reimport.

## Reject a correction

Migration `0010` adds a private rejection record to factual feedback.
Operators can list pending reports for one edition and record a reason for
rejection.

```sh
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db corrections field-notes.first 25 pending
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db reject-correction /path/to/rejection.json
```

The rejection file contains an `editionKey` and a `decision` with
`action: "reject"`, `reportId`, `reviewerId`, `reviewedOn`, and
`reason`. Accepted and rejected reports leave the pending list. Use the
default list view to see all factual reports with their status. The
acceptance and rejection commands share the edition lock and refuse a
second decision. Rejection does not modify claim history or profiles.

## Source independence

A probable attribution requires two corroborating publications with source
cross-checks for the same edition, role, and typeface. For a reprint or
syndicated article, enter its original publication URL as `originalSource`
in the claim. The resolver counts a publication host once, including its
`www` form. A human reviewer still has to establish independence.

Verified attribution requires a reviewed primary or documented typeface
claim. Visual observations and custom-lettering records remain available as
evidence. They cannot verify a font or contradict a reviewed typeface claim
by themselves. Conflicting factual claims remain inspectable.

The integration test verifies that a tracking URL and a declared reprint do
not raise confidence, an independent checked source can support a probable
attribution, and a probable attribution cannot serve a font as the verified
original.

## Combined licensed corpus evaluation

The evaluator accepts the five licensed manifests in one invocation. It checks
artist groups, exact image hashes, and file names across the combined corpus
before reading artwork or running OCR. A combined report records the hash of
each input manifest alongside its combined hash.

```sh
python typography/evaluate_corpus.py typography/corpus-independent.json \
  /tmp/chromo-corpus-artwork /tmp/chromo-catalog /tmp/chromo-corpus-report.json \
  --include typography/corpus-sain-pilot.json \
  --include typography/corpus-sain-expansion-1.json \
  --include typography/corpus-sain-expansion-2.json \
  --include typography/corpus-sain-expansion-3.json
```

The combined manifests passed validation for all 45 covers. The run still
needs all pinned assets and the pinned OCR data. Wikimedia returned HTTP 429
during staging and again during a paced resume. Ten covers were initially hash-verified. A later paced resume verified all
45 files, and the full local run completed. None of the 45 manifest
cases has an independently documented typeface label, so the cohort cannot
establish typeface precision or rejection accuracy.

The Python suite passed 51 tests and 33 subtests, including a regression that
rejects artist-group leakage across manifests before recognition.

V13 completed one local run on the ten staged covers with the pinned English
pack and a rebuilt 21-face catalog. It associated 2 of 8 printed titles,
including 0 of 4 held-out titles. Neither of the two no-title covers had a
false title association. The pooled Wilson 95% interval for title association
was 0.072 to 0.591. The staging order selected this subset, and the run did
not measure a change from V12. Typeface precision had zero labeled
observations. V13 also omits OCR regions outside its requested roles, so the
transcription metric is not directly comparable with older reports that kept
unassigned regions.

## Artist-only OCR verification

Run the combined evaluator with `--roles artist-name` to exercise the same
scope as an artist-only background job. It records the requested roles,
rejects regions outside that scope, and omits title metrics. The artist
counts describe observed associations, candidate lists, and accepted
matches. The manifests have no independent artist lettering labels.

On the same ten staged covers, V13 associated artist text on two covers
(`debut` and `frame`), returned candidates on one, and accepted no artist
font match. The combined-role run associated artist text on the same two
covers. The artist-only run returned zero title regions. This verifies
scope on the staged set. It does not establish artist OCR recall or typeface
accuracy. The Python suite passed 52 tests and 33 subtests.

## End-to-end acceptance coverage

| Case | Local evidence | Remaining verification |
| --- | --- | --- |
| A. Known licensed original | Profile integration verifies reviewed rendering, role-scoped OCR bypass, and snapshot reuse. Browser fixtures load a licensed font. | Run one reviewed edition through the hosted profile and asset endpoints. |
| B. Restricted original | Profile integration checks the retained attribution, denied original binary, and authorized substitute. Browser fixtures render the substitute and show its reason. | Verify delivery and human fidelity on a rights-cleared real edition. |
| C. Unknown release | A local CLI rehearsal imported the licensed Frame cover, returned a fallback, ran actual V13 OCR, and reused the saved profile. Provider fixture failures return bounded outcomes. | Run discovery, real OCR, and fallback together against a hosted unknown edition. |
| D. Alternate edition | The profile API distinguishes alternate artwork and rejects conflicting aliases. | Repeat the standard and expanded BRAT reference check on the hosted endpoint. |
| E. Conflicting claims | Profile integration verifies abstention for conflicting variants and preserves the evidence. | Inspect a real conflicting case in the player. |
| F. Custom lettering | The resolver checks edition, role, and intended text. Chromium and WebKit render a fixture wordmark for its album while the track title and timed lyrics stay text. | Rehearse with a real rights-cleared wordmark and hosted asset delivery. |
| G. Provider outage | Chromium and WebKit retain typography through a fixture 503 and keep timed local playback running. | Exercise palette and mascot alongside a live provider outage or hosted fault injection. |
| H. License withdrawal | Integration verifies profile invalidation and asset denial. Cached assets require revalidation, and a conditional fetch returns 404 when the catalog grant is withdrawn. The worker discards results if the artwork grant is lost during OCR. Withdrawing a grant purges earlier OCR results and derived profiles. | Verify hosted cache behavior. |
| I. Community correction | API and database tests cover personal overrides, pending reports, acceptance, rejection, withdrawal and restoration. | Rehearse the hosted operator workflow. |
| J. Cached inferred match | Profile integration verifies a reviewed title replaces a cached inference while the original snapshot and completed OCR job remain stored. | Verify the full journey on a real, rights-cleared edition. |

The asset endpoint permits browser caching but checks authorization again
before validating a cached copy. This limits reuse through the HTTP cache.
It does not recall bytes already received by a client.

## Full V13 corpus result

The full local run processed 45 hash-verified covers across all five manifests.
V13 associated 10 of 43 printed album titles, including 2 of 16 held-out
titles. The pooled Wilson 95% interval was 0.132 to 0.377. Neither of the two
no-title covers produced a false title association. It associated artist text
on 12 covers and returned artist candidates on eight. It accepted no artist
typeface match.

The V13 title totals match the recorded V12 totals. One V13 run does not
establish a performance difference. The corpus still lacks independent
typeface labels, and the larger cohort and hosted rehearsal remain open.

## Custom lettering during an upgrade

The desktop and mobile Chromium and WebKit playback regression now loads a
generated PNG wordmark through the asset route. It verifies that the mark
appears once for the intended album, the track title stays text, and timed
lyrics still advance. It then verifies that a recovered typography update
replaces the mark at the next cue and loads the new lyric font. The browser
uses a fixture profile and asset responses. Database integration separately
checks edition, role, and text authorization.

## Real local worker rehearsal

The operator CLI published the rebuilt 21-face catalog to an isolated PGlite
database and imported Ben Wendel's *Frame* using the pinned licensed corpus
cover and its recorded rights evidence. The artwork-hash lookup returned a
provisional profile with recognition pending. The worker then completed one
job using the pinned English OCR pack.

The next lookup returned a new profile with separate album-title and
artist-name regions for `FRAME` and `BEN WENDEL`. Neither region met the
font match threshold, so both roles retained their fallback rendering. Running
the worker again completed no jobs, and the profile response stayed identical.
This rehearses the real local import, job, OCR, and profile path. It does
not exercise hosted delivery or a live discovery outage.

The worker rechecks the artwork grant in the same statement that would save
a completed result. If the grant or edition is gone, the lease closes as
restricted and the result stays empty. A regression pauses the recognizer,
withdraws the grant, and releases the recognizer. The old worker saved the
result. The corrected worker leaves no derived data after the withdrawal.

Withdrawal cleanup also deletes historical profiles derived from artwork
that the edition can no longer retain. Edition import runs cleanup in its
write transaction. Profile lookup and worker scheduling can also clean up
after a grant is removed. Snapshots with no OCR data and historical
inferences for still-authorized artwork remain available. This applies to
database records. It cannot recall data already delivered to a client.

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

To capture a rejected lookup for review, pass multiple provider and ID
pairs to the existing inspect command. Add the JSON output to the report
with `--edition-inspection`.

```sh
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db inspect apple 1739079976 apple 1750468119 > /tmp/brat-edition-conflict.json
```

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

## Held-out typeface source audit

Three held-out cases were checked for documentary title-typeface evidence.
The sources establish artwork, release identity or label identity. None
establishes the exact typeface on the evaluated front cover.

| Case | Source evidence | Label decision |
| --- | --- | --- |
| Jazz Sabbath | The [licensed cover record](https://commons.wikimedia.org/wiki/File:JazzSabbathCover.jpg) identifies the artwork. Published lettering research on Black Sabbath concerns a different band and artwork. | Leave unlabeled. |
| Calennig, Trade Winds | The [release reference](https://www.folkwales.org.uk/albums.html) identifies the album. The [Sain identity case study](https://celt.design/work/sain) describes later label branding. | Leave unlabeled. |
| Fiona Bennett, Moving On | The [Apple Music listing](https://music.apple.com/us/album/moving-on/198377685) identifies the 1993 Sain release. The Sain identity case study does not attribute its cover title. | Leave unlabeled. |

No benchmark association or scoring threshold changed.

## Open font delivery candidate

Jérémy Landes documents creating the Solide Mirage typeface for the album
campaign and releasing it under an open license. The original release
exists in multiple physical and digital editions. The sources reviewed
describe campaign and package typography, but do not establish a specific
front-cover title face and variant for an edition in the benchmark.
Leave this case out of exact-original delivery and precision counts until
the role, edition, and font files can be verified together.

- [Designer interview](https://www.maison-tangible.fr/archives/2017/4/13/interview-timbree-13-jeremy-landes-nones)
- [Label release announcement](https://grants.dominomusic.com/news/us/solide-mirage-the-new-album-out-march-3rd)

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

## What scales with the available evidence

The completed real-cover cohort contains 100 distinct rights-qualified
covers. The planned 500-cover evaluation requires a larger cohort with
independent labels and artwork permissions. The 98% verified-attribution gate uses the
unrounded edition-level Wilson lower bound. Even 100 correct accepted
editions out of 100 would give a lower bound of 96.30%. The smallest
zero-error sample that clears the gate contains 189 distinct editions.

A reviewed, edition-specific claim can be imported once and reused by
profile lookups for its exact edition and text role. Versioned imports
carry the original source lineage and keep replacements auditable.
Unknown or unresolved roles can use the existing visual fallback when
the artwork grant permits processing. The fallback can associate text
and can abstain from an exact typeface. The new source audit does not
authorize any additional shared claims or change recognition thresholds.

Qualification of the evaluation corpus is a one-time research cost.
Each image needs an edition mapping, an independently supported label
where available, a permission record, and a reproducible byte lock.
Operating the product has a different cost. Reusable reviewed claims
and recognition results reduce repeated work. A new verified claim still
requires its own source evidence and the existing review process.
Restricted cover images and unlicensed font files remain outside their
respective processing and delivery paths.

The [scoring contract and seeded lookup](scoring-contract.md) distinguish
edition and role correctness from family and variant specificity. The
[full-cover benchmark](recognition-benchmark.md) shows the visual
fallback's measured coverage. The [source audit](source-qualification.md)
records why source availability limits both cohorts. Perceptual fidelity
remains unmeasured.

A fresh local API replay matched three seeded edition outcomes,
including a cross-edition conflict that returned no profile. It returned
two correct family-level attributions from existing reviewed records,
with no incorrect or unassessed accepted roles and no missing responses.
The unrounded edition-level Wilson lower endpoint was 0.34237195288961925.
The development gate is inconclusive. The independent held-out gate
also remains inconclusive with zero eligible editions and no interval.

The independent documentary search added three held-out coverage probes.
Existing sources document specific roles on *Substance*, *Cabin Fever*,
and *Dévorantes*. The fresh local resolver returned no profile for all
three exact release references. The coverage result was 0/3 with three
abstentions and zero missing responses. With no comparable accepted
editions, the 98% gate still has no interval. The product knowledge used
by the rerun consists of the existing reviewed imports.

The follow-up traced those three null profiles to missing edition
aliases in the local replay. Importing independently sourced release
metadata alone resolved all three to provisional neutral profiles.
The rerun accepted zero verified roles and the 98% gate remained
inconclusive. The [metadata-only replay](scoring-contract.md#metadata-only-resolver-replay)
records the before and after cases and the exact source references.

The benchmark rejects a metadata-only fixture that shares an edition
key with a reviewed control or another fixture. This preserves the
control attribution and keeps the replay limited to the validated
release metadata. The saved coverage and gate results reproduce with
that input check in place.

The targeted Chromium and WebKit rerun passed all 32 playback cases
with profile fixtures, including the cue-boundary upgrade and both
album revisit paths. The independent 98% precision gate and held-out
perceptual fidelity remain open. [Playback verification](implementation.md#resolver-replay-isolation)

### Dense microtext on a new cover

The pinned worker was exercised on the digital cover for Ben Wendel’s
[*High Heart*](https://music.apple.com/us/album/high-heart/1527425008).
[Edition Records](https://editionrecords.com/releases/ben-wendel-high-heart/)
credits Oli Bentley at Split for the artwork and gives no typeface name.
The operator enrolled the album with no authored typography claims.
The acquisition CLI downloaded the
[licensed Commons JPEG](https://commons.wikimedia.org/w/index.php?title=File:High_Heart_Ben_Wendel_Album_Cover.jpg&oldid=1126245219)
and verified SHA-256 `316adb437ddd5b606c527c5b31333c45122650147747ea09532eff6de891000f`.

On the full cover V21 returned zero credited lettering regions in
44.658 seconds and the resolver chose a neutral album title. The album
title is printed in the opening code tag in very small type. A manual
upscaled crop of that line let the pinned English Tesseract pack read
the words, with word confidences of 92.74 for the token containing
“High” and 14.71 for the token containing “Heart” and adjacent markup.
This is a detection and transcription probe. It supplies no font label
or evidence for relaxing the title association threshold.

The pinned PP-OCR pass on the same artwork detected no qualifying rows
at the worker’s 960 px resolution. On the original 1500 px image it
returned a line containing the title at 0.983 confidence in 140.1
seconds. On an operator-selected, full-width 28 px strip enlarged 3× it
returned a line containing the title at 0.984 confidence in 4.2 seconds.
Those scores refer to the entire code line. The crop is a diagnostic
for region detection and is outside the automatic worker.

Chromium at 1440 px and WebKit at 390 px resolved the same edition by
the verified artwork hash through the local player. The cover palette
applied and the title rendered in DM Sans without horizontal overflow.
The typography inspector labeled the local visual direction
“Artwork-inspired.” The profile supplied no typeface or variable axes.
This was a visual smoke check with local test audio, outside the locked
100-cover benchmark.

### Listening check with independently published timed lyrics

[Cairn's SAVE STATE release](https://listenhere.ai/cairn/save_state) supplies
CC BY 4.0 cover art and an original SVG. The SHA-256-verified SVG declares
an Arial Black–first fallback stack at weight 900 for the title. The stack
does not establish which face was present when the publisher rasterized
the cover. The raster entered the worker under its own verified hash
without an authored font claim and resolved to a neutral title.

The [title track](https://listenhere.ai/tracks/trk_b0262bd9710a939f48d15b60ffd1b7d7)
also publishes the original MP3 and author-supplied timed lyrics under
CC BY 4.0. Both files matched the publisher's hashes. The local smoke
check reserialized the 56 cues into Chromo JSON using the original
whitespace and every original line and word timestamp. One Play click
advanced the real audio clock and displayed the first three word-synced
cues in Chromium and WebKit. Both used the exact released cover and its
palette in the listening player. This exercises a local-file session
outside the benchmark.

The separate dev preview check reached the import form in a
Cloudflare Access session. Chromo’s account page verified the
account connection. The same tab reported Spotify and YouTube
import unavailable for that session. Cloudflare reports the preview
origin and provider binding names on the active deployment. The
encrypted values are redacted, so this check could not verify the
playlist test-user binding or Spotify app ID. The import stopped
before provider consent and the Birken Hearted playback run remains
unverified.
