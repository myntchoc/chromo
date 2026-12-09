# Figma implementation

Chromo uses the Living Sleeve frames in the supplied Figma design. Open the relevant page in the design and search for the frame name below. The node IDs identify the frames within that file.

## Components

| Figma component | Implementation |
| --- | --- |
| Product header | [Studio navigation](../src/studio/Studio.tsx) and [responsive header styles](../src/studio/studio.css) |
| Studio home | [StudioHome](../src/studio/StudioViews.tsx) maps the import and demo actions, the optional hero artwork and the three playable demo albums. |
| Album-responsive stage and lyric viewport | [Player](../src/visualizer/Player.tsx), [LyricStage](../src/visualizer/LyricStage.tsx), and [player styles](../src/visualizer/player.css) |
| Track and album rail, Transport dock | [Player](../src/visualizer/Player.tsx) uses the same audio clock for the transport, active word, and current lyric. The rail sits above the lyrics on smaller screens. |
| Lyrics source sheet | [SourcePanel](../src/visualizer/SourcePanel.tsx) renders actual per-recording matches and search states with native radio selection and a scrollable dialog. |
| Playlist import | [ImportPlaylist](../src/studio/StudioViews.tsx) uses the entry, progress, access, and invalid-link frames. The same form retains the URL for corrections and keeps the export and local audio controls available. |
| Playlist import summary | [ImportSummary](../src/studio/StudioViews.tsx) uses the status cards from the desktop (`5:1027`) and mobile (`6:818`) frames. Each card reports the actual outcome. Listed means the metadata is in Library. Playback depends on access to the recording. |
| Playlist / Library | [PlaylistLibrary](../src/studio/StudioViews.tsx) shows lyric timing from the current source settings and identifies pinned sources and unavailable entries. |
| Settings | [Settings](../src/studio/Settings.tsx) pairs the Lyrics and Appearance and data cards on desktop and stacks them on smaller screens. Keyboard and touch use explicit reorder buttons. Native checkboxes preserve state and keyboard behavior under the design switches. |
| Album Theme Inspector | [AlbumThemeInspector](../src/visualizer/AlbumThemeInspector.tsx) shows artwork, type, and colors. Demo previews are independent of the saved recording theme. |
| Fullscreen lyrics and controls | [Fullscreen styles](../src/visualizer/fullscreen.css) and [fullscreen controls](../src/visualizer/fullscreen.ts) preserve the player clock and support a lyrics-only view. |
| Chromo artwork | [Artwork](../src/visualizer/Artwork.tsx) locates optional local exports. [MascotRig](../src/visualizer/MascotRig.tsx) maps the approved geometry to album palette roles and the bass, mids, and treble bands. |

## Theme tokens

| Figma role | Runtime token or source |
| --- | --- |
| Product surface, raised surface, text, muted text, accent, border | `--studio`, `--raised`, `--cream`, `--muted`, `--green`, `--studio-border` |
| Album background, text, secondary lyric, active lyric, divider | `--sleeve`, `--ink`, `--lyric-muted`, `--lyric-accent`, `--crease` |
| Active-word block and its foreground | `--lyric-badge`, `--badge-ink` |
| Display type and script fallback | [Album font registry](../src/visualizer/album-fonts.ts) supplies Instrument Serif Italic, Instrument Serif, and Archivo Black for the three demos. The player and transcript use Noto reading fonts and system fallbacks for wider script coverage. |
| Chromo body, face, shade, stripe, eye, outline | [Preset and artwork-derived palettes](../src/visualizer/palette.ts) provide the six fill roles. |

Local cover analysis supplies colors through the same album roles. There is a separate high-contrast stage, and the current media time controls lyric emphasis. Private illustrations and cover exports are available in the local design preview as described in the [asset policy](ASSETS.md). The credential-free build uses generated cover placeholders and text navigation.

## Studio home comparison

The live desktop (`5:585`) and phone (`6:527`) home frames were inspected in Chrome on 2026-12-09. The 80 px desktop header and two-column composition match. At 1440 px, the local 617 px hero panel starts at y 112 compared with about y 111 in Figma. At 390 px, the local 350 × 280 px hero starts at y 291 compared with about y 293 in Figma. The local preview uses the updated chameleon export and shows all three playable demo albums at every width.

