import { type CSSProperties, type RefObject, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { activeLineIndex, activeWordIndex, type LyricLine, type Lyrics, lineText, soundingLineIndex, vocalLinesByLane, wordEndMs } from "../../shared/lyric-timeline";
import type { TypographyDirection } from "../../shared/typography";
import { type LyricDensity, lyricDensity, lyricLanguage, renderedCueKind } from "./lyric-layout";

const typographyCues = {
  fluid: { duration: 235, easing: "cubic-bezier(.2,.8,.2,1)" },
  mechanical: { duration: 145, easing: "ease-out" },
  elastic: { duration: 240, easing: "cubic-bezier(.22,.85,.24,1)" },
  restrained: { duration: 190, easing: "ease-out" },
  rhythmic: { duration: 175, easing: "cubic-bezier(.2,.8,.2,1)" },
  atmospheric: { duration: 250, easing: "ease-out" },
} satisfies Record<TypographyDirection["motion"], KeyframeAnimationOptions>;

const noLines: readonly LyricLine[] = [];

function cueText(line: LyricLine, text: string, positionMs: number, activeWord: number, reducedMotion: boolean) {
  if (line.kind === "line" || renderedCueKind(line) === "line") return text;
  return line.words.map((word, index) => {
    const active = index === activeWord;
    const end = wordEndMs(line, index);
    const hasWordBoundary = Number.isFinite(end);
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
  empty?: { artist?: string; message?: string; heading?: string };
  titlePresentation?: ReactNode;
  typographyMotion?: TypographyDirection["motion"];
}) {
  const timedLines = lyrics.kind === "timed" ? lyrics.lines : noLines;
  const lanes = useMemo(() => vocalLinesByLane(timedLines), [timedLines]);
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
  const [oversizedCue, setOversizedCue] = useState<LyricLine>();
  const showPhrase = active !== undefined || lyrics.kind !== "timed" || fullscreen;
  const isReading = showPhrase && (density === "reading" || (active !== undefined && active === oversizedCue));
  const [readerFocused, setReaderFocused] = useState(false);
  const readerAccessible = isReading || readerFocused;
  const shortGap = playing && !active && previous?.endMs !== undefined && next &&
    next.startMs - previous.endMs <= 500 && previous !== oversizedCue && lyricDensity(previousText) !== "reading";
  const flowing = playing !== undefined && Boolean(active || shortGap) && simultaneous.length <= 1 && !readerAccessible;
  const strip = useRef<HTMLDivElement>(null);
  const glide = useRef<Animation | undefined>(undefined);
  const visibleStart = Math.max(0, index - 2);
  const visibleCues = flowing ? lines.slice(visibleStart, index + 5) : noLines;
  const previousCue = useRef({ recordingId, seekCount, lines, index, positionMs, offset: 0, flowing });
  useLayoutEffect(() => {
    const before = previousCue.current;
    const list = strip.current;
    const incoming = line.current;
    const continuous = before.recordingId === recordingId && before.seekCount === seekCount && before.lines === lines &&
      before.flowing && playing && !reducedMotion;
    const settledCue = continuous && before.index === index && flowing;
    const offset = settledCue ? before.offset : list && incoming && flowing ? incoming.offsetTop : 0;
    previousCue.current = { recordingId, seekCount, lines, index, positionMs, offset, flowing };
    if (!list || !incoming || !flowing) {
      glide.current?.cancel();
      return;
    }
    if (settledCue) return;

    const previous = incoming.previousElementSibling;
    const advance = continuous && index === before.index + 1 && positionMs > before.positionMs &&
      previous instanceof HTMLElement;
    const start = advance
      ? new DOMMatrixReadOnly(getComputedStyle(list).transform).m42 + before.offset - previous.offsetTop
      : -offset;
    glide.current?.cancel();
    list.style.transform = `translateY(${-offset}px)`;
    if (advance && start > -offset) {
      glide.current = list.animate([{ transform: `translateY(${start}px)` }, { transform: `translateY(${-offset}px)` }],
        typographyMotion ? typographyCues[typographyMotion] : { duration: 440, easing: "cubic-bezier(.22,.68,.34,1)" });
    }
  }, [flowing, index, lines, playing, positionMs, recordingId, reducedMotion, seekCount, typographyMotion]);
  useLayoutEffect(() => {
    const list = strip.current;
    const stage = list?.parentElement;
    if (!flowing || !list || !stage) return;
    const reflow = () => {
      const incoming = line.current;
      if (!incoming) return;
      if (active && incoming.offsetHeight + list.offsetTop > stage.clientHeight) {
        setOversizedCue(active);
        return;
      }
      const offset = incoming.offsetTop;
      if (offset === previousCue.current.offset) return;
      glide.current?.cancel();
      previousCue.current.offset = offset;
      list.style.transform = `translateY(${-offset}px)`;
    };
    reflow();
    const observer = new ResizeObserver(reflow);
    observer.observe(list);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [active, flowing]);
  useLayoutEffect(() => {
    if (active && oversizedCue && active !== oversizedCue) {
      setOversizedCue((cue) => cue === active ? cue : undefined);
    }
  }, [active, oversizedCue]);
  useLyricFit(line, text, flowing || isReading ? "reading" : density, `${fullscreen}:${readingFont}:${lyrics.kind}`);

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

  const plain = useMemo(() => {
    if (lyrics.kind !== "plain") return null;
    return (
      // biome-ignore lint/a11y/noNoninteractiveTabindex: This named, scrollable region must be reachable by keyboard.
      <section className="lyric-stage lyric-plain" aria-label="Untimed lyrics" tabIndex={0}
        data-lyric-font={readingFont ? "reading" : undefined} data-reduce-motion={reducedMotion || undefined}>
        {lyrics.lines.map(({ id, text: content, lane, language }) => <p key={id} dir="auto" lang={lyricLanguage(content, language)} data-reading-role={lane?.kind ?? "vocal"}>
          {lane && lane.kind !== "vocal" && <small className="lyric-lane-label" dir="ltr" lang="en">{lyricLaneLabels[lane.kind]}</small>}
          {content}
        </p>)}
      </section>
    );
  }, [lyrics, readingFont, reducedMotion]);

  if (lyrics.kind === "none" && !fullscreen && empty?.heading) {
    return <div className="lyric-stage" data-lyric-status data-lyric-font={readingFont ? "reading" : undefined}>
      <h2>{empty.heading}</h2>
      {empty.message && <p className="lyric-unavailable-help" role="status">{empty.message}</p>}
    </div>;
  }

  if (plain) return plain;

  if (flowing) {
    return <div className="lyric-stage lyric-flow" data-lyric-font={readingFont ? "reading" : undefined}
      data-reduce-motion={reducedMotion || undefined} aria-hidden="true">
      <div className="lyric-flow-strip" ref={strip}>
        {visibleCues.map((cue, visibleIndex) => {
          const cuePosition = visibleStart + visibleIndex;
          const anchor = cuePosition === index;
          const current = anchor && Boolean(active);
          const content = lineText(cue);
          return <p key={cue.id} ref={anchor ? line : undefined}
            className={current ? "lyric-active" : undefined}
            data-cue-kind={current ? renderedCueKind(cue) : undefined} data-reading-role={cue.lane?.kind ?? "vocal"}
            lang={lyricLanguage(content, cue.language)} dir="auto">
            {current ? cueText(cue, content, positionMs, activeWord, reducedMotion) : content}
          </p>;
        })}
      </div>
    </div>;
  }

  const phrase = <p ref={line} className={density === "dense" ? "lyric-active lyric-dense" : "lyric-active"}
    dir="auto" data-reading-role={active?.lane?.kind ?? (active ? "vocal" : undefined)} lang={lyricLanguage(text, active?.language)} data-title={!active || undefined} data-cue-kind={active && renderedCueKind(active)}>
    {active ? cueText(active, text, positionMs, activeWord, reducedMotion) : titlePresentation ?? text}
  </p>;
  const timed = lyrics.kind === "timed";

  return <div className="lyric-stage" data-timed={timed || undefined} data-lyric-font={readingFont ? "reading" : undefined}
    data-reduce-motion={reducedMotion || undefined}
    data-parallel={simultaneous.length > 1 ? true : undefined}>
    {timed && simultaneous.length < 2 && <p className="lyric-nearby" dir="auto" lang={lyricLanguage(previousText, previous?.language)} aria-hidden="true">
      {previousText}
    </p>}
    <section className={isReading ? "lyric-reading-window" : undefined} ref={reader}
      tabIndex={isReading ? 0 : readerFocused ? -1 : undefined}
      aria-label={readerAccessible ? (active ? "Current lyric" : showPhrase ? "Recording title" : "Between lyrics") : undefined}
      aria-hidden={timed && !readerAccessible ? true : undefined}
      onFocus={() => setReaderFocused(true)} onBlur={() => setReaderFocused(false)}>
      {showPhrase && phrase}
    </section>
    {!timed && empty && <div className="lyric-unavailable-details">
      {empty.artist && <p className="lyric-unavailable-artist" dir="auto">{empty.artist}</p>}
      {empty.message && <p className="lyric-unavailable-help" role="status">{empty.message}</p>}
    </div>}
    {simultaneous.length > 1 && <div className="lyric-parallel" aria-hidden="true">
      {simultaneous.slice(1).map(({ cue }) => {
        const text = lineText(cue);
        return <p key={cue.id} dir="auto" data-reading-role={cue.lane?.kind ?? "vocal"} lang={lyricLanguage(text, cue.language)}>
          {cueText(cue, text, positionMs, activeWordIndex(cue, positionMs), reducedMotion)}
        </p>;
      })}
    </div>}
    {timed && simultaneous.length < 2 && <p className="lyric-nearby" dir="auto" lang={lyricLanguage(nextText, next?.language)} aria-hidden="true">
      {nextText}
    </p>}
  </div>;
}
