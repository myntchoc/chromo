import { z } from "zod";
import { userId } from "../shared/contracts";

export interface Env {
  APP_ENV?: string;
  APP_URL?: string;
  PREVIEW_ACCESS_DIGEST?: string;
  ALLOWED_ORIGINS?: string;
  DATABASE_URL?: string;
  NEON_DATABASE_HOST?: string;
  CLERK_PUBLISHABLE_KEY?: string;
  CLERK_SECRET_KEY?: string;
  CLERK_JWT_KEY?: string;
  CLERK_ISSUER?: string;
  CLERK_JWT_AUDIENCE?: string;
  ENABLE_EMAIL_SENDING?: string;
  EMAIL_TEST_USER_ID?: string;
  EMAIL_TEST_RECIPIENT?: string;
  EMAIL_TEST_RUN_ID?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  PLAYLIST_IMPORT_USER_ID?: string;
  TYPOGRAPHY_MUSICBRAINZ_ACCESS?: string;
  TYPOGRAPHY_MUSICBRAINZ_CONTACT?: string;
  TYPOGRAPHY_RECOGNITION_QUEUE?: Queue<string>;
  TAVILY_API_KEY?: string;
  YOUTUBE_DATA_API_KEY?: string;
  ENABLE_PUBLIC_YOUTUBE_IMPORT?: string;
  ENABLE_YOUTUBE_ALBUM_ARTWORK?: string;
  ENABLE_PRIVATE_YOUTUBE_IMPORT?: string;
  YOUTUBE_OAUTH_CLIENT_ID?: string;
  YOUTUBE_OAUTH_CLIENT_SECRET?: string;
  APPLE_MUSIC_DEVELOPER_TOKEN?: string;
  APPLE_MUSIC_WEB_DEVELOPER_TOKEN?: string;
  ENABLE_APPLE_MUSIC_LIBRARY_IMPORT?: string;
  SPOTIFY_CLIENT_ID?: string;
  ENABLE_SPOTIFY_PLAYLIST_IMPORT?: string;
  LYRIC_LOOKUP_USER_ID?: string;
  ENABLE_LRCLIB_LOOKUP?: string;
  ENABLE_PUBLIC_YOUTUBE_LYRIC_SYNC?: string;
  ENABLE_UNISON_LOOKUP?: string;
  LRC_RED_CONTACT_EMAIL?: string;
}

const isLoopback = (url: URL) => ["localhost", "127.0.0.1"].includes(url.hostname);
const origin = z.string().refine((value) => {
  const url = URL.parse(value);
  return url !== null && value === url.origin && (url.protocol === "https:" ||
    (url.protocol === "http:" && isLoopback(url)));
});
const appEnvironment = z.enum(["local", "preview", "production"]);
const authBindings = z.object({
  APP_ENV: appEnvironment,
  APP_URL: origin,
  ALLOWED_ORIGINS: z.string().transform((value) => value.split(",").map((entry) => entry.trim()))
    .pipe(z.array(origin).min(1)),
  CLERK_PUBLISHABLE_KEY: z.string().regex(/^pk_(test|live)_\S+$/),
  CLERK_SECRET_KEY: z.string().regex(/^sk_(test|live)_\S+$/),
  CLERK_JWT_KEY: z.string().trim().regex(/^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----$/).optional(),
  CLERK_ISSUER: origin.refine((value) => value.startsWith("https://")),
  CLERK_JWT_AUDIENCE: z.string().min(1).optional(),
}).superRefine((value, ctx) => {
  const mode = value.APP_ENV === "production" ? "live" : "test";
  const local = value.APP_ENV === "local";
  const matchesMode = value.CLERK_PUBLISHABLE_KEY.startsWith(`pk_${mode}_`) &&
    value.CLERK_SECRET_KEY.startsWith(`sk_${mode}_`);
  if (!matchesMode ||
    !value.ALLOWED_ORIGINS.includes(value.APP_URL) ||
    value.ALLOWED_ORIGINS.some((entry) => {
      const url = URL.parse(entry);
      return !url || isLoopback(url) !== local;
    })) {
    ctx.addIssue({ code: "custom", message: "Invalid Clerk environment or app origin" });
  }
});
export type AuthEnv = z.infer<typeof authBindings>;

const neonHost = z.string().regex(/^ep-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.neon\.tech$/);
export const neonDatabaseUrl = z.string().transform((value, ctx) => {
  const url = URL.parse(value);
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) ||
    !neonHost.safeParse(url.hostname).success || !url.username || !url.password ||
    url.pathname.length <= 1 || url.port || url.hash || url.searchParams.get("sslmode") !== "require") {
    ctx.addIssue({ code: "custom", message: "Invalid Neon database URL" });
    return z.NEVER;
  }

  const options = new URLSearchParams();
  for (const [name, setting] of url.searchParams) {
    if ((name !== "sslmode" && name !== "channel_binding") || setting !== "require" || options.has(name)) {
      ctx.addIssue({ code: "custom", message: "Unsupported or repeated Neon URL option" });
      return z.NEVER;
    }
    options.set(name, setting);
  }
  url.search = options.toString();
  return url.href;
});

const databaseBindings = z.object({
  DATABASE_URL: neonDatabaseUrl,
  NEON_DATABASE_HOST: neonHost,
}).refine((value) => URL.parse(value.DATABASE_URL)?.hostname === value.NEON_DATABASE_HOST);

