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
