import { z } from "zod";

export const userId = z.string().regex(/^user_[A-Za-z0-9]+$/).max(128).brand<"ClerkUserId">();
export type UserId = z.infer<typeof userId>;

export const themeIntensity = z.enum(["auto", "low", "high"]);
export const lyricProviderId = z.enum(["demo-studio", "demo-line", "lrclib", "unison", "lrc-red"]);
export type LyricProviderId = z.infer<typeof lyricProviderId>;
const disabledLyricProviders = z.array(lyricProviderId).max(lyricProviderId.options.length)
  .refine((items) => new Set(items).size === items.length);

const basePreferences = z.strictObject({
  preferWordSync: z.boolean(),
  providerPriority: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)).max(20)
    .refine((items) => new Set(items).size === items.length),
  manualLyricOffsetMs: z.number().int().min(-30_000).max(30_000),
  reducedMotion: z.boolean(),
  themeIntensity,
});

const readabilityPreferences = basePreferences.extend({
  highContrast: z.boolean(),
  preferReadingFont: z.boolean(),
});

export const preferences = readabilityPreferences.extend({ disabledLyricProviders });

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
  highContrast: false,
  preferReadingFont: false,
  disabledLyricProviders: [],
};
export const identityResponse = z.object({ userId, profileCreatedAt: z.iso.datetime() });

const preferenceMetadata = {
  preferencesVersion: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime().nullable(),
};
export const savedPreferencesResponse = preferences.extend(preferenceMetadata);
export const originalPreferencesResponse = basePreferences.extend(preferenceMetadata);
export const readabilityPreferencesResponse = readabilityPreferences.extend(preferenceMetadata);
export const storedPreferences = basePreferences.extend({
  highContrast: preferences.shape.highContrast.default(defaultPreferences.highContrast),
  preferReadingFont: preferences.shape.preferReadingFont.default(defaultPreferences.preferReadingFont),
  disabledLyricProviders: disabledLyricProviders.default(defaultPreferences.disabledLyricProviders),
});
