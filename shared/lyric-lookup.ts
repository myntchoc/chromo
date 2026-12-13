import { z } from "zod";
import { normalizedLyricsSchema } from "./normalized-lyrics";

const text = z.string().trim().min(1).max(300);
const cueMs = z.number().int().min(0).max(3_600_000);

export const lyricCapabilities = z.strictObject({ lrclib: z.boolean(), unison: z.boolean(), "lrc-red": z.boolean().optional() });
export type LyricCapabilities = z.infer<typeof lyricCapabilities>;

export const lyricLookupRequest = z.strictObject({
  title: text, artist: text, album: text, durationMs: cueMs.min(1_000),
});
export type LyricLookupRequest = z.infer<typeof lyricLookupRequest>;

const normalizedLyrics = normalizedLyricsSchema(3_600_000)
  .refine((lyrics) => lyrics.kind === "timed" || lyrics.lines.some(({ text }) => text.trim()));
const lrclibLyrics = normalizedLyricsSchema(3_600_000, true)
  .refine((lyrics) => lyrics.kind === "timed" || lyrics.lines.some(({ text }) => text.trim()));
const noMatch = z.strictObject({ kind: z.literal("no_match") });
const limited = z.strictObject({ kind: z.literal("rate_limited"), retryAfterSeconds: z.number().int().positive() });
const unavailable = z.strictObject({ kind: z.literal("unavailable") });
const timeout = z.strictObject({ kind: z.literal("timeout") });
const lyricSourceFormat = z.enum(["plain", "lrc", "ttml", "json", "lyricsfile"]);
export type LyricSourceFormat = z.infer<typeof lyricSourceFormat>;
const recordingEvidence = z.enum(["metadata-duration", "isrc-duration", "isrc"]);
export type RecordingEvidence = z.infer<typeof recordingEvidence>;
const matchDetails = { format: lyricSourceFormat.optional(), evidence: recordingEvidence.optional() };

export const lrclibLookupResponse = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("match"), id: z.number().int().positive(), lyrics: lrclibLyrics, ...matchDetails }),
  noMatch,
  z.strictObject({ kind: z.literal("instrumental"), id: z.number().int().positive() }),
  limited,
  unavailable,
  timeout,
]);
export type LrclibLookupResult = z.infer<typeof lrclibLookupResponse>;
export const lrcRedLookupResponse = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("match"), lyrics: normalizedLyrics }),
  noMatch, limited, unavailable, timeout,
]);
export type LrcRedLookupResult = z.infer<typeof lrcRedLookupResponse>;

export const recordingIsrc = z.string().max(24).transform((value) => value.trim().replaceAll("-", "").toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/));
const videoId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const submitterKey = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const unisonCredit = z.strictObject({
  videoId, displayName: z.string().trim().min(1).max(120), keyId: submitterKey,
});
export type UnisonCredit = z.infer<typeof unisonCredit>;

export const unisonEntityTag = z.string().regex(/^(?:W\/)?"[!#-~]{1,120}"$/);
export const unisonLookupRequest = lyricLookupRequest.omit({ album: true }).extend({
  isrc: recordingIsrc,
  cache: z.strictObject({ etag: unisonEntityTag.optional() }).optional(),
});
export type UnisonLookupRequest = z.infer<typeof unisonLookupRequest>;

export const unisonLookupResponse = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("match"), id: z.number().int().positive(), lyrics: normalizedLyrics, credit: unisonCredit,
    etag: unisonEntityTag.optional(), ...matchDetails }),
  noMatch,
  limited,
  unavailable,
  timeout,
  z.strictObject({ kind: z.literal("pending"), retryAfterSeconds: z.number().int().positive() }),
  z.strictObject({ kind: z.literal("unchanged") }),
]);
export type UnisonLookupResult = z.infer<typeof unisonLookupResponse>;
