import { z } from "zod";

export function normalizedLyricsSchema(maxTimestampMs: number, allowUntimedTranscript = false) {
  const id = z.string().trim().min(1).max(300);
  const text = z.string().min(1).max(4000);
  const timestamp = z.number().int().min(0).max(maxTimestampMs);
  const interval = { startMs: timestamp, endMs: timestamp.optional() };
  const word = z.strictObject({ ...interval, text: z.string().min(1).max(500) });
  const metadata = {
    id,
    lane: z.strictObject({ id, kind: z.enum(["vocal", "background", "translation", "romanization"]) }).optional(),
    language: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,34}$/).optional(),
  };
  const line = z.discriminatedUnion("kind", [
    z.strictObject({ ...interval, ...metadata, kind: z.literal("line"), text }),
    z.strictObject({ ...interval, ...metadata, kind: z.literal("words"), words: z.tuple([word]).rest(word) }),
  ]);
  const plainLine = z.strictObject({ ...metadata, text });
  const annotation = plainLine.extend({ lane: z.strictObject({ id, kind: z.enum(["translation", "romanization"]) }) });
  return z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("timed"), lines: z.tuple([line]).rest(line),
      untimedTranscript: allowUntimedTranscript ? z.array(plainLine).min(1).max(1600).optional() : z.never().optional(),
      untimedAnnotations: z.array(annotation).min(1).max(1600).optional(),
    }),
    z.strictObject({ kind: z.literal("plain"), lines: z.array(plainLine).max(1600) }),
  ]);
}
