import { releaseReference } from "../../shared/typography";
import { type FormEvent, Fragment, useEffect, useRef, useState } from "react";
import { recordingIsrc } from "../../shared/lyric-lookup";
import { applePlaylistAlbumReference, type PlaylistEntry } from "../../shared/playlists";
import { artworkTypes, validArtwork } from "../visualizer/artwork-file";
import { type EmbeddedMediaReader, type RecordingFields, useEmbeddedMedia } from "../visualizer/embedded-media";
import type { LocalTrack } from "../visualizer/playback";
import { localAudioDuration, matchesExportDuration } from "./local-audio-duration";

const fields = [["title", "Recording title"], ["artist", "Artist"], ["album", "Album"]] as const;
const readingDetails = "Reading recording details…";

function isAudioFile(file: File) {
  return file.type.startsWith("audio/") || /\.(mp3|wav|m4a|flac|ogg|opus|aac|aiff|webm)$/i.test(file.name);
}

export function LocalAudio({ open, entry, cancel, embeddedMediaReader, sessionLoading }: {
  open: (track: LocalTrack) => void; entry?: PlaylistEntry; cancel?: () => void; embeddedMediaReader: EmbeddedMediaReader;
  sessionLoading: boolean;
}) {
  const [file, setFile] = useState<File>();
  const [edits, setEdits] = useState<RecordingFields>({});
  const [isrcEdit, setIsrcEdit] = useState<string>();
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const embedded = useEmbeddedMedia(embeddedMediaReader, file?.size && isAudioFile(file) ? file : undefined);
  const embeddedIsrcs = embedded.media?.isrcs;
  const embeddedIsrc = embeddedIsrcs?.length === 1 ? embeddedIsrcs[0] : undefined;
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function choose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sessionLoading || pending.current) return;
    const values = new FormData(event.currentTarget);
    const title = String(values.get("title") ?? "").trim();
    if (!file?.size || !title) {
      setError("Choose an audio file and enter its recording title.");
      return;
    }
    if (!isAudioFile(file)) {
      setError("Choose a supported audio file such as MP3, WAV, or FLAC.");
      return;
    }
    const image = values.get("artwork");
    const artwork = image instanceof File && image.size ? image : undefined;
    if (artwork && !validArtwork(artwork.type, artwork.size)) {
      setError("Choose a PNG, JPEG, WebP, or AVIF image up to 16 MB.");
      return;
    }
    const rawIsrc = String(values.get("isrc") ?? "").trim();
    const isrc = rawIsrc ? recordingIsrc.safeParse(rawIsrc) : undefined;
    if (isrc?.success === false) {
      setError("Enter a valid ISRC for this recording or leave it blank.");
      return;
    }
    let media = embedded.media;
    if (entry) {
      if (values.get("confirmed") !== "on") return;
      const controller = new AbortController();
      pending.current = controller;
      setChecking(true);
      setError("");
      try {
        const expectedIsrc = entry.isrc;
        const [duration, checkedMedia] = await Promise.all([
          localAudioDuration(file, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])),
          expectedIsrc && media === undefined ? embeddedMediaReader.read(file, false).then((value) => value ?? null) : media,
        ]);
        if (controller.signal.aborted) return;
        media = checkedMedia;
        if (expectedIsrc && ((isrc && isrc.data !== expectedIsrc) || media?.isrcs?.some((code) => code !== expectedIsrc))) {
          setError("The recording ISRC differs from the playlist entry. Choose the matching recording or open the file separately.");
          return;
        }
        if (!matchesExportDuration(duration, entry.durationMs)) {
          setError(entry.durationMs === undefined ? "Choose a recording with a readable duration."
            : "The file duration differs from the playlist entry. Choose the matching recording or open the file separately.");
          return;
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error && failure.name !== "TimeoutError"
          ? failure.message : "The browser could not read the recording duration in time.");
        return;
      } finally {
        pending.current = null;
        if (!controller.signal.aborted) setChecking(false);
      }
    }
    const album = entry?.albumReference ?? (entry?.source === "apple"
      ? applePlaylistAlbumReference(entry.appleMusicUrl, entry.id) : undefined);
    const reference = releaseReference.safeParse(album ?? (entry && { provider: entry.source, id: entry.id }));
    open({
      kind: "local", id: crypto.randomUUID(), file, artwork, title, isrc: isrc?.data, embeddedMedia: media,
      artist: String(values.get("artist") ?? "").trim(), album: String(values.get("album") ?? "").trim(),
      theme: "blue-hour", providerTypography: reference.data,
    });
  }

  return <main className="studio-page studio-import">
    <h1>{entry ? "Use local audio" : "Play local audio"}</h1>
    <form className="studio-card studio-local-audio" onSubmit={(event) => void choose(event)}>
      <p>Audio and artwork stay in this tab. Review the recording details before looking up lyrics.</p>
      {entry && <p>Choose your copy of <strong>{entry.title}</strong> from the playlist export.</p>}
      {sessionLoading && <p role="status">Restoring your Chromo session…</p>}
      <fieldset className="studio-audio-fields" disabled={sessionLoading || checking}>
        <label htmlFor="local-audio">Audio file</label>
        <input type="file" id="local-audio" name="audio" accept="audio/*,.flac,.m4a,.opus" required
          onChange={(event) => {
            if (file) setIsrcEdit(undefined);
            setFile(event.currentTarget.files?.[0]);
            setError("");
          }} />
        {fields.map(([field, label]) => <Fragment key={field}>
          <label htmlFor={`local-${field}`}>{label}</label>
          <input type="text" id={`local-${field}`} name={field} maxLength={300} required={field === "title"}
            value={edits[field] ?? entry?.[field] ?? embedded.media?.details[field] ?? ""}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setEdits((previous) => ({ ...previous, [field]: value }));
            }} />
        </Fragment>)}
        <label htmlFor="local-isrc">ISRC (optional)</label>
        <input type="text" id="local-isrc" name="isrc" maxLength={24} aria-describedby="local-isrc-help"
          autoCorrect="off" autoCapitalize="none" spellCheck={false} value={isrcEdit ?? embeddedIsrc ?? ""}
          onChange={(event) => setIsrcEdit(event.currentTarget.value)} />
        <small id="local-isrc-help">Use the ISRC for this exact recording to look up lyrics on Unison.
          {isrcEdit === undefined && embeddedIsrc && " This code came from the audio file. Confirm it or clear the field."}
          {isrcEdit === undefined && embeddedIsrcs && embeddedIsrcs.length > 1 && " The file lists multiple codes. Enter the correct code if you know it."}
          {entry?.isrc && ` The export lists ${entry.isrc}. Verify it against your recording.`}</small>
        <label htmlFor="local-artwork">Album artwork (optional)</label>
        <input type="file" id="local-artwork" name="artwork" accept={artworkTypes.join(",")} aria-describedby="local-artwork-help" />
        <small id="local-artwork-help">A separate image overrides the audio file’s embedded cover.</small>
        {entry && <label className="studio-file-confirmation">
          <input type="checkbox" name="confirmed" required />
          <span>I have permission to use this file, and it is the same recording.</span>
        </label>}
        {error && <p role="status">{error}</p>}
        <button type="submit" className="demo-primary">{checking ? "Checking recording…" : "Open player"}</button>
      </fieldset>
      <p className="studio-audio-read-status" role="status" data-placeholder={readingDetails}>
        <span>{embedded.reading ? readingDetails : ""}</span>
      </p>
      {checking && <p role="status">Checking the local file.</p>}
      {cancel && <button className="studio-attachment-back" type="button" onClick={cancel}>Back to playlist</button>}
    </form>
  </main>;
}
