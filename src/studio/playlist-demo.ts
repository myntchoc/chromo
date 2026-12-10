import { demoTracks } from "../visualizer/demo";

type DemoPlaylistEntry =
  | { kind: "available"; track: (typeof demoTracks)[number] }
  | { kind: "unavailable"; track: { id: string; title: string; theme: "blue-hour" } };

export const demoPlaylist = demoTracks.flatMap<DemoPlaylistEntry>((track) => track.id === "signal"
  ? [
      { kind: "available", track },
      { kind: "unavailable", track: { id: "night-drive", title: "Night Drive", theme: "blue-hour" } },
      { kind: "available", track: demoTracks[0] },
    ]
  : [{ kind: "available", track }]);
