import type { DemoTrack } from "./demo";
import type { EmbeddedMedia } from "./embedded-media";

export type LocalTrack = {
  kind: "local";
  id: string;
  file: File;
  artwork?: File;
  embeddedMedia?: EmbeddedMedia | null;
  title: string;
  artist: string;
  album: string;
  isrc?: string;
  theme: "blue-hour";
};

export type PlaybackTrack = DemoTrack | LocalTrack;
