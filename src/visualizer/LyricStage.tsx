import { type CSSProperties, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { activeLineIndex, activeWordIndex, type LyricLine, type Lyrics, lineText, soundingLineIndex, vocalLinesByLane } from "../../shared/lyric-timeline";
import type { AlbumFont } from "./album-fonts";
import { type LyricDensity, lyricCueIndent, lyricDensity, lyricLanguage, lyricLift, lyricUnderline } from "./lyric-layout";
import type { ThemeRecipe } from "./palette";

const noLines: readonly LyricLine[] = [];

function cueText(line: LyricLine, activeWord: number) {
  return line.kind === "words" ? line.words.map((word, index) => (
    <span key={word.startMs} data-active={index === activeWord}>{word.text}</span>
  )) : line.text;
}

export const lyricLaneLabels = { background: "Backing vocals", translation: "Translation", romanization: "Romanization", vocal: "Vocals" };

function useLyricFit(
  paragraph: RefObject<HTMLParagraphElement | null>, text: string, density: LyricDensity, view: string,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: New cues and album/view changes require a new fit even when the measured width stays the same.
  useEffect(() => {
    const line = paragraph.current;
    if (!line || density === "reading") return;
    let frame = 0;
    let width = -1;
    let cancelled = false;
    function recompute() {
      if (cancelled || !line) return;
      line.style.removeProperty("--lyric-fit");
      const style = getComputedStyle(line);
      const size = Number.parseFloat(style.fontSize);
      const lineHeight = Number.parseFloat(style.lineHeight);
      if (!lineHeight || !size) return;
      const lines = Math.round(line.clientHeight / lineHeight);
      const goal = density === "dense" ? 3 : 2;
      const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const floor = density === "dense" ? 1.6 : 1.9;
      if (lines > goal) {
        line.style.setProperty("--lyric-fit", `${Math.max(floor, size / rootSize * Math.sqrt(goal / lines))}rem`);
      }
    }
    function schedule() {
      void document.fonts.ready.then(() => {
        if (cancelled) return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(recompute);
      });
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width !== width) {
        width = entry.contentRect.width;
        schedule();
      }
    });
    observer.observe(line);
    document.fonts.addEventListener("loadingdone", schedule);
    schedule();
    return () => {
      cancelled = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.fonts.removeEventListener("loadingdone", schedule);
      line.style.removeProperty("--lyric-fit");
    };
  }, [paragraph, text, density, view]);
}

