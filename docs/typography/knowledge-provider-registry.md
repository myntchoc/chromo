# Typography knowledge provider registry

## Purpose

Keep release metadata and typography evidence sources behind a reviewed policy
boundary. The registry is descriptive. It does not fetch source pages, scrape
restricted websites, or enable a provider by itself.

The shared source policy is in
[`shared/typography-providers.ts`](../../shared/typography-providers.ts).
Runtime provider contracts and the safe discovery wrapper are in
[`server/typography-knowledge-providers.ts`](../../server/typography-knowledge-providers.ts).

## Current source state

| Provider | Capabilities | Access mode | Automated access | Current status |
| --- | --- | --- | --- | --- |
| Reviewed local manifest | Import, provenance, validation | `manual-only` | Off | Existing CLI pathway |
| Permitted typography credit export | Discovery, provenance, validation | `licensed-dataset` | Off | Local batch ingestion requires a reviewed grant for the specific export |
| Fonts In Use | Attribution discovery, provenance | `manual-only` | Off | Requires permission review before automation |
| Font Meme | Attribution discovery, provenance | `manual-only` | Off | No automated permission verified |
| Official designer, foundry, artist and label sources | Attribution, provenance, validation | `manual-only` | Off | Human-reviewed citations only |
| MusicBrainz | Release lookup, provenance | `disabled` | Off | Opt-in operator lookup uses the shared gate. Hosted approval and live verification remain open. |
| Cover Art Archive | Exact-release artwork discovery, provenance | `disabled` | Off | Review a specific release MBID and front image as candidate evidence. An artwork grant is required to analyze the image. |
| Discogs | Release lookup, provenance | `disabled` | Off | No credentials or policy review |
| Google Fonts | Font catalog, import, validation | `licensed-dataset` | Off in this registry | Existing pinned font-catalog bootstrap remains separate |
| Community submissions | Proposed evidence, provenance | `manual-only` | Off | Shared moderation flow is not implemented |

`enabled` defaults to false. Automatic discovery is allowed only for a reviewed
`approved-api`, `licensed-dataset`, or `approved-automated` policy. `manual-only`
and `disabled` policies cannot be made automatic by runtime configuration.
External provider results must use `proposed` claim status. Different font IDs
for the same role return a conflict without selecting a winner.

## Runtime contract

An adapter identifies its capabilities, access policy, health check, and
optional release discovery method. `checkTypographyProviderHealth` does not
contact a policy-disabled adapter. `discoverTypography` returns typed outcomes
for a policy block, unsupported capability, no result, proposed evidence,
conflicting evidence, timeout, provider error, or invalid response. Failures
never contain untrusted provider response text.

Discovery uses the provider's bounded timeout and exponential retry policy. If
the policy requires a minimum interval, the caller must supply a rate-limit
gate; absence of that gate blocks the call. The operator MusicBrainz adapter uses the shared database rate limiter. No
external adapter is enabled for application-driven discovery.

The operator import remains local and reviewed:

```sh
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db import \
  typography/knowledge/charli-xcx-brat-2024.json
npm exec -- tsx scripts/typography.ts local:/tmp/chromo-type-db inspect apple 1739079976
```

On 2026-12-11, the BRAT manifest imported into a fresh PGlite database and the
Apple Music reference returned the documented Arial-family claim with its
source, evidence note, edition and non-delivery status intact. This is a real
reviewed manifest import; it is not evidence of live provider integration.

## External permission and service limits

