import { type CSSProperties, type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { parseLyricJson } from "../../shared/lyric-json";
import type { LyricSourceFormat } from "../../shared/lyric-lookup";
import { localAsset, type MascotState, MascotStatus } from "./Artwork";
import { formatTime } from "./media-time";
import type { RemoteLyricLookup } from "./remote-lyrics";
import { maxLyricFileBytes, parseLocalLyrics } from "../../shared/lrc";
import type { LyricCandidate } from "./sources";
import {
  type ChangeSourceOptions, changeSourceOffset, maxTimingOffsetMs, removeImportedLyrics, sourceOffset, type SourceOptions,
} from "./source-options";
import { isVocalLine, type Lyrics, lyricsTier, wordTimedLines } from "../../shared/lyric-timeline";
import { parseTtml } from "../../shared/ttml";

export const tierLabels = {
  word: "Word by word",
  mixed: "Mixed timing",
  partial: "Partial timing",
  line: "Line synced",
  plain: "Plain text",
  none: "No lyrics",
};

const feedbackMascot: Partial<Record<NonNullable<RemoteLyricLookup["feedback"]>, MascotState>> = {
  word: "word-found", mixed: "line-found", partial: "line-found", line: "line-found", missing: "missing", instrumental: "missing", pending: "searching", error: "error",
  timeout: "error", rate_limited: "error",
};
const lookupStatus: Record<NonNullable<RemoteLyricLookup["feedback"]>, string> = {
  ...tierLabels, missing: "Not found", instrumental: "Instrumental", pending: "Matching",
  timeout: "Timed out", rate_limited: "Rate limited", auth_required: "Sign-in required",
  forbidden: "Access required", not_configured: "Not configured", error: "Unavailable",
};
const lookupAvailability: Record<RemoteLyricLookup["availability"], string> = {
  ready: "Ready to search", disabled: "Disabled", auth_required: "Sign-in required",
  settings_unavailable: "Settings unavailable", details_required: "Details needed", checking: "Checking access", unavailable: "Unavailable",
};
const radio = localAsset("chromo-source-radio.svg");
const selectedRadio = localAsset("chromo-source-radio-selected.svg");
const closeIcon = localAsset("chromo-source-close.svg");
const radioStyle: CSSProperties & Record<`--${string}`, string> | undefined = radio && selectedRadio
  ? { "--source-radio": `url(${radio})`, "--source-radio-selected": `url(${selectedRadio})` } : undefined;
const evidenceLabels: Record<LyricCandidate["evidence"], string> = {
  demo: "Bundled for this demo recording.",
  "user-file": "You selected this file for this recording.",
  "embedded-file": "Read from the selected audio file.",
  "isrc-duration": "ISRC, title, and artist matched. Duration is within two seconds.",
  isrc: "ISRC, title, and artist matched. The source supplied no duration.",
  "metadata-duration": "Title, artist, and album matched. Duration is within two seconds.",
};
const formatLabels: Record<NonNullable<LyricCandidate["format"]>, string> = {
  plain: "Plain text", lrc: "LRC", ttml: "TTML", json: "Normalized JSON", lyricsfile: "Lyricsfile", sylt: "ID3 synchronized lyrics",
};
const sourceHeadings = { sources: "Lyrics source", timing: "Timing offset", import: "Import lyrics", recording: "Choose recording" };
const sourceCloseLabels = {
  sources: "Close lyrics source", timing: "Close timing offset", import: "Close lyrics import", recording: "Close recording picker",
};
export type SourceView = keyof typeof sourceHeadings;
export type RecordingChoices = {
  recordings: readonly { id: string; title: string; detail: string }[];
  select: (id: string) => void;
  openLibrary: () => void;
};

export function SourcePanel({
  dialog, view, setView, onClose, openSettings, recordingChoices, candidates, automatic, selected, credit, options, change,
  playbackAssetId, recordingTitle, durationMs, defaultOffsetMs, lookups, pinDisabled,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  view: SourceView;
  setView: (view: SourceView) => void;
  onClose: () => void;
  openSettings?: () => void;
  recordingChoices: RecordingChoices;
  candidates: readonly LyricCandidate[];
  automatic?: LyricCandidate;
  selected?: LyricCandidate;
  credit?: ReactNode;
  options: SourceOptions;
  change: ChangeSourceOptions;
  playbackAssetId: string;
  recordingTitle: string;
  durationMs: number;
  defaultOffsetMs: number;
  lookups: readonly RemoteLyricLookup[];
  pinDisabled: boolean;
}) {
  const timingSource = selected?.lyrics.kind === "timed" ? selected.id : undefined;
  const timingCoverage = useMemo(() => selected?.lyrics.kind === "timed" ? {
    words: wordTimedLines(selected.lyrics), total: (selected.lyrics.untimedTranscript ?? selected.lyrics.lines).filter(isVocalLine).length,
    partial: Boolean(selected.lyrics.untimedTranscript),
    estimatedEnds: (selected.format === "lyricsfile" || selected.lyrics.untimedTranscript) &&
      selected.lyrics.lines.some(({ endMs }) => endMs === undefined),
  } : undefined, [selected]);
  const savedOffset = sourceOffset(options, timingSource);
  const offset = savedOffset ?? defaultOffsetMs;
  const pinnedCandidate = candidates.find(({ id }) => id === options.pin);
  const missingPin = options.pin !== undefined && !pinnedCandidate;
  const unavailable = pinDisabled ? "Pinned source disabled in Settings." : "Pinned source unavailable.";
  const pinInUse = pinnedCandidate !== undefined && selected?.id === pinnedCandidate.id;
  const pinStatus = !options.pin ? "" : pinnedCandidate
    ? pinInUse ? `${pinnedCandidate.label} pinned.`
      : `${pinnedCandidate.label} will resume at the next lyric line or when playback pauses.`
    : selected ? `${unavailable} Temporarily using ${selected.label}.`
      : `${unavailable} No other lyrics are available.`;
  const descriptionId = useId();
  const previousView = useRef(view);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const before = previousView.current;
    previousView.current = view;
    if (!dialog.current?.open || before === view) return;
    const target = view === "sources" ? `[data-open-source-view="${before}"]` : "[data-source-input]:enabled";
    (dialog.current.querySelector<HTMLElement>(target) ?? heading.current)?.focus();
  }, [dialog, view]);
  const pendingImport = useRef(0);
  const [importStatus, setImportStatus] = useState<{ message: string; state?: MascotState }>({ message: "" });
  useEffect(() => () => { pendingImport.current += 1; }, []);
  const retry = lookups.filter(({ availability, feedback }) => availability === "ready" && feedback);
  const availableRetries = retry.filter(({ busy, waiting }) => !busy && !waiting);
  const canSearchBoth = !lookups.some(({ busy, waiting }) => busy || waiting);
  const lookupResults = new Set(candidates.map(({ provider }) => provider));
  const currentRecording = recordingChoices.recordings.find(({ id }) => id === playbackAssetId);
  const alternativeRecordings = recordingChoices.recordings.filter(({ id }) => id !== playbackAssetId);

  function adjustTiming(value?: number) {
    if (timingSource) change((previous) => changeSourceOffset(previous, timingSource, value));
  }

  async function importLyrics(file: File) {
    const request = ++pendingImport.current;
    try {
      if (file.size > maxLyricFileBytes) throw new Error("Choose a lyric file under 128 KiB.");
      const text = await file.text();
      let lyrics: Lyrics;
      let format: LyricSourceFormat;
      if (/\.json$/i.test(file.name) || file.type === "application/json") {
        lyrics = parseLyricJson(text, durationMs);
        format = "json";
      } else if (/\.(?:ttml|dfxp)$/i.test(file.name)) {
        lyrics = parseTtml(text, durationMs);
        format = "ttml";
      } else {
        lyrics = parseLocalLyrics(text, durationMs);
        format = lyrics.kind === "plain" ? "plain" : "lrc";
      }
      if (request !== pendingImport.current) return;
      const imported: LyricCandidate = { id: `local-file-${crypto.randomUUID()}`, provider: "local-file", label: "Imported lyrics",
        playbackAssetId, complete: true, lyrics, evidence: "user-file", format };
      change((previous) => ({ ...removeImportedLyrics(previous), imported, pin: imported.id }));
      const tier = lyricsTier(lyrics);
      setImportStatus({ message: "Imported and selected for this track.", state: feedbackMascot[tier] });
    } catch (error) {
      if (request === pendingImport.current) {
        setImportStatus({ state: "error", message: error instanceof Error ? error.message : "Could not read this lyric file." });
      }
    }
  }
  return (
    <dialog ref={dialog} onClose={onClose} className="demo-sheet demo-source-sheet" aria-labelledby="source-heading"
      data-source-view={view} data-source-icons={Boolean(radioStyle) || undefined} style={radioStyle}>
      <div className="demo-source-header">
        <header>
          <h2 id="source-heading" ref={heading} tabIndex={-1}>{sourceHeadings[view]}</h2>
          <button type="button" aria-label={sourceCloseLabels[view]} onClick={() => dialog.current?.close()}>
            {closeIcon && <img src={closeIcon} width={20} height={20} alt="" />}<span aria-hidden="true">×</span>
          </button>
        </header>
        {view !== "recording" && <p>{view === "timing" ? "Move lyrics earlier or later for this exact recording."
          : view === "import" ? "Use an LRC, enhanced LRC, TTML, normalized JSON, or plain-text file."
          : "This track only. Set the default order in Settings."}</p>}
      </div>
      <div className="demo-source-scroll" hidden={view !== "sources"}>
        {pinStatus && <p className="demo-pin-status" role="status">{pinStatus}</p>}
        <fieldset aria-label="Available lyric sources">
          <label className="demo-source">
            <input type="radio" name="lyric-source" aria-label="Automatic" aria-describedby={`${descriptionId}-automatic`} checked={!options.pin}
              onChange={() => change((previous) => ({ ...previous, pin: undefined }))} />
            <span><strong>Automatic</strong><small id={`${descriptionId}-automatic`}>{automatic ? `${pinInUse ? "Would use" : "Using"} ${automatic.label}` : "No eligible source"}</small></span>
            <small className="demo-source-badge">{automatic ? tierLabels[lyricsTier(automatic.lyrics)] : "No source"}</small>
          </label>
          {missingPin && <label className="demo-source">
            <input type="radio" name="lyric-source" aria-label={pinDisabled ? "Pinned source disabled" : "Pinned source unavailable"} checked disabled />
            <strong>Pinned source</strong><small className="demo-source-badge">{pinDisabled ? "Disabled" : "Unavailable"}</small>
          </label>}
          {candidates.map((candidate) => (
            <label className="demo-source" key={candidate.id}>
              <input type="radio" name="lyric-source" aria-label={candidate.label}
                aria-describedby={`${descriptionId}-${candidate.id} ${descriptionId}-${candidate.id}-timing`} checked={options.pin === candidate.id}
                onChange={() => change((previous) => ({ ...previous, pin: candidate.id }))} />
              <span><strong>{candidate.label}</strong><small id={`${descriptionId}-${candidate.id}`}>{evidenceLabels[candidate.evidence]}</small></span>
              <small className="demo-source-badge" id={`${descriptionId}-${candidate.id}-timing`}>{tierLabels[lyricsTier(candidate.lyrics)]}</small>
            </label>
          ))}
          {lookups.filter(({ id }) => !lookupResults.has(id)).map((lookup) => <div className="demo-source" key={lookup.id}>
            <span className="demo-source-dot" aria-hidden="true" />
            <strong>{lookup.label}</strong>
            <small className="demo-source-badge">{lookup.busy ? "Searching"
              : (lookup.availability === "ready" || lookup.availability === "unavailable") && lookup.feedback
                ? lookupStatus[lookup.feedback] : lookupAvailability[lookup.availability]}</small>
          </div>)}
        </fieldset>
        {selected && <details className="demo-source-details">
          <summary>Source details</summary>
          <p>{evidenceLabels[selected.evidence]}</p>
          {selected.format && <p>Format · {formatLabels[selected.format]}</p>}
          {timingCoverage?.partial && <p>Read lyrics shows the full transcript. Only some lines have timing.</p>}
          {timingCoverage && timingCoverage.words > 0 && <p>
            {timingCoverage.words} of {timingCoverage.total} lines have word timing.
          </p>}
          {timingCoverage && timingCoverage.words > 0 && selected.format === "sylt" &&
            <p>Each highlighted word starts at its first tagged syllable.</p>}
          {timingCoverage?.estimatedEnds && <p>Chromo estimates display end times when the source leaves them open.</p>}
        </details>}
        {lookups.length > 1 && lookups.every(({ availability }) => availability === "ready") && <button type="button" aria-disabled={!canSearchBoth || undefined}
          onClick={() => {
            if (!canSearchBoth) return;
            for (const { search } of lookups) search();
          }}>Look up both sources</button>}
        {lookups.map((lookup) => <div className="demo-import-lyrics" key={lookup.id}>
          <button type="button" disabled={lookup.availability !== "ready"} aria-disabled={lookup.busy || lookup.waiting || undefined}
            onClick={() => { if (!lookup.busy && !lookup.waiting) lookup.search(); }}
            aria-describedby={`${descriptionId}-${lookup.id}-lookup`}>
            {lookup.busy ? `Looking up lyrics on ${lookup.label}…` : `Look up lyrics on ${lookup.label}`}
          </button>
          {lookup.availability === "ready" && <p>{lookup.disclosure}</p>}
          <MascotStatus id={`${descriptionId}-${lookup.id}-lookup`} state={lookup.busy ? "searching" : lookup.feedback && feedbackMascot[lookup.feedback]}>
            {lookup.busy ? "Looking for matching lyrics…" : lookup.message}
          </MascotStatus>
        </div>)}
      </div>
      {view === "timing" && <div className="demo-source-scroll demo-source-task">
        <div className="demo-offset">
          <output htmlFor="demo-lyric-offset">{offset > 0 ? "+" : ""}{offset} ms</output>
          <input id="demo-lyric-offset" data-source-input type="range" min={-maxTimingOffsetMs} max={maxTimingOffsetMs} step={1} value={offset}
            disabled={!timingSource} aria-describedby="demo-lyric-offset-help" aria-valuetext={`${offset} milliseconds`}
            aria-labelledby="source-heading"
            onChange={(event) => adjustTiming(event.currentTarget.valueAsNumber)} />
          <p id="demo-lyric-offset-help">{timingSource
            ? `For ${selected?.label} on this recording. Positive values show lyrics earlier.`
            : "Timing offsets require synchronized lyrics."}</p>
          <div className="demo-offset-actions">
            <button type="button" className="demo-primary" disabled={!timingSource || offset <= -maxTimingOffsetMs}
              onClick={() => adjustTiming(offset - 100)}>−100 ms</button>
            <button type="button" disabled={!timingSource || offset >= maxTimingOffsetMs}
              onClick={() => adjustTiming(offset + 100)}>+100 ms</button>
            <button type="button" disabled={savedOffset === undefined} onClick={() => adjustTiming()}>Reset offset</button>
          </div>
        </div>
      </div>}
      {view === "import" && <div className="demo-source-scroll demo-source-task">
        <div className="demo-import-lyrics">
          <p className="demo-source-recording">For {recordingTitle}</p>
          <input data-source-input type="file" aria-label="Import lyrics for this recording" disabled={durationMs <= 0}
            accept=".lrc,.ttml,.dfxp,.json,.txt,text/plain,application/ttml+xml,application/json" aria-describedby="demo-lyric-file-help"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void importLyrics(file);
            }} />
          <p id="demo-lyric-file-help">Choose lyrics that match this recording. The file stays in this session.</p>
          <MascotStatus state={importStatus.state}>{importStatus.message}</MascotStatus>
          {options.imported && <button type="button" onClick={() => {
            pendingImport.current += 1;
            change(removeImportedLyrics);
            setImportStatus({ message: "Imported lyrics removed." });
          }}>Remove imported lyrics</button>}
        </div>
      </div>}
      {view === "recording" && <div className="demo-source-scroll demo-source-task demo-library">
        <div className="demo-source-recording">
          <strong>Current recording · {recordingTitle}{durationMs > 0 ? ` · ${formatTime(durationMs / 1000)}` : ""}</strong>
          {currentRecording && <small>{currentRecording.detail}</small>}
        </div>
        {alternativeRecordings.length > 0 &&
        // biome-ignore lint/a11y/noRedundantRoles: Safari can drop the list role when CSS removes markers.
        <ul aria-label="Other playable recordings" role="list">
          {alternativeRecordings.map((recording) => <li key={recording.id}>
            <button type="button" onClick={() => {
              dialog.current?.close();
              recordingChoices.select(recording.id);
            }}>
              <strong>{recording.title}</strong>
              <small>{recording.detail}</small>
            </button>
          </li>)}
        </ul>}
      </div>}
      {view !== "sources" ? <footer className="demo-source-actions">
        <div>
          {view === "recording" && <button type="button" className="demo-primary" data-source-input
            onClick={() => dialog.current?.close()}>Keep this recording</button>}
          <button type="button" onClick={() => setView("sources")}>Back to sources</button>
          {view === "recording" ? <button type="button" className="demo-recording-library" onClick={() => {
            dialog.current?.close();
            recordingChoices.openLibrary();
          }}>Open library</button> : <button type="button" onClick={() => dialog.current?.close()}>Back to lyrics</button>}
        </div>
      </footer> : <footer className="demo-source-actions">
        <div>
          <button type="button" className="demo-primary" onClick={() => dialog.current?.close()}>Back to lyrics</button>
          {openSettings && <button type="button" onClick={() => { dialog.current?.close(); openSettings(); }}>Settings</button>}
          <button type="button" data-open-source-view="recording" onClick={() => setView("recording")}>Choose another recording</button>
        </div>
        <div>
          {timingSource && <button type="button" data-open-source-view="timing" onClick={() => setView("timing")}>Timing offset</button>}
          {retry.length > 0 && <button type="button" aria-disabled={availableRetries.length === 0 || undefined}
            onClick={() => { for (const { search } of availableRetries) search(); }}>Search again</button>}
          <button type="button" data-open-source-view="import" disabled={durationMs <= 0}
            onClick={() => setView("import")}>Import lyrics</button>
        </div>
        {credit && <p className="demo-source-credit">{credit}</p>}
      </footer>}
    </dialog>
  );
}
