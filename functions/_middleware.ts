import type { Env } from "../server/env";

export const onRequest: PagesFunction<Env> = ({ request, env, next }) => {
  if (env.APP_ENV === "preview" && new URL(request.url).origin !== env.APP_URL) {
    return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
  }
  return next();
};
