import type { Env } from "../server/env";

export const onRequest: PagesFunction<Env> = async ({ request, env, next }) => {
  if (env.APP_ENV !== "preview") return next();

  const url = new URL(request.url);
  if (url.origin !== env.APP_URL) {
    return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
  }

  const upstream = await next();
  const response = new Response(upstream.body, upstream);
  response.headers.set("cache-control", "private, no-store");
  if (url.pathname === "/import/spotify") response.headers.set("referrer-policy", "no-referrer");
  return response;
};
