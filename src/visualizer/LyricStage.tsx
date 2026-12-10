import { type CSSProperties, type RefObject, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { activeLineIndex, activeWordIndex, type LyricLine, type Lyrics, lineText, soundingLineIndex, vocalLinesByLane, wordEndMs } from "../../shared/lyric-timeline";
import type { TypographyDirection } from "../../shared/typography";
import { type LyricDensity, lyricDensity, lyricLanguage } from "./lyric-layout";

const typographyCues = {
  fluid: { duration: 235, easing: "cubic-bezier(.2,.8,.2,1)" },
  mechanical: { duration: 145, easing: "ease-out" },
  elastic: { duration: 240, easing: "cubic-bezier(.22,.85,.24,1)" },
  restrained: { duration: 190, easing: "ease-out" },
  rhythmic: { duration: 175, easing: "cubic-bezier(.2,.8,.2,1)" },
  atmospheric: { duration: 250, easing: "ease-out" },
} satisfies Record<TypographyDirection["motion"], KeyframeAnimationOptions>;

const noLines: readonly LyricLine[] = [];

const joinedOrComplex = /[\p{Script_Extensions=Arabic}\p{Script_Extensions=Hebrew}\p{Script_Extensions=Devanagari}\p{Script_Extensions=Thai}\p{Script_Extensions=Bengali}\p{Script_Extensions=Syriac}\u200c\u200d]/u;

function cueText(line: LyricLine, positionMs: number, activeWord: number, reducedMotion: boolean) {
  if (line.kind === "line") return line.text;
  const text = lineText(line);
  if (joinedOrComplex.test(text)) return text;
  return line.words.map((word, index) => {
    const active = index === activeWord;
    const end = wordEndMs(line, index);
    const hasWordBoundary = word.endMs !== undefined || line.words[index + 1] !== undefined;
    const progress = active && !reducedMotion && hasWordBoundary
      ? (positionMs - word.startMs) / (end - word.startMs)
      : undefined;
    const style: (CSSProperties & Record<`--${string}`, string>) | undefined =
      progress === undefined ? undefined : { "--word-progress": `${progress * 100}%` };
    return <span key={word.startMs} data-active={active} data-sung={positionMs >= end || undefined} style={style}>{word.text}</span>;
  });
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

export function LyricStage({ lyrics, positionMs, title, recordingId, fullscreen, reducedMotion, readingFont, seekCount, playing, empty, titlePresentation, typographyMotion }: {
  lyrics: Lyrics; positionMs: number; title: string; fullscreen: boolean; reducedMotion: boolean; readingFont: boolean;
  recordingId: string; seekCount?: number; playing?: boolean;
  empty?: { artist?: string; message?: string };
  titlePresentation?: ReactNode;
  typographyMotion?: TypographyDirection["motion"];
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
  const line = useRef<HTMLParagraphElement>(null);
  const reader = useRef<HTMLElement>(null);
  const isReading = density === "reading";
  const [readerFocused, setReaderFocused] = useState(false);
  const readerAccessible = isReading || readerFocused;
  const previousCue = useRef({ recordingId, seekCount, index, positionMs });
  const stack = useRef<HTMLDivElement>(null);
  const slide = useRef<Animation | undefined>(undefined);
  useLayoutEffect(() => {
    const before = previousCue.current;
    previousCue.current = { recordingId, seekCount, index, positionMs };
    if (before.recordingId !== recordingId || before.seekCount !== seekCount ||
        reducedMotion || !playing || index !== before.index) {
      slide.current?.cancel();
    }
    if (before.recordingId === recordingId && before.seekCount === seekCount && !reducedMotion &&
        playing && active && index === before.index + 1 && positionMs > before.positionMs &&
        positionMs - before.positionMs < 120 && !isReading && simultaneous.length === 1) {
      slide.current = stack.current?.animate([{ transform: "translateY(.55rem)" }, { transform: "translateY(0)" }],
        typographyMotion ? typographyCues[typographyMotion] : { duration: 210, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }, [active, index, isReading, playing, positionMs, recordingId, reducedMotion, seekCount, simultaneous.length, typographyMotion]);
  useLyricFit(line, text, density, `${fullscreen}:${readingFont}:${lyrics.kind}`);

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
        {lyrics.lines.map(({ id, text: content, lane, language }) => <p key={id} dir="auto" lang={lyricLanguage(content, language)} data-reading-role={lane?.kind ?? "vocal"}>
          {lane && lane.kind !== "vocal" && <small className="lyric-lane-label" dir="ltr" lang="en">{lyricLaneLabels[lane.kind]}</small>}
          {content}
        </p>)}
      </section>
    );
  }

  const phrase = <p ref={line} className={density === "dense" ? "lyric-active lyric-dense" : "lyric-active"}
    dir="auto" data-reading-role={active?.lane?.kind ?? (active ? "vocal" : undefined)} lang={lyricLanguage(text, active?.language)} data-title={!active || undefined} data-cue-kind={active?.kind === "words" && joinedOrComplex.test(text) ? "line" : active?.kind}>
    {active ? cueText(active, positionMs, activeWord, reducedMotion) : titlePresentation ?? text}
  </p>;
  const timed = lyrics.kind === "timed";

  return <div ref={stack} className="lyric-stage" data-timed={timed || undefined} data-lyric-font={readingFont ? "reading" : undefined}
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
      {simultaneous.slice(1).map(({ cue }) => <p key={cue.id} dir="auto" data-reading-role={cue.lane?.kind ?? "vocal"} lang={lyricLanguage(lineText(cue), cue.language)}>
        {cueText(cue, positionMs, activeWordIndex(cue, positionMs), reducedMotion)}
      </p>)}
    </div>}
    {timed && simultaneous.length < 2 && <p className="lyric-nearby" dir="auto" lang={lyricLanguage(nextText, next?.language)} aria-hidden="true">
      {nextText}
    </p>}
  </div>;
}
