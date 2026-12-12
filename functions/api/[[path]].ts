import { handleApi } from "../../server/api";
import type { Env } from "../../server/env";

export const onRequest: PagesFunction<Env> = (context) =>
  handleApi(context.request, context.env, undefined, (task) => context.waitUntil(task));
