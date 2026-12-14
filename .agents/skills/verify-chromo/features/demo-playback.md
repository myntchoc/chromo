# Demo playback

The guest demo plays generated audio with timed lyrics and keeps the choices made for each recording.

## Sub-features

- `demo-transport` plays, pauses, changes speed, and seeks with the keyboard.
- `demo-choices` changes a lyric source and offset, switches tracks, and revisits the original track.

## How to get to it (user POV)

- Open Studio and choose **Try demo** to open **Porch Light**.
- Choose **Next demo track** to cycle recordings or choose **Porch Light** from **Library**.

## Driving it with Playwright

Preconditions: use the guest build and a fresh browser context.

- Run `npm run test:browser -- tests/browser/chromo.pw.ts -g 'demo playback follows the media clock and preserves per-track choices$'`.
- From **Try demo**, choose **Play**, then **Pause**. An active word appears and the media time advances before pausing. Set **Speed** to 1.5 and use End and Home on **Playback position**. The position reaches 16 seconds and returns to zero.
- In **Lyrics source**, choose **Chromo demo line edition** and add **+100 ms** under **Timing offset**. Cycle through the demo tracks and reopen **Porch Light**. The source and offset are retained. **Library** shows the pinned source. Disabling the edition in **Settings** marks that pin disabled and playback uses the word-timed source.

## Gotchas

- Allow the generated media to load before asserting playback. The opening heading proves that the guest route loaded, while the media and lyric assertions prove playback.
- This scenario exercises tab-local choices with generated demo audio.
