import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { checkPagesSource, sha256, verifyCandidate } from "./pages-candidate.mjs";
import { assertTavilySecret, typographyQueues } from "./pages-typography-deploy.mjs";

const projectName = "chromo-dev";
const branch = "dev";
const origin = "https://dev.chromo-dev.pages.dev";
const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, GITHUB_SHA: sha,
  PREVIEW_BASIC_AUTH: basic, CF_ACCESS_CLIENT_ID: accessId, CF_ACCESS_CLIENT_SECRET: accessSecret,
  VITE_CLERK_PUBLISHABLE_KEY: clerkKey, GH_TOKEN: githubToken } = process.env;
assert.match(account ?? "", /^[a-f0-9]{32}$/, "Set the preview Cloudflare account ID");
assert.match(sha ?? "", /^[a-f0-9]{40}$/, "Expected the verified GitHub commit SHA");
assert.ok(token && basic?.startsWith("Basic ") && accessId && accessSecret, "Set the preview deployment and smoke credentials");
assert.ok(githubToken, "Set a GitHub token with read access to this repository");
assert.equal(process.env.GITHUB_REF, "refs/heads/dev");
assert.equal(process.env.GITHUB_REPOSITORY, "myntchoc/chromo");

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

async function pages(path = "") {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${projectName}${path}`, {
    headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  assert.ok(response.ok, `Cloudflare Pages read failed with HTTP ${response.status}`);
  const body = await response.json();
  assert.ok(body.success && body.result, "Cloudflare Pages read failed");
  return body.result;
}

function verifyBindings(actual, expected) {
  assert.ok(actual, "Cloudflare did not report preview bindings");
  const different = [...new Set([...Object.keys(actual), ...Object.keys(expected)])].filter((name) =>
    actual[name]?.type !== expected[name]?.type ||
    (expected[name]?.type === "plain_text" && actual[name]?.value !== expected[name].value));
  assert.equal(different.length, 0, `Preview bindings changed: ${different.join(", ")}`);
}

async function project() {
  const result = await pages();
  assert.equal(result.name, projectName);
  assert.equal(result.production_branch, "production-disabled");
  return result;
}

const smokeHeaders = { authorization: basic, "CF-Access-Client-Id": accessId, "CF-Access-Client-Secret": accessSecret };
const request = (url, headers) => fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(10_000) });
function isProtected(response) {
  return [401, 403].includes(response.status) || ([302, 303, 307].includes(response.status) &&
    /^https:\/\/[^/]+\.cloudflareaccess\.com\/cdn-cgi\/access\/login\//i.test(response.headers.get("location") ?? ""));
}

assert.equal(git("rev-parse", "HEAD"), sha);
const candidateDirectory = process.env.CHROMO_CANDIDATE_DIR;
assert.ok(candidateDirectory || !process.env.CIRCLECI, "CircleCI deployments require a tested Pages candidate");
const candidate = candidateDirectory ? await verifyCandidate(candidateDirectory, "preview") : undefined;
const current = await project();
const config = current.deployment_configs.preview;
const expected = config.env_vars;
assertTavilySecret(expected);
const producers = typographyQueues(config, "preview");
assert.ok(expected?.APP_ENV?.value === "preview" && expected?.APP_URL?.value === origin, "Preview runtime origin or mode is incorrect");
assert.ok(clerkKey?.startsWith("pk_test_") && clerkKey === expected.CLERK_PUBLISHABLE_KEY?.value, "Preview Clerk build and runtime keys must match");
for (const name of ["PREVIEW_ACCESS_DIGEST", "CLERK_SECRET_KEY", "DATABASE_URL"]) {
  assert.equal(expected[name]?.type, "secret_text", `Missing encrypted preview binding: ${name}`);
}
assert.ok(config.compatibility_flags?.includes("fetch_redirect_error"), "Missing preview redirect protection");
if (candidate) {
  assert.equal(candidate.clerkKeyHash, sha256(clerkKey), "Candidate Clerk key differs from the preview binding");
  assert.equal(candidate.compatibility_date, config.compatibility_date, "Candidate compatibility date differs from Pages");
  assert.deepEqual([...candidate.compatibility_flags].sort(), [...config.compatibility_flags].sort());
  checkPagesSource(current, await pages("/deployments?per_page=10"));
}
const unsupported = Object.entries(config).filter(([key, value]) =>
  !["env_vars", "compatibility_date", "compatibility_flags", "always_use_latest_compatibility_date",
    "placement", "fail_open", "build_image_major_version", "usage_model", "wrangler_config_hash", "queue_producers"].includes(key) &&
  value != null && Object.keys(value).length > 0).map(([key]) => key);
assert.equal(unsupported.length, 0, `Unexpected preview settings: ${unsupported.join(", ")}`);
assert.ok(isProtected(await request(`${origin}/api/health`)), "Preview is publicly accessible");
assert.equal((await request(`${origin}/api/health`, smokeHeaders)).status, 200, "Preview smoke credentials failed before upload");

const dist = candidate?.dist ?? "dist";
const script = (await readFile(join(dist, "index.html"), "utf8")).match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
assert.ok(script, "Preview build has no entry asset");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const builtAsset = digest(await readFile(join(dist, script)));
const release = await mkdtemp(join(tmpdir(), "chromo-preview-"));
try {
  await Promise.all([
    cp(candidate?.dist ?? "dist", join(release, "dist"), { recursive: true }),
    ...(!candidate ? [
      ...["functions", "server", "shared", "package.json", "tsconfig.json"].map((name) =>
        cp(name, join(release, name), { recursive: true })),
      symlink(resolve("node_modules"), join(release, "node_modules"), "junction"),
    ] : []),
    writeFile(join(release, "wrangler.json"), JSON.stringify({
      name: projectName, pages_build_output_dir: "dist", compatibility_date: config.compatibility_date,
      compatibility_flags: config.compatibility_flags, ...(config.placement?.mode ? { placement: config.placement } : {}),
      env: { preview: {
        vars: Object.fromEntries(Object.entries(expected).filter(([, binding]) =>
          binding.type === "plain_text").map(([name, binding]) => [name, binding.value])),
        ...(producers.length ? { queues: { producers } } : {}),
      } },
    }), { mode: 0o600 }),
  ]);
  const ref = await request("https://api.github.com/repos/myntchoc/chromo/git/ref/heads/dev", {
    authorization: `Bearer ${githubToken}`, accept: "application/vnd.github+json",
  });
  assert.ok(ref.ok, `GitHub dev ref check failed with HTTP ${ref.status}`);
  if ((await ref.json()).object?.sha !== sha) {
    console.log("Skipping preview deployment because dev has advanced.");
  } else {
    const wranglerEnv = { ...process.env, WRANGLER_SEND_METRICS: "false" };
    delete wranglerEnv.PREVIEW_BASIC_AUTH;
    delete wranglerEnv.CF_ACCESS_CLIENT_ID;
    delete wranglerEnv.CF_ACCESS_CLIENT_SECRET;
    delete wranglerEnv.GH_TOKEN;
    execFileSync(process.execPath, [
      resolve("node_modules/wrangler/bin/wrangler.js"), "pages", "deploy", "dist", ...(candidate ? ["--no-bundle"] : []),
      "--project-name", projectName, "--branch", branch, "--commit-hash", sha, "--commit-dirty=false",
    ], { cwd: release, stdio: "inherit", env: wranglerEnv });
    let deployment;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const updated = await project();
      const latest = updated.latest_deployment;
      const metadata = latest?.deployment_trigger?.metadata;
      if (latest?.id !== current.latest_deployment?.id && latest?.environment === "preview" &&
          metadata?.branch === branch && metadata.commit_hash === sha && latest.latest_stage?.status === "success" &&
          latest.aliases?.includes(origin)) {
        verifyBindings(updated.deployment_configs.preview.env_vars, expected);
        verifyBindings(latest.env_vars, expected);
        assert.deepEqual(typographyQueues(updated.deployment_configs.preview, "preview"), producers);
        deployment = latest;
        break;
      }
      await delay(2_000);
    }
    assert.ok(deployment, "Cloudflare did not activate the verified dev commit");
    const health = await request(`${origin}/api/health`, smokeHeaders);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, "ok");
    const page = await request(`${origin}/import`, smokeHeaders);
    assert.equal(page.status, 200);
    assert.ok((await page.text()).includes(`src="${script}"`), "Import route served a different build");
    const asset = await request(`${origin}${script}`, smokeHeaders);
    assert.equal(asset.status, 200);
    assert.equal(digest(Buffer.from(await asset.arrayBuffer())), builtAsset, "Preview entry asset hash differs from the build");
    assert.ok(isProtected(await request(`${origin}/import`)), "Preview sign-in is disabled");
    const immutable = new URL(deployment.url);
    assert.equal(immutable.hostname, `${deployment.id.slice(0, 8)}.chromo-dev.pages.dev`);
    assert.ok(isProtected(await request(new URL(script, immutable))), "Immutable preview asset is public");
    console.log(`Verified dev preview deployment ${deployment.id} for ${sha}`);
  }
} finally {
  await rm(release, { recursive: true, force: true });
}
