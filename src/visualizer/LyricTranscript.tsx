import { memo } from "react";
import { lineText, lyricLaneKey, type Lyrics, vocalLinesByLane } from "../../shared/lyric-timeline";
import { lyricLanguage, needsReadingFontForText } from "./lyric-layout";
import { lyricLaneLabels } from "./LyricStage";

export const LyricTranscript = memo(function LyricTranscript({ lyrics, readingFont, partLabel = "Voice" }: {
  lyrics: Extract<Lyrics, { kind: "timed" }>;
  readingFont: boolean;
  partLabel?: "Part" | "Voice";
}) {
  const foreground = vocalLinesByLane(lyrics.lines).flatMap(([line]) => line && line.lane?.kind !== "background" ? [line] : []);
  const vocalLabels = new Map(foreground.length > 1 ? foreground.map((line, index) => [lyricLaneKey(line), `${partLabel} ${index + 1}`]) : []);
  return <details className="demo-transcript">
    <summary>Read lyrics</summary>
    {[...(lyrics.untimedTranscript ?? lyrics.lines), ...(lyrics.untimedAnnotations ?? [])].map((line) => {
      const kind = line.lane?.kind;
      const label = kind && kind !== "vocal" ? lyricLaneLabels[kind] : vocalLabels.get(lyricLaneKey(line));
      const text = "kind" in line ? lineText(line) : line.text;
      return <p key={line.id} dir="auto" lang={lyricLanguage(text, line.language)}
        data-reading-role={kind ?? "vocal"} data-lyric-font={readingFont || needsReadingFontForText(text) ? "reading" : undefined}>
        {label && <small className="lyric-lane-label" dir="ltr" lang="en">{label}</small>}
        {text}
      </p>;
    })}
  </details>;
});