MusicBrainz describes its web API as free for non-commercial use and directs
commercial users to its commercial plans. It requires a meaningful User-Agent
and limits each client application to one request per second. Automated attribution discovery stays disabled by default. The independent album artwork resolver can use exact-release lookup when an applicable access mode and public contact are configured. It uses the shared request gate. The [MusicBrainz API documentation](https://musicbrainz.org/doc/MusicBrainz_API)
and [API rate-limiting rules](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting)
are the source of these requirements.

The recorded live BRAT lookup returned HTTP 503. Live attribution through the
API remains unverified.

The [MusicBrainz database download](https://musicbrainz.org/doc/MusicBrainz_Database/Download)
offers a CC0 core archive. An offline importer could project release MBIDs,
release-group MBIDs, barcodes and release relationships into the existing
edition resolver without serving a MusicBrainz database. The separate
[release JSON exports](https://data.metabrainz.org/pub/musicbrainz/data/json-dumps/20261209-001001/)
are larger and include supplementary fields. Limit any extraction to fields
whose licensing and edition scope can be traced to the core dataset. Bulk
ingestion was evaluated from the download manifest and remains unconfigured.

[Cover Art Archive](https://coverartarchive.org/) indexes peer-reviewed cover
images by MusicBrainz release MBID. Record the exact release MBID and source
URL when reviewing an artwork candidate. The archive identifies the copyright
owners as the rights holders. An exact index match by itself grants no rights
to analyze the image or retain derived data. The MusicBrainz CC0 core data
license excludes the artwork. A separately authorized copy can use the existing curated artwork grant or the runtime path described in [Asset release scope](../ASSETS.md). Runtime results never create reviewed attribution claims.

An exact-edition check for Ben Wendel’s *All One* found a front image on
[the digital release](https://musicbrainz.org/release/5d8256c5-24ef-46cb-8914-b63a820bfd55/cover-art).
The documented front endpoint redirected to original image 35511619485.
[Archive file metadata](https://archive.org/metadata/mbid-5d8256c5-24ef-46cb-8914-b63a820bfd55)
identifies that original as a PNG with SHA-1
`72552054ea6b1f0058994113437c60132d0285e2`. The copyright holder approved
[the Commons copy](https://commons.wikimedia.org/w/index.php?title=File:All_One_Ben_Wendel_Album_Cover.jpg&oldid=1003678052)
under CC BY-SA 4.0. That JPEG has SHA-1
`5ee29bfe608c168f3cb167d3eefa827f4edd631c`. The release index can corroborate
the cover edition. The Commons record licenses its specific copy. The
Archive image was left outside the analysis.

Fonts In Use and Font Meme remain manual-review sources. Do not infer an API,
automated extraction permission, or a right to retain source page content.
Every imported attribution still needs a source URL, evidence summary, exact
edition scope, reviewer and retention decision before the claim model is
considered complete.

The reviewed importer additionally requires a retrieval date, source type,
lettering treatment, explicit access and retention states, and either a
reviewer identifier or a review mechanism/date. Existing JSONB claims remain
readable during the transition. Each manifest ID is an immutable claim
lineage: an identical import reuses its active row, while changed evidence
creates a new version and a `supersedesId` link, then retires the old row.
Independent attributions use independent IDs. See the provenance and revision
section in the [recorded claim revision results](https://github.com/myntchoc/chromo/blob/7d569c40d34250fe9216adcf37e64a1e8faf230b/docs/typography/knowledge-engine.md#claim-provenance-and-revision-slice).

## Tavily edition source checks

Pages can use a server-only `TAVILY_API_KEY` binding to find source leads when
the player opens a known edition without a reviewed title face or authorized
title lettering. A background check precedes dispatch of any new OCR job. It
runs for known editions without an artwork analysis grant as well. Unresolved
provider references must first be mapped to an edition.

Chromo sends the edition's artist, title and edition label in one basic search.
PostgreSQL leases each edition check and reserves requests against a shared
900-search UTC monthly limit. Successful lookups are reused for 30 days.
Provider errors and exhausted quota allow OCR and defer another check for an
hour. The player continues to receive its profile during the background lookup.

The operator can inspect publisher links with
`npm exec -- tsx scripts/typography.ts neon source-check <edition-key>`.
These links enter neither the public profile nor the reviewed-claim table.
Review the source, edition and lettering role through the manifest workflow.
With the binding enabled, OCR font predictions stay diagnostic. Reviewed faces
still need authorized delivery and glyph coverage before the player uses them.
