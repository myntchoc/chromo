import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { buildPagesAssets } from "./pages-build-assets.mjs";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const wrangler = resolve("node_modules/wrangler/bin/wrangler.js");

export function remoteBranchTip(branch) {
  const ref = `refs/heads/${branch}`;
  const [sha, actualRef] = execFileSync("git", ["ls-remote", "--exit-code", "origin", ref], {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 15_000,
  }).trim().split("\t");
  assert.equal(actualRef, ref, "Expected the requested remote branch ref");
  assert.match(sha ?? "", /^[a-f0-9]{40}$/, "Expected a valid GitHub branch SHA");
  return sha;
}

async function inventory(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    assert.ok(entry.isFile() || entry.isDirectory(), "Candidate contains a special file");
  }
  const files = entries.filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name))).sort();
  return Object.fromEntries(await Promise.all(files.map(async (file) =>
    [file, sha256(await readFile(join(root, file)))],
  )));
}

async function identity(target) {
  assert.ok(target === "preview" || target === "production", "Unknown Pages target");
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert.equal(process.env.GITHUB_SHA, sha, "Checkout revision differs from pipeline revision");
  assert.equal(process.env.CHROMO_CONFIG_SHA, sha, "Pipeline config revision differs from checkout");
  const lock = await readFile("package-lock.json");
  const { compatibility_date, compatibility_flags } = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
  assert.ok(compatibility_flags.includes("fetch_redirect_error"), "Pages redirect protection is required");
  return {
    target, sha, configSha: process.env.CHROMO_CONFIG_SHA,
    node: process.version, lock: sha256(lock), wrangler: JSON.parse(lock).packages["node_modules/wrangler"].version,
    compatibility_date, compatibility_flags,
  };
}

export async function buildCandidate(directory, target, clerkKey) {
  const metadata = await identity(target);
  const dist = resolve(directory, "dist");
  assert.match(clerkKey ?? "", target === "preview" ? /^pk_test_\S+$/ : /^pk_live_\S+$/, "Missing target Clerk public key");
  await buildPagesAssets(dist, target, clerkKey);
  execFileSync(process.execPath, [
    wrangler, "pages", "functions", "build", "functions", "--outdir", join(dist, "_worker.js"),
    "--compatibility-date", metadata.compatibility_date,
    ...metadata.compatibility_flags.flatMap((flag) => ["--compatibility-flags", flag]),
  ], { stdio: "inherit", env: { PATH: process.env.PATH, WRANGLER_SEND_METRICS: "false" } });
  return { ...metadata, clerkKeyHash: sha256(clerkKey), files: await inventory(dist) };
}

export async function verifyCandidate(directory, target) {
  const dist = resolve(directory, "dist");
  const { files, clerkKeyHash, ...metadata } = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
  assert.deepEqual(metadata, await identity(target), "Candidate identity or toolchain mismatch");
  assert.match(clerkKeyHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(await inventory(dist), files, "Pages candidate files differ from the tested bundle");
  for (const file of ["index.html", "_routes.json", join("_worker.js", "index.js")]) {
    assert.ok(Object.hasOwn(files, file), `Required candidate file missing: ${file}`);
  }
  return { ...metadata, dist, files, clerkKeyHash };
}

export function checkPagesSource(project, deployments) {
  const config = project.source?.config;
  const recent = deployments.slice(0, 10).map((deployment) => ({
    id: deployment.id, trigger: deployment.deployment_trigger?.type, branch: deployment.deployment_trigger?.metadata?.branch,
    sha: deployment.deployment_trigger?.metadata?.commit_hash,
  }));
  console.log(JSON.stringify({
    project: project.name, source: project.source?.type ?? "direct-upload",
    productionBuilds: config?.production_deployments_enabled, previewBuilds: config?.preview_deployment_setting, recent,
  }));
  assert.ok(!project.source || (config?.production_deployments_enabled === false && config.preview_deployment_setting === "none"),
    "Disable automatic Pages Git builds before enabling the CircleCI deploy job");
}

export async function checkEntryAsset(origin, dist, headers, request = fetch) {
  const index = await readFile(join(dist, "index.html"), "utf8");
  const path = index.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(path, "Candidate has no browser entry asset");
  const options = { headers, redirect: "error", signal: AbortSignal.timeout(10_000) };
  const home = await request(origin, options);
  assert.equal(home.status, 200);
  assert.ok((await home.text()).includes(`src="${path}"`), "Pages served a different entry point");
  const asset = await request(origin + path, options);
  assert.equal(asset.status, 200);
  assert.equal(sha256(Buffer.from(await asset.arrayBuffer())), sha256(await readFile(join(dist, path))),
    "Pages entry asset differs from the candidate");
}
