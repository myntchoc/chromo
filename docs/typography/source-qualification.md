# Typography benchmark source qualification

The December 11, 2026 audit expanded the locked real-cover corpus from 45
to 100 distinct images in two development batches. The additions include
53 Sain covers and two Allison Crowe covers. This is the locked regression
set. The planned 500-cover benchmark remains contingent on independently
labeled, rights-qualified artwork. The additions supply one independently documented
outside-index album-title face and zero exact indexed visual labels.
The 16 legacy held-out covers still have zero independent typeface labels.

| Evidence | New Sain | New Allison Crowe | Combined corpus |
| --- | ---: | ---: | ---: |
| Rights-qualified, hash-locked original covers | 53 | 2 | 100 |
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

Both source-audit batches preserve `titleExpectation: unreviewed` and
unknown typeface evidence. The English OCR pack keeps their development
diagnostics comparable to the preceding Sain batches.

### 100-cover development expansion

The [second source-audit manifest](../../typography/corpus-sain-development-100.json)
adds 37 donor-supplied front covers to the 63-cover corpus. Each uses a
distinct development artist group, normalized release title, and Sain
SCD catalogue number. The pass ordered candidate file IDs numerically
before checking pinned revisions and fetching original bytes. It checked
exact SHA-256 and the coarse 64-bit duplicate screen against the 63
existing images and each admitted image.

The pass inspected 134 candidate revisions to qualify the 37 images. It
withheld the other 97 under the first applicable reason.

| Reason | Withheld |
| --- | ---: |
| Choir or choir collection with possible links to historical groups | 34 |
| Multi-artist credit or compilation | 19 |
| Artist or release title already represented, or incomplete | 19 |
| Incomplete pinned catalogue or rights evidence | 11 |
| Collection or ambiguous credit needing group resolution | 9 |
| Artist name prefix or suffix overlaps a represented group | 5 |

The combined corpus has 75 development, nine calibration, and 16 legacy
held-out cases. Eighty examples are Sain records. These include the 26
pilot and expansion entries, *Début* from the independent manifest, and
53 source-audit additions. The other 415 VRT-marked archive files still
need edition and artwork-group checks, original image locks, and any
applicable label evidence.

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
| Joy Division *Substance*, 1988 | The MoMA object record documents the stylized New Alphabet lettering on the cover. The documented cover precedes the 1997 digitization. | Held-out documentary lookup for the 1988 Factory CD. No exact resolver edition key, digital variant, or artwork processing grant was established. |
| Alex Van Pelt *Cabin Fever* | Gwennina Moigne documents Solæ as the source for her drawn title logotype. Blaze Type cites her archive contribution. | Held-out documentary lookup for the 2025 US Apple Music release. The source documents modified lettering. There is no exact resolver edition key or cover processing grant. |
| Aloïse Sauvage *Dévorantes* | Fakepaper identifies Surt Extended on the album packaging. Blaze Type ties the wide lettering to the artist name. | Held-out documentary lookup for the 2020 LP. No exact resolver edition key or product font ID at that width was established. The cover remains all rights reserved. |
| Vision Éternel cover collection | Nine Commons front-cover candidates list CC BY 2.0 in image metadata. | The current evaluator does not support that license. Artwork was not downloaded and the checked credits did not establish a role-specific font. |
| MusicBrainz Cover Art Archive | The archive documents access to cover images as an archival service. | Access alone supplies neither the rights evidence required to admit a cover nor independent lettering evidence. |