Chromium and WebKit checked the private-asset layout at 1440, 768, 390, and 320 px. The full hero fits within each viewport without horizontal overflow. Earlier keyboard checks opened all three demos. The credential-free build omits the hero panel so the demo links remain visible at 320 × 640.

## Now Playing comparison

The local design preview was captured on the Blue Hour demo at 6.25 seconds with motion disabled. Chromo uses the original *Porch Light* demo recording, lyric text, and timing. The Figma frames use their design sample recording and provider labels.

| Viewport | Figma frame | Observed implementation |
| --- | --- | --- |
| 1440 × 900 | `now · Now Playing` (`4:341`) | The 80 px header and stage position at x 48, y 108 match. The stage was 614 px tall compared with the 626 px frame. The transport uses a native seek bar, speed selection, and fullscreen. |
| 768 × 1024 | `tablet · Now Playing / Tablet` (`5:4202`) | The track row moves above the lyrics, followed by the album and source actions and the transport. The album background ended at y 685 compared with y 699 in Figma. The toolbar also includes speed and fullscreen. |
| 390 × 844 | `now · Now Playing` (`5:3387`) | The header is 76 px and the stage spans the viewport. Album color ended at y 634 compared with y 644 in Figma. The artist, title, and lyrics reflow to the available width. The transport group starts at the left to leave room for speed and fullscreen. |
| 320 × 640 | Narrow-screen check | The main transport remains visible above the viewport edge while the stage can scroll. The play button spans y 584–632. The browser check asserts visibility before the first playback click. |

On 2026-12-09, the live Figma desktop and mobile Now Playing frames were inspected again in Chrome and compared with the clean Pages demo at 6.4 seconds. The desktop run measured the lyric box at x 48, y 108 with a height of 613 px. The mobile lyric box ended at y 634 and the play control stayed within the 844 px viewport. The clean demo used generated artwork and text navigation. The fresh comparison covers these two frames.

