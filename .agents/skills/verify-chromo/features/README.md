# Chromo verification map

Follow [the skill](../SKILL.md) for launch, isolation, evidence, and teardown. The default baseline uses the local guest build, generated media, and a fresh browser context. Use the mapped user entry point and retain a trace with the action and its result. Report blocked entries with the attempted command and missing precondition.

The commands below select scenarios in the existing Playwright suite. Add the applicable projects and evidence arguments from the skill. API and preview access checks use the Pages commands in the skill.

- [Demo playback](demo-playback.md) covers transport, seeking, and recording choices.
- [Timed lyric import](timed-lyrics.md) covers TTML upload and word timing.
- [Local recordings](local-recordings.md) covers reopening recordings and retaining different lyrics per recording.
- [Playlist export](playlist-export.md) covers export import, row order, and pairing local files.
