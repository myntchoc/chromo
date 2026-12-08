import { version } from "../package.json";
import { preferencesPatch, type UserId } from "../shared/contracts";
import { authenticate } from "./auth";
import { neonRepository, type Repository } from "./db/repository";
import { resendTestMailer, type TestMailer } from "./email";
import { type AuthEnv, type Env, type MailEnv, parseAuthEnv, parseDatabaseEnv, parseMailEnv } from "./env";

export interface ApiServices {
  authenticate(request: Request, env: AuthEnv): Promise<UserId | null>;
  repository(url: string): Repository;
  mailer(env: MailEnv): TestMailer;
}

const services: ApiServices = {
  authenticate,
  repository: neonRepository,
  mailer: resendTestMailer,
};

const methods = new Map([
  ["/api/health", ["GET"]],
  ["/api/me", ["GET"]],
  ["/api/preferences", ["GET", "PATCH"]],
  ["/api/email/test", ["POST"]],
]);

async function readJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 4096) return undefined;
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return undefined;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function handleApi(request: Request, env: Env, api = services): Promise<Response> {
  const requestId = crypto.randomUUID();
  const url = new URL(request.url);
  const path = url.pathname;
  const headers = new Headers({
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-request-id": requestId,
  });
  const error = (status: number, code: string) =>
    Response.json({ error: { code, requestId } }, { status, headers });
  const json = (body: object, status = 200) => Response.json(body, { status, headers });

  const allowedMethods = methods.get(path);
  const mail = path === "/api/email/test" ? parseMailEnv(env) : null;
  if (!allowedMethods || (path === "/api/email/test" && !mail)) return error(404, "not_found");
  if (!allowedMethods.includes(request.method)) {
    headers.set("allow", allowedMethods.join(", "));
    return error(405, "method_not_allowed");
  }
  if (path === "/api/health") return json({ status: "ok", version });
  if (!request.headers.has("authorization")) return error(401, "authentication_required");

  const auth = parseAuthEnv(env);
  if (!auth.success) return error(503, "authentication_unavailable");
  const origin = request.headers.get("origin");
  if (!auth.data.ALLOWED_ORIGINS.includes(url.origin) || (origin !== null && origin !== url.origin)) {
    return error(403, "origin_not_allowed");
  }
  try {
    const owner = await api.authenticate(request, auth.data);
    if (!owner) return error(401, "authentication_required");
    if (mail && !mail.success) return error(503, "email_unavailable");
    if (mail?.success && owner !== mail.data.EMAIL_TEST_USER_ID) return error(403, "forbidden");

    const database = parseDatabaseEnv(env);
    if (!database.success) return error(503, "database_unavailable");
    const repository = api.repository(database.data.DATABASE_URL);
    if (path === "/api/me") {
      const createdAt = await repository.ensureProfile(owner);
      return json({ userId: owner, profileCreatedAt: createdAt.toISOString() });
    }
    if (mail?.success) {
      const key = `chromo/test/${mail.data.EMAIL_TEST_RUN_ID}`;
      const reservation = await repository.reserveTestEmail(owner, key);
      if (!reservation.created) return json({ status: reservation.status });
      const result = await api.mailer(mail.data).send(key);
      if (result.kind === "unknown") return error(502, "email_outcome_unknown");
      if (result.kind === "rejected") {
        await repository.recordTestEmail(key, { status: "failed" });
        return error(502, "email_rejected");
      }
      await repository.recordTestEmail(key, { status: "accepted", messageId: result.messageId });
      return json({ status: "accepted" }, 202);
    }
    if (request.method === "GET") return json(await repository.getPreferences(owner));

    const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (contentType !== "application/json") return error(415, "unsupported_media_type");
    const patch = preferencesPatch.safeParse(await readJson(request));
    if (!patch.success) return error(400, "invalid_preferences");
    return json(await repository.updatePreferences(owner, patch.data));
  } catch {
    console.error(JSON.stringify({ event: "api_failure", route: path, requestId }));
    return error(500, "internal_error");
  }
}