export function LyricStage({ lyrics, positionMs, title, recordingId, recipe, font, fullscreen, reducedMotion, readingFont, chorusCueMs, empty }: {
  lyrics: Lyrics; positionMs: number; title: string; recipe: ThemeRecipe; font: AlbumFont; fullscreen: boolean; reducedMotion: boolean; readingFont: boolean;
  recordingId: string; chorusCueMs?: number;
  empty?: { artist?: string; message?: string };
}) {
  const lanes = vocalLinesByLane(lyrics.kind === "timed" ? lyrics.lines : noLines);
  const simultaneous = lanes.flatMap((lane) => {
    const index = soundingLineIndex(lane, positionMs);
    const cue = lane[index];
    return cue ? [{ lane, index, cue }] : [];
  });
  const current = simultaneous[0];
  const lines = current?.lane ?? lanes[0] ?? noLines;
  const index = current?.index ?? activeLineIndex(lines, positionMs);
  const active = current?.cue;
  const previous = lines[active ? index - 1 : index];
  const next = lines[index + 1];
  const previousText = previous ? lineText(previous) : "\u00a0";
  const nextText = next ? lineText(next) : "\u00a0";
  const text = useMemo(() => active ? lineText(active) : title, [active, title]);
  const density = useMemo(() => lyricDensity(text), [text]);
  const activeWord = active ? activeWordIndex(active, positionMs) : -1;
  const words = active?.kind === "words" ? active.words : undefined;
  const line = useRef<HTMLParagraphElement>(null);
  const reader = useRef<HTMLElement>(null);
  const isReading = density === "reading";
  const [readerFocused, setReaderFocused] = useState(false);
  const readerAccessible = isReading || readerFocused;
  const decorativeMotion = !reducedMotion && !readingFont && density === "display" && simultaneous.length < 2;
  const cueId = active?.id;
  const indent = useMemo(() => decorativeMotion && cueId ? lyricCueIndent(recipe, recordingId, cueId, index) : 0,
    [decorativeMotion, recipe, recordingId, cueId, index]);
  const chorus = decorativeMotion && simultaneous.length === 1 && recipe === "afterimage" &&
    chorusCueMs !== undefined && active?.startMs === chorusCueMs;
  const style: CSSProperties & Record<`--${string}`, string> = {
    "--lyric-lift": `${decorativeMotion ? lyricLift(recipe, density, positionMs, active, next) : 0}px`,
    "--lyric-indent": `${indent}rem`,
    "--lyric-underline": `${reducedMotion ? 0.035 : lyricUnderline(positionMs, words?.[activeWord], words?.[activeWord + 1])}em`,
  };
  useLyricFit(line, text, density, `${recipe}:${font}:${fullscreen}:${readingFont}:${lyrics.kind}:${chorus}`);

  // biome-ignore lint/correctness/useExhaustiveDependencies: An incoming cue resets the reading area's scroll position.
  useEffect(() => {
    const region = reader.current;
    if (region) region.scrollTop = 0;
  }, [index, text]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: A new phrase can have the same active word index.
  useEffect(() => {
    if (!isReading || activeWord < 0) return;
    const region = reader.current;
    const activeSpan = line.current?.querySelector('[data-active="true"]');
    if (!region || !activeSpan) return;
    const box = region.getBoundingClientRect();
    const word = activeSpan.getClientRects()[0];
    if (word && (word.top < box.top || word.bottom > box.bottom)) {
      region.scrollTop += word.top - box.top - region.clientHeight * 0.25;
    }
  }, [activeWord, isReading, index]);

  if (lyrics.kind === "plain") {
    return (
      // biome-ignore lint/a11y/noNoninteractiveTabindex: This named, scrollable region must be reachable by keyboard.
      <section className="lyric-stage lyric-plain" aria-label="Untimed lyrics" tabIndex={0}
        data-lyric-font={readingFont ? "reading" : undefined}>
        {lyrics.lines.map(({ id, text: content, lane, language }) => <p key={id} dir="auto" lang={lyricLanguage(content, language)}>
          {lane && lane.kind !== "vocal" && <small className="lyric-lane-label" dir="ltr" lang="en">{lyricLaneLabels[lane.kind]}</small>}
          {content}
        </p>)}
      </section>
    );
  }

  const phrase = <p ref={line} className={density === "dense" ? "lyric-active lyric-dense" : "lyric-active"}
    style={style} dir="auto" lang={lyricLanguage(text, active?.language)} data-cue-kind={active?.kind} data-chorus={chorus ? true : undefined}>
    {active ? cueText(active, activeWord) : text}
  </p>;
  const timed = lyrics.kind === "timed";

  return <div className="lyric-stage" data-lyric-font={readingFont ? "reading" : undefined}
    data-parallel={simultaneous.length > 1 ? true : undefined}>
    {timed && simultaneous.length < 2 && <p className="lyric-nearby" dir="auto" lang={lyricLanguage(previousText, previous?.language)} aria-hidden="true">
      {previousText}
    </p>}
    <section className={isReading ? "lyric-reading-window" : undefined} ref={reader}
      tabIndex={isReading ? 0 : readerFocused ? -1 : undefined}
      aria-label={readerAccessible ? (active ? "Current lyric" : "Recording title") : undefined}
      aria-hidden={timed && !readerAccessible ? true : undefined}
      onFocus={() => setReaderFocused(true)} onBlur={() => setReaderFocused(false)}>
      {phrase}
    </section>
    {!timed && empty && <div className="lyric-unavailable-details">
      {empty.artist && <p className="lyric-unavailable-artist" dir="auto">{empty.artist}</p>}
      {empty.message && <p className="lyric-unavailable-help" role="status">{empty.message}</p>}
    </div>}
    {simultaneous.length > 1 && <div className="lyric-parallel" aria-hidden="true">
      {simultaneous.slice(1).map(({ cue }) => <p key={cue.id} dir="auto" lang={lyricLanguage(lineText(cue), cue.language)}>
        {cueText(cue, activeWordIndex(cue, positionMs))}
      </p>)}
    </div>}
    {timed && simultaneous.length < 2 && <p className="lyric-nearby" dir="auto" lang={lyricLanguage(nextText, next?.language)} aria-hidden="true">
      {nextText}
    </p>}
  </div>;
}
