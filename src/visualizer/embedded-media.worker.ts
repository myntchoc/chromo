import { LyricsContentType, parseBlob, selectCover, TimestampFormat } from "music-metadata";
import { validArtwork } from "./artwork-file";
import { boundedLyricText, type EmbeddedLyricTag } from "./embedded-lyrics";

const lyricFields = new Set(["uslt", "ult", "lyrics", "unsyncedlyrics", "©lyr", "wm/lyrics", "wm/lyrics_synchronised"]);

function fieldText(value: string | undefined) {
  return value?.replace(/[\r\n\t]+/g, " ").trim().slice(0, 300) || undefined;
}

async function embeddedMedia(audio: File, skipCover: boolean) {
  const { common, native } = await parseBlob(audio, {
    duration: false,
    skipCovers: skipCover,
    maxMemoryAllocation: 20 * 1024 * 1024,
    maxMetadataEntries: 1_024,
  });
  const cover = selectCover(common.picture?.filter(({ format, data }) => validArtwork(format, data.byteLength)));
  const lyrics: EmbeddedLyricTag[] = [];
  for (const tag of Object.values(native).flat()) {
    if (!lyricFields.has(tag.id.toLowerCase())) continue;
    const value: unknown = tag.value;
    const text = typeof value === "object" && value !== null && "text" in value ? value.text : value;
    if (typeof text === "string" && text.trim() && boundedLyricText(text)) lyrics.push({ kind: "text", text });
    if (lyrics.length >= 8) break;
  }
  for (const tag of common.lyrics ?? []) {
    if (lyrics.length >= 8) break;
    if (!tag.text && tag.contentType === LyricsContentType.lyrics && tag.syncText.length &&
      boundedLyricText(tag.syncText.map(({ text }) => text).join(""))) {
      lyrics.push({ kind: "sylt", milliseconds: tag.timeStampFormat === TimestampFormat.milliseconds, segments: tag.syncText });
    }
  }
  return {
    cover: cover && new File([new Uint8Array(cover.data)], "Embedded cover", { type: cover.format }),
    details: { title: fieldText(common.title), artist: fieldText(common.getArtist()), album: fieldText(common.album) },
    lyrics,
    isrcs: common.isrcs,
  };
}

self.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
  if (!data || typeof data !== "object" || !("file" in data) || !(data.file instanceof File)) return;
  void embeddedMedia(data.file, "skipCover" in data && data.skipCover === true).then(
    (media) => self.postMessage(media),
    () => self.postMessage(null),
  );
});
