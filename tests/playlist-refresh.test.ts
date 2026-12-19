import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { maxLivePlaylistEntries, type PlaylistEntry } from "../shared/playlists";
import { checkRefreshedPlaylist, type ImportedLibrary } from "../src/studio/StudioViews";

// The proof in docs/verification/chromo.md partitions the input by exactly these
// observations. Any new observation requires revisiting the partition.
test("the refresh proof covers the production decision body", () => {
  const source = readFileSync("src/studio/StudioViews.tsx", "utf8");
  const decision = source.match(/export function checkRefreshedPlaylist\([^)]*\) \{([\s\S]*?)\n\}/)?.[1];
  expect(decision?.trim()).toBe(`if (result.completion === "complete") return;
  const wouldLoseCompleteEntries = previous.completion === "complete" && result.playlist.entries.length < previous.playlist.entries.length;
  if (result.reachedImportLimit && !wouldLoseCompleteEntries) return;
  throw new Error(result.warning ?? "The service only returned part of the playlist.");`);
});

const entry: PlaylistEntry = { source: "apple", id: "123", availability: "listed", title: "Duplicate" };
const states = ["complete", "partial"] as const;
function library(completion: ImportedLibrary["completion"], length: number): ImportedLibrary {
  return { completion, via: "service", playlist: { title: "Playlist", entries: Array(length).fill(entry) } };
}

test("a1bd277c: a cap permits replacement unless it loses entries from a complete list", () => {
  const sizes = [0, 1, 19, 20, 21, 4999, 5000, maxLivePlaylistEntries - 1, maxLivePlaylistEntries];
  for (const before of states) for (const after of states) {
    for (const oldSize of sizes) for (const size of sizes) {
      const previous = library(before, oldSize);
      const result = library(after, size);
      for (const reachedImportLimit of [undefined, true] as const) {
        for (const warning of [undefined, "", "Provider failed"]) {
          const check = () => checkRefreshedPlaylist({ ...result, reachedImportLimit, warning }, previous);
          const reject = after === "partial" && (!reachedImportLimit || (before === "complete" && oldSize > size));
          if (reject) expect(check).toThrow(new Error(warning ?? "The service only returned part of the playlist."));
          else expect(check()).toBeUndefined();
        }
      }
    }
  }
});
