import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { buildCandidate, checkEntryAsset, remoteBranchTip, sha256, verifyCandidate, wrangler } from "./pages-candidate.mjs";

// Use the same local emulator pinned by Wrangler. Its Pages dev wrapper
// injects middleware even with --no-bundle, so load the built module directly.
const { Miniflare, convertV4MiniflareOptions } = createRequire(wrangler)("miniflare");
const [target, output] = process.argv.slice(2);
assert.ok(output, "Supply a dedicated Pages candidate output directory");
if (target === "production" && process.env.CIRCLECI) {
  assert.equal(remoteBranchTip("main"), process.env.GITHUB_SHA, "Main advanced before the candidate build");
}
const directory = resolve(output);
const dist = join(directory, "dist");
const candidate = await buildCandidate(directory, target, process.env.VITE_CLERK_PUBLISHABLE_KEY);
const preview = target === "preview";
const routes = JSON.parse(await readFile(join(dist, "_routes.json"), "utf8"));
assert.deepEqual(routes, { version: 1, include: preview ? ["/*"] : ["/api", "/api/*"], exclude: [] });

const origin = "https://candidate.chromo.invalid";
const passcode = `Basic ${Buffer.from(`preview:${randomUUID()}`).toString("base64")}`;
const workerEntry = join("_worker.js", "index.js");

async function assets(request) {
  const path = new URL(request.url).pathname;
  const file = path.startsWith("/assets/") ? path.slice(1) : "index.html";
  if (path.startsWith("/_worker.js") || !Object.hasOwn(candidate.files, file)) {
    return new Response(null, { status: 404 });
  }
  return new Response(await readFile(join(dist, file)));
}

const worker = new Miniflare(convertV4MiniflareOptions({
  modules: [{ type: "ESModule", path: "index.js", contents: await readFile(join(dist, workerEntry), "utf8") }],
  compatibilityDate: candidate.compatibility_date,
  compatibilityFlags: candidate.compatibility_flags,
  bindings: { APP_ENV: target, ...(preview ? { APP_URL: origin, PREVIEW_ACCESS_DIGEST: sha256(passcode) } : {}) },
  serviceBindings: { ASSETS: assets },
  outboundService: () => new Response(null, { status: 503 }),
}));

try {
  let headers = preview ? { authorization: passcode } : undefined;
  function request(path, requestHeaders = headers) {
    const input = new URL(path, origin);
    const options = { headers: requestHeaders };
    return preview || input.pathname === "/api" || input.pathname.startsWith("/api/")
      ? worker.dispatchFetch(input.href, options) : assets(new Request(input, options));
  }
  if (preview) {
    for (const path of ["/", "/api/health", "/account"]) {
      assert.equal((await request(path, {})).status, 401, path);
    }
  }
  const health = await request("/api/health");
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, "ok");
  if (preview) {
    const session = health.headers.get("set-cookie");
    assert.match(session ?? "", /^__Host-ChromoPreview=[a-f0-9]{64};.*Secure; HttpOnly/);
    headers = { cookie: session.split(";")[0] };
    const bearer = await request("/api/me", { ...headers, authorization: "Bearer fixture" });
    assert.equal(bearer.status, 503);
    assert.equal((await bearer.json()).error.code, "authentication_unavailable");
  }
  const anonymous = await request("/api/me");
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).error.code, "authentication_required");
  assert.equal((await request("/account")).status, 200);
  assert.equal((await request("/_worker.js/index.js")).status, 404);
  await checkEntryAsset(origin, dist, headers, (url, options) => request(url, options.headers));
  await writeFile(join(directory, "manifest.json"), `${JSON.stringify(candidate, null, 2)}\n`);
  await verifyCandidate(directory, target);
  console.log(`Verified ${target} candidate ${candidate.sha}`);
} finally {
  await worker.dispose();
}
