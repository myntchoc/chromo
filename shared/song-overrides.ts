import { z } from "zod";

export const songThemes = z.enum(["blue-hour", "paper-sun", "afterimage"]);
export const maxTimingOffsetMs = 30_000;
export const demoSongSources: Readonly<Record<string, readonly string[]>> = {
  "porch-light": ["demo-original", "demo-line"],
  "window-open": ["demo-original", "demo-line"],
  signal: ["demo-original"],
  postcard: ["demo-original"],
  horizon: [],
};

const fields = new Map<string, z.ZodType<string | number>>();
for (const [asset, sources] of Object.entries(demoSongSources)) {
  fields.set(`${asset}:theme`, songThemes);
  if (sources.length) fields.set(`${asset}:pin`, z.enum(sources));
  for (const source of sources) {
    if (asset !== "postcard") fields.set(`${asset}:offset:${source}`, z.number().int().min(-maxTimingOffsetMs).max(maxTimingOffsetMs));
  }
}
export const songOverrideFields = [...fields.keys()];
const value = z.union([z.string().max(32), z.number().int()]);
function validField(key: string, entry: string | number | null) {
  const field = fields.get(key);
  return field !== undefined && (entry === null || field.safeParse(entry).success);
}
export const songOverrideValues = z.record(z.string(), value)
  .refine((values) => Object.entries(values).every(([key, entry]) => validField(key, entry)));
export const songOverridePatch = z.record(z.string(), value.nullable())
  .refine((values) => Object.keys(values).length > 0 && Object.entries(values).every(([key, entry]) => validField(key, entry)));
export const saveSongOverrides = z.strictObject({ changes: songOverridePatch, initialize: z.literal(true).optional() });
export const savedSongOverrides = z.strictObject({ initialized: z.boolean(), overrides: songOverrideValues });
export type SongOverridePatch = z.infer<typeof songOverridePatch>;
export type SongOverrideValues = z.infer<typeof songOverrideValues>;
export type SavedSongOverrides = z.infer<typeof savedSongOverrides>;