const mailBindings = z.object({
  EMAIL_TEST_USER_ID: userId,
  EMAIL_TEST_RECIPIENT: z.email(),
  EMAIL_TEST_RUN_ID: z.uuid(),
  RESEND_API_KEY: z.string().regex(/^re_\S+$/),
  RESEND_FROM_EMAIL: z.email(),
});
export type MailEnv = z.infer<typeof mailBindings>;

export function parseAuthEnv(env: Env) {
  return authBindings.safeParse(env);
}

export function parseDatabaseEnv(env: Env) {
  return databaseBindings.safeParse(env);
}

export function parseMailEnv(env: Env) {
  return env.APP_ENV === "local" && env.ENABLE_EMAIL_SENDING === "true"
    ? mailBindings.safeParse(env)
    : null;
}

const youtubeDataKey = z.string().regex(/^[a-zA-Z0-9_-]{20,128}$/);
const appleMusicToken = z.string().max(4096).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

export function appleMusicWebToken(env: Env, origin: string) {
  const check = appleMusicToken.safeParse(env.APPLE_MUSIC_WEB_DEVELOPER_TOKEN);
  if (!check.success || check.data === env.APPLE_MUSIC_DEVELOPER_TOKEN) return undefined;
  const [header, payload] = check.data.split(".");
  if (!header || !payload) return undefined;
  const now = Math.floor(Date.now() / 1000);
  const decode = (part: string) => JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as unknown;
  // Apple verifies the signature. This check limits which server binding may be sent to the browser.
  try {
    const jwtHeader = z.object({ alg: z.literal("ES256") }).safeParse(decode(header));
    const claims = z.object({
      origin: z.tuple([z.literal(origin)]),
      exp: z.number().int().gt(now),
    }).safeParse(decode(payload));
    if (jwtHeader.success && claims.success) return check.data;
  } catch {
    return undefined;
  }
}

export const protectedPlaylistPreviewOrigin = "https://dev.chromo-dev.pages.dev";

export function parsePlaylistImportEnv(env: Env) {
  const previewOrLocal = env.APP_ENV === "local" || env.APP_ENV === "preview";
  const productionPublicYouTube = env.APP_ENV === "production" && env.ENABLE_PUBLIC_YOUTUBE_IMPORT === "true";
  const productionSpotify = env.APP_ENV === "production" && env.ENABLE_SPOTIFY_PLAYLIST_IMPORT === "true";
  if (!previewOrLocal && !productionPublicYouTube && !productionSpotify) return null;
  const owner = userId.safeParse(env.PLAYLIST_IMPORT_USER_ID);
  if (!owner.success) return null;
  const youtube = youtubeDataKey.safeParse(env.YOUTUBE_DATA_API_KEY);
  const youtubeOAuth = previewOrLocal && env.ENABLE_PRIVATE_YOUTUBE_IMPORT === "true"
    ? z.object({
      YOUTUBE_OAUTH_CLIENT_ID: z.string().max(180).regex(/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/),
      YOUTUBE_OAUTH_CLIENT_SECRET: z.string().min(16).max(256).regex(/^[a-zA-Z0-9_-]+$/),
    }).safeParse(env) : null;
  const apple = appleMusicToken.safeParse(env.APPLE_MUSIC_DEVELOPER_TOKEN);
  const spotify = z.string().regex(/^[a-f0-9]{32}$/i).safeParse(env.SPOTIFY_CLIENT_ID);
  return {
    owner: owner.data,
    youtubeKey: (previewOrLocal || productionPublicYouTube) && youtube.success ? youtube.data : undefined,
    publicYouTubeForAll: productionPublicYouTube && youtube.success,
    publicYouTubePreview: env.APP_ENV === "preview" && env.APP_URL === protectedPlaylistPreviewOrigin &&
      env.ENABLE_PUBLIC_YOUTUBE_IMPORT === "true" && youtube.success,
    youtubeOAuth: youtubeOAuth?.success ? { clientId: youtubeOAuth.data.YOUTUBE_OAUTH_CLIENT_ID, secret: youtubeOAuth.data.YOUTUBE_OAUTH_CLIENT_SECRET } : undefined,
    appleToken: previewOrLocal && apple.success ? apple.data : undefined,
    allowAppleLibrary: previewOrLocal && env.ENABLE_APPLE_MUSIC_LIBRARY_IMPORT === "true",
    spotifyClientId: (previewOrLocal || productionSpotify) && spotify.success ? spotify.data : undefined,
  };
}

export function youtubeLyricLookupOwner(env: Env) {
  if (env.ENABLE_PUBLIC_YOUTUBE_LYRIC_SYNC !== "true") return undefined;
  const imports = parsePlaylistImportEnv(env);
  return imports?.youtubeKey ? imports.owner : undefined;
}

export function lyricLookupOwner(env: Env, provider: "lrclib" | "unison" = "lrclib") {
  const enabled = provider === "unison" ? env.ENABLE_UNISON_LOOKUP : env.ENABLE_LRCLIB_LOOKUP;
  if ((env.APP_ENV !== "local" && env.APP_ENV !== "preview") || enabled !== "true") return undefined;
  const parsed = userId.safeParse(env.LYRIC_LOOKUP_USER_ID);
  return parsed.success ? parsed.data : undefined;
}
