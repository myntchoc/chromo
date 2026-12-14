# Timed lyric import

A listener can attach a TTML file to a recording and read its word and line cues while seeking.

## Sub-features

- `ttml-import` selects an uploaded TTML edition.
- `ttml-seek` renders word and line timing at distinct positions.

## How to get to it (user POV)

- Open the player and choose **Lyrics source**, then **Import lyrics**.

## Driving it with Playwright

Preconditions: the demo recording is loaded. The test supplies its own TTML fixture.

- Run `npm run test:browser -- tests/browser/chromo.pw.ts -g 'imported TTML preserves word and line timing with implicit paragraph starts'`.
- Upload the fixture through **Import lyrics**. Return to **Lyrics source** and confirm **Imported lyrics** is available with the **Mixed timing** description. Return to the player and seek through the fixture cues. The active line changes and the active word fills only where the file supplies word timing.

## Gotchas

- Use the spec's fixture duration and cue times. An unrelated lyric file cannot establish timing correctness.
