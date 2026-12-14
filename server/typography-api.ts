import { z } from "zod";
import type { UserId } from "../shared/contracts";
import { assetHash, feedbackRequest, fontId, overrideRequest, releaseReference, typographyRole } from "../shared/typography";
import type { typographyRepository } from "./db/typography";
import { readBoundedJson } from "./read-json";
import { fetchSourceFont } from "./typography-source-font";

export const typographyPublicPaths = new Set(["/api/typography/profile", "/api/typography/catalog", "/api/typography/cover-fonts", "/api/typography/font", "/api/typography/asset"]);
export const typographyPrivatePaths = new Set(["/api/typography/override", "/api/typography/feedback"]);

type Repository = ReturnType<typeof typographyRepository>;
const overrideReleases = z.tuple([fontId]).rest(fontId).refine((releases) =>
  releases.length <= 4 && new Set(releases).size === releases.length);

export async function handleTypography(
  request: Request, repository: Repository, headers: Headers, owner?: UserId,
  dispatch?: (jobId: string) => Promise<void>,
  sourceDiscovery?: Parameters<Repository["profile"]>[3], allowYoutubeArtwork = false,
) {
  const url = new URL(request.url);
  const invalid = () => Response.json({ error: { code: "invalid_typography_request" } }, { status: 400, headers });
  const missing = () => Response.json({ error: { code: "typography_not_found" } }, { status: 404, headers });
  const json = (data: unknown, cacheSeconds = 0) => {
    if (cacheSeconds) headers.set("cache-control", `public, max-age=${cacheSeconds}`);
    return Response.json(data, { headers });
  };

  if (url.pathname === "/api/typography/profile") {
    const providers = url.searchParams.getAll("provider");
    const ids = url.searchParams.getAll("id");
    if (providers.length !== ids.length || providers.length === 0 || providers.length > 8) return invalid();
    const references = z.tuple([releaseReference]).rest(releaseReference).safeParse(
      providers.map((provider, index) => ({ provider, id: ids[index] })),
    );
    if (!references.success) return invalid();
    const [reference, ...corroborating] = references.data;
    const profile = await repository.profile(reference, corroborating, dispatch, sourceDiscovery, allowYoutubeArtwork);
    headers.set("cache-control", "no-store");
    return json({ profile });
  }
  if (url.pathname === "/api/typography/catalog") {
    const query = z.string().trim().max(80).safeParse(url.searchParams.get("q") ?? "");
    const after = fontId.optional().safeParse(url.searchParams.get("after") ?? undefined);
    return query.success && after.success ? json(await repository.catalog(query.data, after.data), 30) : invalid();
  }
  if (url.pathname === "/api/typography/cover-fonts") {
    return json(await repository.coverFontCatalog(), 30);
  }
  if (url.pathname === "/api/typography/font") {
    const id = fontId.safeParse(url.searchParams.get("id"));
    if (!id.success) return invalid();
    const font = await repository.font(id.data);
    return font ? json({ font }, 60) : missing();
  }
  if (url.pathname === "/api/typography/asset") {
    const id = assetHash.safeParse(url.searchParams.get("hash"));
    if (!id.success) return invalid();
    const asset = await repository.asset(id.data);
    const source = asset ? undefined : await repository.sourceFont(id.data);
    if (!asset && !source) return missing();
    headers.set("cache-control", "private, no-cache");
    const etag = `"${id.data}"`;
    headers.set("etag", etag);
    headers.set("content-security-policy", "default-src 'none'; sandbox");
    const validators = request.headers.get("if-none-match")?.matchAll(/(?:^|,)\s*(\*|(?:W\/)?"[^"]*")\s*(?=,|$)/g);
    if (validators && Array.from(validators, ([, tag]) => tag).some((tag) =>
      tag === "*" || tag === etag || tag === `W/${etag}`)) {
      return new Response(null, { status: 304, headers });
    }
    if (asset) {
      headers.set("content-type", asset.contentType === "text/plain" ? "text/plain; charset=utf-8" : asset.contentType);
      return new Response(Uint8Array.from(atob(asset.bytesBase64), (char) => char.charCodeAt(0)), { headers });
    }
    const loaded = source && await fetchSourceFont(source);
    if (!loaded) return Response.json({ error: { code: "typography_provider_unavailable" } }, { status: 503, headers });
    headers.set("content-type", loaded.contentType);
    return new Response(loaded.bytes.buffer, { headers });
  }

  if (!owner) return Response.json({ error: { code: "authentication_required" } }, { status: 401, headers });
  if (request.method === "GET") {
    const releases = overrideReleases.safeParse(url.searchParams.getAll("release"));
    const role = typographyRole.safeParse(url.searchParams.get("role"));
    if (!releases.success || !role.success) return invalid();
    if (releases.data.length === 1) return json(await repository.getOverride(owner, releases.data[0], role.data));
    return json({ overrides: await repository.getOverrides(owner, releases.data, role.data) });
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return Response.json({ error: { code: "unsupported_media_type" } }, { status: 415, headers });
  }
  const body = await readBoundedJson(request, 4096);
  if (url.pathname === "/api/typography/feedback") {
    const feedback = feedbackRequest.safeParse(body);
    if (!feedback.success) return invalid();
    const id = await repository.feedback(owner, feedback.data);
    return id ? Response.json({ id }, { status: 201, headers }) :
      Response.json({ error: { code: "typography_feedback_limit" } }, { status: 429, headers });
  }
  const update = overrideRequest.safeParse(body);
  if (!update.success) return invalid();
  const { release, role, value } = update.data;
  const result = await repository.saveOverride(owner, release, role, value);
  return result ? json(result) : invalid();
}
