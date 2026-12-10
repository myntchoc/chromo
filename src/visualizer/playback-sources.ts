import type { Preferences } from "../../shared/contracts";
import { demoSources } from "./demo";
import type { PlaybackTrack } from "./playback";
import type { SourceOptions } from "./source-options";
import { canUseLyrics, type LyricCandidate, selectLyrics } from "./sources";

export function resolvePlaybackSources(
  track: PlaybackTrack,
  { embedded, imported, pin }: SourceOptions,
  preferences: Preferences,
  remote: readonly LyricCandidate[] = [],
) {
  const bundled = track.kind === "demo" ? demoSources(track) : [];
  const disabled = preferences.disabledLyricProviders;
  const candidates = [...bundled, ...(imported ? [imported] : []), ...(embedded ? [embedded] : []), ...remote]
    .filter((candidate) => canUseLyrics(candidate, track.id, disabled));
  return {
    candidates,
    automatic: selectLyrics({ candidates, playbackAssetId: track.id, preferences }),
    pinned: candidates.find(({ id }) => id === pin),
    bundledPinDisabled: bundled.some(({ id, provider }) => id === pin && disabled.some((entry) => entry === provider)),
  };
}