The private-asset screenshots were inspected in the local preview. The checked-in browser suite exercises the credential-free build at all four widths in Chromium and WebKit. Use the [verification commands](../README.md#verification) to reproduce the behavioral checks.

The local mascot playback check uses the private compact and docked SVG exports. Chromium and WebKit rendered the compact mascot at desktop width and the docked mascot at 768, 390, and 320 px. Desktop playback changes the stripe heights and reduced motion restores their resting heights. The docked stripes stay at rest during playback. Chromium and WebKit also checked the compact and docked placements at 1440 and 390 px across all three demo themes. Both variants fit in the viewport and stayed outside the lyric text area. Body fill against the stage ranged from 3.64:1 to 4.51:1, and eye fill against the dark pupil or outline ranged from 11.96:1 to 16.20:1.

The second opt-in test verifies the seven illustrated statuses. A simulated playlist request shows importing and error, an in-progress local cover decode shows adapting, and a simulated lyric lookup shows searching and missing. Importing timed lyric files shows word found and line found. Both tests passed in Chromium and WebKit at all four widths.

With the base and status SVG exports in `local-design/`, run `CHROMO_TEST_PRIVATE_MASCOT=1 npm run test:browser -- private-mascot.pw.ts` to repeat these checks. The default browser suite skips them so CI can run without the private exports.

## Library comparison

The desktop Library frame (`5:1325`) supplies the cover and title header, timing and duration columns, album accents, and unavailable row treatment. The mobile frame (`6:1002`) drops the large cover and uses a compact list. The local preview follows those layouts at 1440 × 900 and 390 × 844. It uses seven original demo entries of 16 seconds each, including plain-text and no-lyrics examples. The demo opens the player and offers playlist import. Refresh appears for eligible service imports.

Once a standalone audio file has been opened, Library adds a Local recordings section using the existing row and button styles. The section shows each file's timing and pin status. The desktop and 320 px local previews were checked with a long recording name.

The live Library frames were rechecked in Chrome against the clean Pages build on 2026-12-09. At 390 × 844, the two primary actions sit together above the list, and all seven demo rows fit through y 828 without horizontal overflow.

## Import comparison

The entry card in the desktop frame (`5:728`) starts at x 64, y 217. The local build places it at x 64, y 218. At 390 px, the entry card starts at x 20, y 183 in both the mobile frame (`6:635`) and the local build. Both demo and export actions fit on one row there and wrap within the card at 320 px. The local design preview uses the original link and navigation icons. The credential-free build uses the text labels.

The reading frames (`5:926`, `6:755`) use a progress card. Chromo shows an indeterminate progress bar and reports the number of entries read as pages arrive. It opens the summary when the service finishes or when Chromo can report a partial result. The access (`5:1129`, `6:882`) and invalid-link (`5:1227`, `6:942`) states show the applicable access or link error. Focus returns to the invalid URL for keyboard correction.

The live entry frames were rechecked in Chrome against the clean Pages build on 2026-12-09. At 390 × 844, the provider labels fit on one row. The live and clean-build margins and entry-card positions agree within 5 px at both widths.

## Import summary comparison

The live desktop frame places the summary card at x 64, y 217 with a width of 724 px. The local build rendered it at x 64, y 218 with a width of 723 px. At 390 px, both versions placed the card at x 20, y 183 and the Open library button at x 40, y 474. Both original 20 px status icons rendered at their intended size in the local design preview. The layout also fit 768 px and 320 px. The public build uses text for the status and mobile navigation.

## Lyrics source comparison

The source selector uses the right-hand sheet and mobile bottom sheet from Figma (`5:1510`, `6:1164`, `6:1373)). The list shows the current recording's results and available lookups. The local design preview uses the original 20 px radio and close icons. The shared build retains the native radio and text close controls.

The Timing offset (`5:2505`, `6:1924`) and Import lyrics (`5:2676`, `6:2068`) actions open centered views within the same modal. At 390 px, the views share the design's 350 px width and 20 px outer margins. The timing view includes the native range input, 100 ms steps, and reset. Import names the actual recording, preserves the selected source if a replacement is invalid, and accepts local text and timed files. Returning to sources restores focus to the action that opened the view. The layouts and focus changes were checked in Chromium and WebKit at 1440, 768, 390, and 320 px.

The Choose recording frames (`5:2619`, `6:2020`) supply the centered picker and actions to keep the recording or return to sources. Chromo displays the current recording and any playable alternatives in the current demo or local collection. Paired playlists show the original entry number even when two rows have the same title. Full Library remains accessible from the picker. The options can scroll while the primary actions stay available.

## Settings comparison

The live desktop frame (`5:1991`) starts the Lyrics card at x 64, y 271. The local build places it at x 64, y 275. The mobile frame (`6:1575`) starts the card at x 20, y 229. The local build places it at x 20, y 227. Source rows use 44 px up and down buttons that retain keyboard focus. The local switch exports render at 46 × 28 px. The browser uses native checkbox styling in forced colors. The panels include the source controls and preference values available in the running app.

## Album Theme Inspector comparison

The desktop inspector frames for Blue Hour, Paper Sun, and Afterimage (`5:2116`, `5:2247`, `5:2372`) place the artwork at x 64, y 282 at 360 px square. The local inspector matches that slot and the color panel's position. The typography panel starts at x 452 compared with x 455 in the frames. The original Figma cover exports are 228 px square and are enlarged in the desktop artwork slot.

At 390 px, the local build matches the three mobile frames (`6:1667`, `6:1754`, `6:1835`) at the artwork position and the typography panel's x 20, y 337 start. The color panel begins at y 648 compared with y 646. Chromium and WebKit verified the three theme buttons fit in one row at 320 px and the type sample remains readable. The inspector also fits at 768 px.

The override frames (`5:2733`, `6:2116`) supply the dialog hierarchy, theme choices, and close icon. The native modal keeps the heading and help text in separate rows, preserves keyboard dismissal, and returns focus to the opener. Its colors follow the displayed inspector theme, while the current-theme label reports the saved setting. The public build uses a text close control. Browser tests verify that applying a theme keeps the original cover and playback position, persists across reload, and can be cleared.
