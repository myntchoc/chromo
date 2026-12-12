import submarine from "../../typography/knowledge/the-marias-submarine-2024-youtube-music.json";
import type { ImportedLibrary } from "./StudioViews";

const presentations = [{
  reference: submarine.release.references[0],
  title: submarine.release.title,
  // Ordered recording IDs corroborated by the public playlist import.
  recordings: [
    "AG_Yk-aPoPc", "-4sgxcdqCpQ", "_dDh0ebqp14", "Kp9g2_SoRHU", "5Y3rAfAafcQ", "MXxdiltmWOM", "thB6wpwJYEk",
    "_T6a7T9HSp0", "rsmtdQNStrc", "RXA6FvsVgc8", "oodQMZLjoBU", "Abumq7iWeWE", "E9pLQF6-ViM", "ZUDBd-md0VE",
  ],
  palette: {
    url: "https://coverartarchive.org/release/15e32d00-a602-4513-b46f-37c940270636/38700518243.jpg",
    sha1: "a8e88b358b0c3adb4fc92195c232854b7eff028b",
    credit: "Cover Art Archive",
    source: "https://musicbrainz.org/release/15e32d00-a602-4513-b46f-37c940270636/cover-art",
  },
  typography: {
    family: "Oxanium",
    source: "https://www.themarias.us/submarine-2",
    sourceLabel: "Artist’s album website heading",
    licenseUrl: "/licenses/oxanium.txt",
  },
}] as const;

export function reviewedAlbumPresentation(library: ImportedLibrary | null) {
  if (library?.via !== "service") return;
  const { origin, entries } = library.playlist;
  if (origin?.provider !== "youtube") return;
  return presentations.find(({ reference, recordings }) =>
    reference?.provider === origin.provider && reference.id === origin.id && recordings.length === entries.length &&
    entries.every((entry, index) => entry.source === "youtube" && entry.id === recordings[index]));
}
