export const onlineLyricProviders = { lrclib: "LRCLIB", unison: "Unison" } as const;
export type OnlineLyricProvider = keyof typeof onlineLyricProviders;

export const unconfiguredLyricProviders = [
  "LyricsPlus", "Lrc.Red", "Limusic Lyrics", "YouTube Music", "NetEase Cloud Music",
  "QQ Music", "Kugou", "Musixmatch", "LyricFind",
] as const;
