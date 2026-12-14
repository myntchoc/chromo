import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { buildCandidate, checkEntryAsset, verifyCandidate, wrangler } from "./pages-candidate.mjs";

// Use the same local emulator pinned by Wrangler. Its Pages dev wrapper
// injects middleware even with --no-bundle, so load the built module directly.
const { Miniflare, convertV4MiniflareOptions } = createRequire(wrangler)("miniflare");
const [target, output] = process.argv.slice(2);
assert.ok(output, "Supply a dedicated Pages candidate output directory");
const directory = resolve(output);
const dist = join(directory, "dist");
const candidate = await buildCandidate(directory, target, process.env.VITE_CLERK_PUBLISHABLE_KEY);
assert.equal(target, "preview", "This branch packages hosted dev");
const routes = JSON.parse(await readFile(join(dist, "_routes.json"), "utf8"));
assert.deepEqual(routes, { version: 1, include: ["/*"], exclude: [] });

const origin = "https://candidate.chromo.invalid";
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
  bindings: { APP_ENV: target, APP_URL: origin },
  serviceBindings: { ASSETS: assets },
  outboundService: () => new Response(null, { status: 503 }),
}));

try {
  const request = (path) => worker.dispatchFetch(new URL(path, origin).href);
  const health = await request("/api/health");
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, "ok");
  // The canonical preview stays public while the immutable hostname stays blocked.
  assert.equal((await request("https://immutable.chromo.invalid/api/health")).status, 403);
  const anonymous = await request("/api/me");
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).error.code, "authentication_required");
  assert.equal((await request("/account")).status, 200);
  assert.equal((await request("/_worker.js/index.js")).status, 404);
  await checkEntryAsset(origin, dist, undefined, request);
  await writeFile(join(directory, "manifest.json"), `${JSON.stringify(candidate, null, 2)}\n`);
  await verifyCandidate(directory, target);
  console.log(`Verified ${target} candidate ${candidate.sha}`);
} finally {
  await worker.dispose();
}
