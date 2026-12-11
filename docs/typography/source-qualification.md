# Typography benchmark source qualification

The December 11, 2026 audit expanded the locked real-cover corpus from 45
to 63 distinct images. The additions include 16 Sain covers and two
Allison Crowe covers. The corpus is 437 covers short of the 500-cover
target. The new development cases supply one independently documented
outside-index album-title face and zero exact indexed visual labels.
The 16 legacy held-out covers still have zero independent typeface labels.

| Evidence | New Sain | New Allison Crowe | Combined corpus |
| --- | ---: | ---: | ---: |
| Rights-qualified, hash-locked original covers | 16 | 2 | 63 |
| Covers with independent typeface evidence | 0 | 1 | 1 |
| Known outside-index title faces | 0 | 1 | 1 |
| Known absent printed titles | 0 | 0 | 2 |
| Held-out editions with independent typeface evidence | 0 | 0 | 0 |

The permission and image lock apply to the artwork. A typeface label
needs its own documentary evidence. A font's license does not establish
permission to process or redistribute a cover.

## Sain Records

A read-only Commons Action API inventory on December 11, 2026 returned
498 file pages in the Sain category. All listed CC BY-SA 3.0. Of these,
495 carry the Commons confirmed permission category. All 498 advertised
distinct source SHA-1 hashes. Three files without the confirmed permission
category are extracted portraits of Arthur Davies, John Owen-Jones, and
John Thomas. They are excluded as crops. The source descriptions identify
419 of the 495 confirmed files as album artwork. The other entries include
compilations, singles, EPs, and box sets. These inventory counts precede
per-file edition, image, and artwork-group validation.
[Commons category](https://commons.wikimedia.org/wiki/Category:Sain_(Records)_Ltd,_album_covers)

The inventory used `action=query` and `generator=categorymembers` with
`gcmtype=file` on the Sain category. It requested `imageinfo`,
`revisions`, and `categories`, filtered the category check to
`Items with VRTS permission confirmed`, and followed all API continuation
keys. Counts use unique Commons page IDs. The original media metadata
includes source URL, byte count, and SHA-1. The edition and permission
checks use the pinned file revision content.

The [Sain source-audit manifest](../../typography/corpus-sain-source-audit.json)
admits 16 development cases. Each pinned Commons file revision contains
the donor's English title and artist, Sain catalogue number, Sain and Byd
Apton source credit, CC BY-SA 3.0 attribution, and permission ticket
`2017050910011681`. Commons confirms the existing permission on the live
file record. The current label pages corroborate the catalogue identity
for *Aur* and *Ac Eraill*. The archived files preserve the donor's
edition-specific artwork. Other reissues or streaming variants are
outside the record. [Aur, Sain SCD2754](https://sainwales.com/products/aur) ·
[Ac Eraill, Sain SCD2729](https://sainwales.com/products/ac-eraill)

Each file uses the original JPEG bytes with the recorded Wikimedia size
and SHA-1. The manifest pins an independent SHA-256. The sample shares
zero exact images with the 45 historical cases or the two Crowe cases.
A grayscale 64-bit difference hash at Hamming distance six or less
flagged zero near duplicates across each new image and the rest of the
corpus. This screen detects some resizes and visually similar files. It
cannot establish that artist aliases, artwork variants, and heavily
altered derivatives are independent. The sample uses individually
identified artist groups and stays in development.

The pilot and expansion sets contain 26 historical Sain cases. The
independent manifest also has one Sain entry, *Début*. Those 27 cases and
the 16 additions leave 452 VRT-marked category files outside the locked
manifests. Those files still need
edition and artwork-group checks, original image locks, and any applicable
label evidence. The 16 additions preserve `titleExpectation: unreviewed`
and unknown typeface evidence. The English OCR pack keeps their
development diagnostics comparable to the preceding Sain batches.

## Allison Crowe

The [Crowe manifest](../../typography/corpus-allison-crowe.json)
admits two original front covers with compatible CC BY-SA 3.0 grants.
Both retain the management submission credit and Commons permission
ticket `2013082010003232`. They share one development artist group.
The specific 2010 *Spiral* CD cover's archived creator statement names
Ginga. Its album-title label is outside the locked recognition index.
The 2013 *Newfoundland Vinyl* LP has no qualified typeface label.
[Spiral rights and typography record](https://commons.wikimedia.org/w/index.php?title=File:Spiral_-_Allison_Crowe_%28album_cover%29.jpg&oldid=867533884) ·
[Newfoundland Vinyl rights record](https://commons.wikimedia.org/w/index.php?title=File:Allison_Crowe_-_Newfoundland_Vinyl_%28album_front-cover%29.jpg&oldid=789387307)

Of eight front-cover candidates in the category, *Little Light* and
*This Little Bird* list CC BY 2.5, outside the current evaluator's
supported license set. *Live at Wood Hall*, *Secrets*, and the 2004 and
2008 *Tidings* covers carry public-domain declarations that also lack a
supported evaluator entry. The two *Tidings* variants belong to the same
release family. These six records remain outside the admitted cohort.
[Allison Crowe album cover collection](https://commons.wikimedia.org/wiki/Category:Allison_Crowe)

## Documentary leads and exclusions

| Record or source | Supported evidence | Disposition |
| --- | --- | --- |
| Green standard *BRAT* | Dinamo publishes the campaign designer's statement that the cover title used Arial. ROM was secondary. The source establishes the title's family and rasterized treatment. | Existing known-record lookup. Exact Arial variant remains unknown and no image grant was established. The source is part of the existing attribution, so this cannot serve as an independent held-out case. |
| Orange title on *The Life of a Showgirl* | Interviews with Gazzetta designer Edwin Moreira support the title's family. | Existing known-record lookup. Exact variant and image grant remain unresolved. The two reports trace back to the same designer. |
| Joy Division *Substance*, 1988 | The MoMA object record documents the stylized New Alphabet lettering on the cover. The documented cover precedes the 1997 digitization. | Documentary candidate for a historic treatment. A digital font variant and permission to process the cover have not been established. |
| Alex Van Pelt *Cabin Fever* | Blaze Type describes the designer-drawn title logotype as derived from Solæ and references Fonts In Use. | Research lead. The foundry article and archive reference share a lineage. The exact title rendering and artwork permission remain unqualified. |
| Vision Éternel cover collection | Nine Commons front-cover candidates list CC BY 2.0 in image metadata. | The current evaluator does not support that license. Artwork was not downloaded and the checked credits did not establish a role-specific font. |
| MusicBrainz Cover Art Archive | The archive documents access to cover images as an archival service. | Access alone supplies neither the rights evidence required to admit a cover nor independent lettering evidence. |

[Dinamo BRAT source](https://abcdinamo.com/newsletter/the-dinamo-update-our-font-for-charli-xcxs-brat) ·
[Gazzetta designer interview](https://www.wallpaper.com/art/music/taylor-swift-life-of-a-showgirl-font-gazzetta) ·
[MoMA New Alphabet object record](https://www.moma.org/collection/works/139322) ·
[Blaze Type cover typography leads](https://blazetype.eu/articles/album-cover-fonts/) ·
[Vision Éternel cover collection](https://commons.wikimedia.org/wiki/Category:Vision_Eternel_album_covers) ·
[Cover Art Archive access statement](https://musicbrainz.org/doc/Cover_Art_Archive)

This run used existing source records. The 63-cover aggregate is a
convenience cohort with substantial Sain concentration. The remaining
inventory can support repeatable rights screening and input locking in
batches. Running the recognizer on that inventory would increase image
coverage. It would not create independent typeface labels, equivalent
production coverage, or perceptual-fidelity evidence.
