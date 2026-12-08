import { z } from "zod";

export const userId = z.string().regex(/^user_[A-Za-z0-9]+$/).max(128).brand<"ClerkUserId">();
export type UserId = z.infer<typeof userId>;

export const themeIntensity = z.enum(["auto", "low", "high"]);

const preferences = z.strictObject({
  preferWordSync: z.boolean(),
  providerPriority: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)).max(20)
    .refine((items) => new Set(items).size === items.length),
  manualLyricOffsetMs: z.number().int().min(-30_000).max(30_000),
  reducedMotion: z.boolean(),
  themeIntensity,
});

export type Preferences = z.infer<typeof preferences>;
export const preferencesPatch = preferences.partial().refine(
  (value) => Object.keys(value).length > 0,
);
export type PreferencesPatch = z.infer<typeof preferencesPatch>;
export const defaultPreferences: Preferences = {
  preferWordSync: true,
  providerPriority: [],
  manualLyricOffsetMs: 0,
  reducedMotion: false,
  themeIntensity: "auto",
};
export const identityResponse = z.object({ userId, profileCreatedAt: z.iso.datetime() });
