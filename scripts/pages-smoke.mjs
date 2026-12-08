import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, readdir, rm, symlink } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import packageInfo from "../package.json" with { type: "json" };

const preview = process.argv.includes("--preview");
const project = await mkdtemp(join(tmpdir(), "chromo-pages-"));
const assets = join(project, "dist");
const canaries = {
  DATABASE_URL: `postgresql://smoke:chromo-canary-${randomUUID()}@example.invalid/db`,
  CLERK_SECRET_KEY: `sk_test_chromo_canary_${randomUUID()}`,
  RESEND_API_KEY: `re_chromo_canary_${randomUUID()}`,
};
let pages;
let logs = "";

try {
  execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--outDir", assets, "--emptyOutDir"], {
    env: {
      ...process.env,
      ...canaries,
      VITE_CLERK_PUBLISHABLE_KEY: preview ? `pk_test_${Buffer.from("clerk.example.test$").toString("base64")}` : "",
      CF_PAGES: preview ? "1" : "0",
      CHROMO_BUILD_ENV: preview ? "preview" : "local",
    },
    stdio: "inherit",
  });
  for (const asset of await readdir(assets, { recursive: true, withFileTypes: true })) {
    if (!asset.isFile()) continue;
    const source = await readFile(join(asset.parentPath, asset.name), "utf8");
    for (const secret of Object.values(canaries)) assert.ok(!source.includes(secret), "Server binding in browser bundle");
  }

  await Promise.all([
    ...["functions", "server", "shared", "package.json", "tsconfig.json", "wrangler.jsonc"].map((path) =>
      cp(path, join(project, path), { recursive: true })),
    symlink(resolve("node_modules"), join(project, "node_modules"), "junction"),
  ]);
  const previewPasscode = `Basic ${Buffer.from(`preview:${randomUUID()}`).toString("base64")}`;
  const previewDigest = createHash("sha256").update(previewPasscode).digest("hex");
  let port = 0;
  if (preview) {
    const listener = createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    port = listener.address().port;
    await new Promise((done) => listener.close(done));
  }
  pages = spawn(process.execPath, [
    resolve("node_modules/wrangler/bin/wrangler.js"), "pages", "dev",
    "--ip", "127.0.0.1", "--port", String(port), "--show-interactive-dev-session=false",
    ...(preview ? [
      "--binding", "APP_ENV=preview",
      "--binding", `APP_URL=http://127.0.0.1:${port}`,
      "--binding", `PREVIEW_ACCESS_DIGEST=${previewDigest}`,
    ] : []),
  ], { cwd: project, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [pages.stdout, pages.stderr]) stream.on("data", (chunk) => { logs += String(chunk); });
  let baseUrl;
  for (let attempt = 0; attempt < 120 && pages.exitCode === null; attempt++) {
    baseUrl = logs.match(/Ready on (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    if (baseUrl) break;
    await delay(250);
  }
  assert.ok(baseUrl, "Pages runtime did not become ready");


  if (preview) {
    const index = await readFile(join(assets, "index.html"), "utf8");
    const script = index.match(/src="([^"]+\.js)"/)?.[1];
    assert.ok(script);
    for (const path of ["/", "/account", "/api/health", script]) {
      const elsewhere = await fetch(`http://localhost:${port}${path}`, { headers: { authorization: previewPasscode } });
      assert.equal(elsewhere.status, 403, path);

      const anonymous = await fetch(baseUrl + path);
      assert.equal(anonymous.status, 401, path);
      assert.match(anonymous.headers.get("www-authenticate") ?? "", /^Basic /);
      assert.equal(anonymous.headers.get("cache-control"), "no-store");
    }
    const rejected = await fetch(`${baseUrl}/account`, { headers: { authorization: "Basic aW52YWxpZA==" } });
    assert.equal(rejected.status, 401);
    const page = await fetch(`${baseUrl}/account`, {
      headers: { authorization: previewPasscode, Accept: "text/html", "Sec-Fetch-Mode": "navigate" },
    });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<title>Chromo<\/title>/);
    const setCookie = page.headers.get("set-cookie");
    assert.match(setCookie ?? "", /^__Host-ChromoPreview=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
    assert.equal(page.headers.get("cache-control"), "private, no-store");
    const cookie = setCookie.split(";")[0];
    const health = await fetch(`${baseUrl}/api/health`, { headers: { cookie } });
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok", version: packageInfo.version });
    const identity = await fetch(`${baseUrl}/api/me`, { headers: { cookie, authorization: "Bearer test" } });
    assert.equal(identity.status, 503);
    assert.equal((await identity.json()).error.code, "authentication_unavailable");
    console.log("Pages preview smoke passed: canonical host, credential challenge, secure session, and Clerk bearer forwarding.");
  } else {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok", version: packageInfo.version });
    for (const path of ["/api", "/api/unknown", "/api/webhooks/clerk"]) {
      const response = await fetch(baseUrl + path);
      assert.equal(response.status, 404, path);
      assert.equal((await response.json()).error.code, "not_found");
    }
    const account = await fetch(`${baseUrl}/api/me`);
    assert.equal(account.status, 401);
    assert.equal((await account.json()).error.code, "authentication_required");
    assert.equal((await fetch(`${baseUrl}/api/me`, { headers: { authorization: "Bearer test" } })).status, 503);
    assert.equal((await fetch(`${baseUrl}/api/preferences`, { method: "PATCH" })).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/email/test`, { method: "POST" })).status, 404);
    const wrongMethod = await fetch(`${baseUrl}/api/health`, { method: "POST" });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "GET");

    const home = await fetch(baseUrl);
    assert.equal(home.status, 200);
    const index = await home.text();
    assert.match(index, /<title>Chromo<\/title>/);
    for (const path of ["/account", "/account/"]) {
      const deepLink = await fetch(baseUrl + path, { headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate" } });
      assert.equal(deepLink.status, 200, path);
      assert.equal(await deepLink.text(), index);
    }
    const script = index.match(/src="([^"]+\.js)"/)?.[1];
    assert.ok(script);
    assert.equal((await fetch(baseUrl + script)).status, 200);
    console.log("Pages smoke passed: health, JSON API routing, authorization gates, hidden mail, SPA deep links, JS asset, and bundle canaries.");
  }
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  if (pages && pages.exitCode === null && !pages.signalCode) {
    const exited = once(pages, "exit");
    pages.kill();
    await exited;
  }
  await rm(project, { recursive: true, force: true });
}
