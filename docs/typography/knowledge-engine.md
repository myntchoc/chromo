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
| 7A Providers | Code-defined source registry, reviewed access policies, typed discovery outcomes, bounded calls, retry backoff and an injected rate-limit gate. Mock tests cover success, failures, timeout, review bypass, conflict and disabled access. | A permitted live metadata adapter, shared rate-limit implementation, request budget, and live verification. No external adapter is enabled. |
| 7B Identity | Operator imports link Spotify, Apple, YouTube, artwork hashes, and canonical MusicBrainz/Discogs release identifiers, validated UPC/EANs and local-audio hashes to a distinct edition key. Hash-bound local metadata accepts track title, ISRC, disc/track numbers and duration. | Automated metadata disambiguation, persisted resolution evidence and conflict status. MusicBrainz release-group IDs are metadata only and cannot resolve an edition by themselves. |
| 7C Acquisition | Claims have role, font ID, optional variant, source URL, evidence tier, status and note. | Richer provenance and permissions, provider proposals, a separately moderated community submission path, and a legitimately sourced evaluation cohort. |
| 7D Evidence | Claims can remain visible when a font is not deliverable. Different reviewed font IDs surface a conflict. | Reviewer and revision history, independent-source checks, family alias normalization, edition and role scope checks, withdrawn-claim invalidation, and policy-backed verification. |
| 7E Substitutes | The resolver serves an authorized documented original, custom lettering or visual candidate. | Reviewed original-to-substitute relationships, a stored reason, license checks, coverage checks, and measurable human comparison. |
| 7F Resolution | A cached edition profile resolves each typography role, and personal overrides are separate. | Demonstrate zero redundant analysis on a fully resolved role, safe enrichment for unknown releases, and non-disruptive upgrades when evidence improves. |
| 7G Persistence | Editions, references, knowledge, profiles and deduplicated recognition jobs persist. Catalog and model changes affect profile identity. | Claim history, source access policy, negative discovery caching, discovery budgets, and invalidation tests for knowledge and license changes. |
| 7H Corrections | The inspector exposes evidence and accepts rate-limited visual feedback and personal overrides. | Inaccurate-attribution reports, evidence submissions, moderation, audit and rollback, plus a clear original-versus-rendered substitute explanation. |
| 7I Evaluation | A 45-cover, five-manifest licensed OCR set and masked player comparisons are available. | Independent typeface labels and held-out knowledge cases, cohort metrics, all ten end-to-end scenarios, hosted rehearsal and an honest production-readiness report. |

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
Chromo does not yet have a shared gate or a live metadata adapter, so this
contract currently prevents those calls instead of approximating service
limits with a per-process counter.
