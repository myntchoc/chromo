import { Buffer } from "node:buffer";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Env } from "../server/env";

const sessionCookie = "__Host-ChromoPreview=";
const noStore = { "cache-control": "no-store" };

export const onRequest: PagesFunction<Env> = async ({ request, env, next }) => {
  if (env.APP_ENV !== "preview") return next();
  const url = new URL(request.url);
  if (url.origin !== env.APP_URL) {
    return new Response("Forbidden", { status: 403, headers: noStore });
  }

  const digest = env.PREVIEW_ACCESS_DIGEST;
  if (!digest || !/^[a-f0-9]{64}$/.test(digest)) {
    return new Response("Preview access is unavailable", { status: 503, headers: noStore });
  }

  // shortcut: one owner-managed preview passcode, use identity-based access before inviting preview users.
  const key = Buffer.from(digest, "hex");
  const session = createHmac("sha256", key).update("chromo-preview-session").digest();
  const cookie = request.headers.get("cookie")?.split(/;\s*/)
    .find((entry) => entry.startsWith(sessionCookie))?.slice(sessionCookie.length);
  const authorization = request.headers.get("authorization");
  const hasCookie = cookie && /^[a-f0-9]{64}$/.test(cookie) &&
    timingSafeEqual(Buffer.from(cookie, "hex"), session);
  const hasPasscode = authorization?.startsWith("Basic ") && authorization.length <= 128 &&
    timingSafeEqual(createHash("sha256").update(authorization).digest(), key);

  if (!hasCookie && !hasPasscode) {
    return new Response("Preview sign-in required", {
      status: 401,
      headers: { ...noStore, "www-authenticate": 'Basic realm="Chromo preview", charset="UTF-8"' },
    });
  }

  const upstream = await next();
  const response = new Response(upstream.body, upstream);
  response.headers.set("cache-control", "private, no-store");
  if (url.pathname === "/import/spotify") response.headers.set("referrer-policy", "no-referrer");
  if (!hasCookie) {
    response.headers.append("set-cookie", `${sessionCookie}${session.toString("hex")}; Path=/; Secure; HttpOnly; SameSite=Lax`);
  }
  return response;
};
