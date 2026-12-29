# Asset release scope

The [MIT License](../LICENSE) covers the checked-in source code and documentation, including the code that renders the mascot. The mascot design and artwork are proprietary. See the [artwork notice](../public/licenses/chromo-mascot.txt).

[PR #8](https://github.com/myntchoc/chromo/pull/8) records approval to ship the 16, 32 and 64 pixel versions in [Chromo’s favicon](../public/favicon.ico) on the production site. This approval grants no general reuse rights. For an independent distribution, replace the icon or remove it and its link in [index.html](../index.html) unless you have permission. Keep all other mascot artwork, original design files, Figma exports, audio and external visual references in private storage.

Before adding an asset for release, record its source, rights holder, and license or written permission. Include required attribution and third-party notices with the asset. Use a separate, clearly marked license for any approved asset whose terms differ from the project license.

For a local-only Figma preview, the Vite development server can load private exports from the ignored `local-design/` directory. It looks for `cover-blue-hour.png`, `cover-paper-sun.png`, `cover-afterimage.png`, `chromo-icon-40.svg`, `chromo-hero-460.svg`, `chromo-{compact-96,docked-54}.svg` for runtime colors and motion, and `chromo-{compact-96,docked-54}-{blue-hour,paper-sun,afterimage}.svg` for static fallbacks. Fullscreen uses the optional `cover-fullscreen-{blue-hour,paper-sun}.svg` motifs and `chromo-expand-20.svg` icon. The optional `chromo-favicon-24.svg` and `chromo-{searching,adapting,importing,word-found,line-found,missing,error}.svg` exports supply browser tab and status artwork. The playback variants use the geometry and album fill roles in the mascot handoff. The mobile player and its theme inspector can also load the optional `chromo-nav-library.svg` and `chromo-nav-settings.svg` exports. Public builds use CSS-generated cover placeholders, retain text navigation, and omit private character exports.

Playlist import uses the optional `chromo-import-link.svg` beside the URL field.
The Album Theme Inspector uses the optional `chromo-inspector-close.svg` for the theme override dialog.

DM Sans, Instrument Serif, Archivo Black, and Noto Sans are distributed under the SIL Open Font License 1.1. The bundled notices are in [public/licenses](../public/licenses). Demo audio and lyric fixtures are original and generated locally from the checked-in source.

The reading stack also includes [Noto Sans Arabic](https://fontsource.org/fonts/noto-sans-arabic) by the Noto Project Authors and [Noto Sans JP](https://fontsource.org/fonts/noto-sans-jp) by Google Inc. Chromo serves the regular weights from the pinned Fontsource packages and loads the Japanese stylesheet for Japanese language tags or untagged text containing kana. Han characters alone do not trigger that fallback. The original OFL notices are [Noto Sans Arabic](../public/licenses/noto-sans-arabic.txt) and [Noto Sans JP](../public/licenses/noto-sans-jp.txt).

The local-only `chromo-source-radio.svg`, `chromo-source-radio-selected.svg`, and `chromo-source-close.svg` exports provide the Lyrics Source sheet's Figma control artwork. Public builds use native radios and a text close button.

The local-only `chromo-import-check.svg` and `chromo-import-unavailable.svg` exports provide the Import Summary status icons. The status text is included in every build.

The local-only `chromo-setting-switch-on.svg` and `chromo-setting-switch-off.svg` exports provide the Settings switch artwork. The published build draws the switches with CSS, and forced colors uses native checkbox styling.

The [duet TTML sample](../public/examples/duet.ttml) contains original fictional lyric text and is included under the repository's MIT license.

The white Spotify mark in `public/marks/spotify-white.png` comes unchanged from Spotify's official full-logo download and is used only to attribute Spotify-supplied metadata. Spotify retains its rights. The mark is governed by the [Spotify design and branding guidelines](https://developer.spotify.com/documentation/design), separately from Chromo's MIT license.

Cover lettering recognition uses [tesseract-wasm](https://github.com/robertknight/tesseract-wasm/tree/v0.11.0) and the [English integerized Tesseract model](https://github.com/naptha/tessdata/blob/gh-pages/README.md). The packages are pinned in the lockfile. The browser loads the engine and model from Chromo when it starts analyzing a readable cover. When canonical typography is unavailable, the player compares clear album or artist lettering against bundled faces and a bounded selection of active catalog faces approved for both analysis and web delivery. It labels close matches as approximations. When the lettering or its typeface is uncertain, the title uses the neutral reading style while the artwork continues to shape the theme. Local cover pixels stay on the device. The OCR runtime notices are in [cover-ocr.txt](../public/licenses/cover-ocr.txt).

Chromo reads embedded covers and lyric tags with the pinned [music-metadata parser](https://github.com/Borewit/music-metadata). The worker reads the selected file in the browser. Its hosted response disallows network connections. Runtime license notices are in [embedded-media.txt](../public/licenses/embedded-media.txt).

Chromo-hosted album cover delivery uses the release manifest imported by `scripts/typography.ts`. An optional `cover` entry requires the exact edition `artworkHash`, the approved PNG rendition's `hash` and relative `file`, the HTTPS `source`, `rightsHolder`, `license`, and explicit `display: true` and `analyzePalette: true` permissions. Use the approved rendition's SHA-256 as `hash`. Delivery is limited to PNGs up to 4 MiB and 2048 pixels per side. Remove the entry and reimport the manifest to withdraw delivery for that edition. Keep approved artwork files outside the repository.

Imported YouTube recordings can use an independently licensed cover without a Chromo release manifest. A publisher-supplied album link identifies the exact MusicBrainz release. Chromo also checks the selected video’s title and runtime against the release track list before applying its cover, palette or typography. A cataloged front image can match a CC0 original from Internet Archive or a CC0 or credited CC BY 4.0 original from Wikimedia Commons. The comparison can ignore JPEG EXIF fields that do not affect the decoded picture. Orientation and color profiles remain part of the image identity. Alternate and non-front files cannot establish a match.

The browser fetches the licensed original directly and uses Canvas to generate the theme. The worker verifies the original again, analyzes it from a temporary file, and removes the file after processing. The existing queue retains source metadata, hashes and derived results. Curated typography and benchmark inputs use their existing paths. A classifier result is a visual inference and can abstain. It cannot establish a verified original typeface attribution.

The metadata lookup uses the existing MusicBrainz rate gate. Configure `TYPOGRAPHY_MUSICBRAINZ_ACCESS` as `noncommercial` for qualifying use or `commercial-approved` when covered by a commercial plan, and set `TYPOGRAPHY_MUSICBRAINZ_CONTACT` to the project's public HTTPS contact URL. [MusicBrainz API terms and rate limits](https://musicbrainz.org/doc/MusicBrainz_API) · [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)

[Limusic at 749c036](https://github.com/SimoHypers/limusic/commit/749c036d7f88514144c26ecf492a42c42b7e47a1) informed the release-level lookup and reactive palette design. Chromo uses its own providers, extractor and player.
