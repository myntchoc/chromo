# Local recordings

A listener can open local audio and revisit recordings with their own lyrics and timing offsets in the same tab.

## Sub-features

- `recording-open` opens a file through the local audio form.
- `recording-reopen` revisits a recording with its previous lyric edition and offset.
- `recording-remove` removes the recording from the tab.

## How to get to it (user POV)

- From **Import playlist**, choose **Play local audio**.
- From **Library**, use **Add local audio** or reopen a recording under **Local recordings**.
- From the player, use **Lyrics source** and **Choose another recording** to switch.

## Driving it with Playwright

Preconditions: the spec supplies generated WAV and LRC files. Keep the browser tab open.

- Run `npm run test:browser -- tests/browser/chromo.pw.ts -g 'Library reopens local recordings with their own lyrics and timing offset$'`.
- Use **Open player**, upload lyrics through **Lyrics source**, and apply **+100 ms**. Open a second local recording, then use **Choose another recording** to revisit the first. The offset is still 100 ms and the second recording still shows **No local lyrics** in Library.
- Remove the first recording from **Local recordings**. Its old player link leads to **Recording unavailable** and the second recording remains listed.

## Gotchas

- Local recordings and their choices are tab-scoped. A page reload clears them.
