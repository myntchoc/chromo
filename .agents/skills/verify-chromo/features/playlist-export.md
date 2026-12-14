# Playlist export

A listener can import a Chromo export, preserve the source row order, and pair listed rows with local recordings.

## Sub-features

- `export-import` opens a JSON export and displays its summary in Studio.
- `export-pair` pairs local audio with distinct list positions and preserves each position's lyric choice.

## How to get to it (user POV)

- From **Import playlist**, choose **Use export file**. On the result, choose **Open library**.
- From a listed Library row, choose **Use local audio**. Select an audio file, confirm that it is the same recording, and choose **Open player**.

## Driving it with Playwright

Preconditions: the spec supplies the export, generated WAV files and local lyrics. Use a fresh guest browser context.

- Run `npm run test:browser -- tests/browser/chromo.pw.ts -g 'a playlist export preserves duplicate positions and matches lyrics to the paired file$'`.
- Submit the export. **Import complete** reports four entries and preserves the duplicate, unavailable, and unsupported positions. **Open library** shows the same order, with local audio pairing only where applicable.
- Pair positions 1 and 3. Upload lyrics for position 1, then move between the two recordings and revisit Library. The first entry retains its pinned lyrics and the second retains its separate state. A conflicting ISRC shows a mismatch message.

## Gotchas

- The guest journey also checks invalid playlist links and the access prompt. Live provider consent needs a separate isolated account test.