[Dinamo BRAT source](https://abcdinamo.com/newsletter/the-dinamo-update-our-font-for-charli-xcxs-brat) ·
[Gazzetta designer interview](https://www.wallpaper.com/art/music/taylor-swift-life-of-a-showgirl-font-gazzetta) ·
[MoMA New Alphabet object record](https://www.moma.org/collection/works/139322) ·
[Blaze Type cover typography leads](https://blazetype.eu/articles/album-cover-fonts/) ·
[Vision Éternel cover collection](https://commons.wikimedia.org/wiki/Category:Vision_Eternel_album_covers) ·
[Cover Art Archive access statement](https://musicbrainz.org/doc/Cover_Art_Archive)

The [held-out documentary labels](benchmark/held-out-documentary-labels.json)
record the exact edition references and provenance for these lookup cases.
They do not contribute images to the real-cover cohort.

### Additional typography evidence reviewed

| Release or source | Evidence and limit |
| --- | --- |
| YMO, *Technodelic*, 1981 Japanese ALFA LP ALR-28030 | Primary Foundry publishes an OFL digital face based on Yukimasa Okumura's existing cover lettering. The historical sleeve predates the digital face. The exact MusicBrainz release had no archive art entries when checked. A digital font license supplies no permission to analyze the historical cover and the face cannot serve as the original attribution. |
| Frànçois & The Atlas Mountains, *Solide Mirage*, 2017 standard release | Jérémy Landes documents the commissioned type family. The physical sleeve photographed in Tatiana Defraine's art-school portfolio shows abstract artwork. Published sources describe type use in the album leaflet. The evidence does not establish the exact face or variant of a front-cover title for the digital release. |
| Various Artists, *After Russia*, 2023, Apple Music 1661771305 | The foundry describes Loos modified by Tuman alongside Nib and Nieuk in the cover and website. That collective credit leaves the front-cover roles and variants unresolved. No artwork processing grant was located. |
| YACHT, *New Release*, 2024, Apple Music 1757663183 | The band describes a hand-drawn red album title over yellow lettering set in ITC Machine. Tile Spacer Mono is credited to the song titles. The front therefore has two distinct title treatments. The artist's release page identifies the artwork as all rights reserved. The case stays outside the visual corpus. |
| Silampukau, *Dosa, Kota, & Kenangan*, original 2015 cover | A published cover study interviewed illustrator Redi Murti and reports Talbot Type's Kessel 105 Bold for the album title and custom lettering for the band logo. Talbot Type lists Bold as a distinct variant. The original CD preceded the 2022 Portside LP. The journal's CC BY-SA notice does not establish a separate grant for the cover, and the catalog does not contain Kessel 105. |
| HoliznaCC0, *Power Pop!* | The artist dedicates the recordings to the public domain. Bandcamp documents that the album footer reports the license shared by its tracks. The footer therefore supplies no separate cover grant. No independently documented lettering was located. |
| Nokiaa, *Illusions*, 2023, Apple Music 1675998386 | Dinamo credits Gaisyr Mono on the sleeve and the label names designer Parissa Charghi. No source assigns the face to a specific title role. The label's release page lists all rights reserved. |
| Behind the Covers Album Cover Design Index | The publisher counts 504 cover stories as of December 10, 2026 and offers a machine-readable aggregate of designer, photographer and decade counts. The aggregate has no role-specific source-font labels or image grants. The site describes its image use as editorial. |

[Primary Foundry](https://primary-foundry.com/typefaces/technodelic/) ·
[Original ALFA LP](https://musicbrainz.org/release/4be34c39-f561-45b8-9110-25a8a1788944) ·
[Landes interview](https://www.maison-tangible.fr/archives/2017/4/13/interview-timbree-13-jeremy-landes-nones) ·
[Defraine portfolio](https://www.ebabx.fr/sites/default/files/fichiers/page/2019-01/Plaquette_EBABX_18_19_FR_web.pdf#page=9) ·
[Solide Mirage leaflet typography](https://www.itsnicethat.com/articles/velvetyne-type-foundry-graphic-design-060317) ·
[After Russia foundry credit](https://type.today/en/journal/afterrussia) ·
[After Russia edition](https://music.apple.com/us/album/after-russia/1661771305) ·
[YACHT's artwork and type credits](https://yacht.substack.com/p/announcing-new-release) ·
[YACHT's release rights](https://yacht.bandcamp.com/album/new-release) ·
[YACHT's digital edition](https://music.apple.com/us/album/new-release/1757663183) ·
[Silampukau cover study and typography analysis](https://journal3.um.ac.id/index.php/fs/article/download/2996/2478/7360#page=8) ·
[Talbot Type variant list](https://www.talbottype.co.uk/typefaces/kessel-105/) ·
[Silampukau release history](https://synchronizeradio.com/baca/album-debut-silampukau-dosa-kota-kenangan-dirilis-dalam-format-piringan-hitam) ·
[Power Pop! release](https://holiznacc0.bandcamp.com/album/power-pop) ·
[Bandcamp track licensing](https://get.bandcamp.help/en/articles/15263459-how-do-i-change-the-license-on-my-music) ·
[Dinamo sleeve credit](https://abcdinamo.com/newsletter/the-dinamo-update-18) ·
[*Illusions* label release](https://plygrndmusic.bandcamp.com/album/illusions) ·
[*Illusions* digital edition](https://music.apple.com/us/album/illusions/1675998386) ·
[Album Cover Design Index](https://www.behindthecovers.com/research/album-cover-design-index)

### External benchmark candidates

| Source | Evidence available | Qualification result |
| --- | --- | --- |
| CoverDB | The research group documents 6,000 images acquired via Amazon, with text-region boxes, artist names, and album titles. | The published schema has no source-face or typography-role labels. No separate cover-processing grant was located. |
| Choi and Hyun's typeface pairing study | The authors report 22,897 font-use cases across multiple media collected from Fonts In Use. The inspected supplement describes typeface morphology using one name and three axes per row. | The article carries CC BY-NC-ND 4.0. The inspected supplement supplies no album edition, role, or artwork grant. The study does not establish reusable access to its source archive. |
| MuMu | The publisher documents 31,471 albums with genre and review metadata, MusicBrainz mappings, and cover URLs. | It has no typography labels. The publisher withholds images over copyright. |
| Music4All A+A | The paper documents 19,511 albums with release metadata, tags, and cover URLs. | The JSON dataset's license does not establish per-cover permission. The documented schema has no face or role labels. |
| Florence Fu's audit of Laini Abernathy's covers | The Letterform Archive documents Broadway and Futura Black on Joseph Jarman's *Song For…*. The People's Graphic Design Archive assigns Broadway to the album title and distinguishes two artist-name treatments. The University of Chicago lists the Delmark 1967 DS-410 jacket. | This is a role-specific documentary lead. The two archive articles share a source lineage, the historical face has no catalog identity, and a separate image grant has not been established. |

[MuMu dataset](https://www.upf.edu/en/web/mtg/mumu) ·
[Music4All A+A schema](https://arxiv.org/html/2509.14891v1#S3) ·
[Music4All A+A release license](https://zenodo.org/records/17400116) ·
[CoverDB specification](https://dag.cvc.uab.es/dataset/cd-covers/) ·
[Typeface pairing study and supplements](https://pmc.ncbi.nlm.nih.gov/articles/PMC11681221/) ·
[Letterform Archive cover analysis](https://letterformarchive.org/news/laini-sylvia-abernathy/) ·
[People's Graphic Design Archive title scope](https://peoplesgdarchive.org/item/12996/joseph-jarman-s-song-for-album-coverandnbsp) ·
[University of Chicago exhibition checklist](https://www.lib.uchicago.edu/media/documents/exrad-checklist.pdf#page=8) ·
[Letterform Archive rights policy](https://letterformarchive.org/image-rights-reproduction/)

### Wikimedia structured typeface metadata

Wikidata's [typeface property P2739](https://www.wikidata.org/wiki/Property:P2739)
can name a face directly or qualify a specific image or inscription. The
[structured records are CC0](https://www.wikidata.org/wiki/Wikidata:Licensing).
A statement could supply a lead for documentary review. The linked cover's
license, the exact release, the title role, and the cited source still
require their own evidence.

A bounded public [Wikidata query](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service)
checked subjects declared as album covers (Q1333350) by instance or creative
work form. It searched direct P2739 statements and P2739 qualifiers on
image and inscription statements. The endpoint returned HTTP 200 with no
rows in this scope.

The [Wikibase read API](https://www.mediawiki.org/wiki/Wikibase/API)
also resolved all 100 exact file names in the locked corpus to Commons
MediaInfo entities. Every entity had a structured licensing statement.
Across these records there were zero P2739 statements, qualifiers, or
reference snaks. This is a result for the inspected snapshot and fields.
No labels or claims were added. The authenticated
[Commons SPARQL service](https://commons.wikimedia.org/wiki/Commons:SPARQL_query_service/en)
was outside this check.

### Typeface evidence embedded in original production files

The CC0 booklet for Kimiko Ishizaka's *Open Goldberg Variations* includes
live text on its front page. The PDF font resource identifies
`ILOLTY+GillSansMT-Bold`. The title span `Open Goldberg Variations` and
the two display lines beneath it all use that resource. The booklet
credits graphic design to Jeffrey A. McGuire. Microsoft lists Gill Sans
MT Bold as a distinct variant. The 4,201-face recognition catalog contains
no Gill Sans MT face. The artwork license supplies no font distribution grant.

The 1,500-pixel Commons JPEG uses the same composition as the producer's
published 700-pixel album image. The two raster covers match to within
1.3–1.7 levels of mean channel error on an 8-bit scale after resizing.
That artwork differs from the booklet front. The horizontal album title
has similar lettering in both, but the PDF's font resource is direct
evidence only for the booklet. Neither image was added to the locked
100-cover set, and the two designs belong to one release group.

[Pinned booklet and license](https://commons.wikimedia.org/w/index.php?title=File:Kimiko_Ishizaka_-_J.S._Bach-_-Open-_Goldberg_Variations,_BWV_988_(Piano)_-_open-goldberg-variations-booklet.pdf&oldid=1030728051) ·
[Pinned digital artwork and license](https://commons.wikimedia.org/w/index.php?title=File:Cover_of_the_Open_Goldberg_Variations.jpg&oldid=1126033418) ·
[Producer's digital art](https://github.com/robertDouglass/opengoldbergvariations.org/blob/31c6c42b730570931d97faf96c2ef5643e1934eb/static/images/open-goldberg-variations-album-cover-700x700.jpg) ·
[Microsoft variant record](https://learn.microsoft.com/en-us/typography/font-list/gill-sans-mt)

Cover Art Archive lists the same primary front image SHA-1 for the
32-track OGV001 digital edition and the two-CD OGV001 edition. In a local
resolver check, those MusicBrainz IDs produced separate profiles. A request
using both as corroborating release references returned no profile in either
order. The Archive listing did not supply a separate cover license, and its
primary image hash differs from the rights-qualified Commons file above.
This check used metadata only.
[Digital edition cover listing](https://coverartarchive.org/release/3c53507c-8a62-4c00-933f-d5bfda475b02) ·
[Two-CD edition cover listing](https://coverartarchive.org/release/d86d3987-6d1d-42cb-9c1c-bbc0ac51f7db)

This run used existing source records. The 100-cover aggregate is a
convenience cohort with substantial Sain concentration. The remaining
inventory can support repeatable rights screening and input locking in
batches. Running the recognizer on that inventory would increase image
coverage. It would not create independent typeface labels, equivalent
production coverage, or perceptual-fidelity evidence.
