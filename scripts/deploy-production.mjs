import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { productionUrl, smokeProduction } from "./production-smoke.mjs";
import { checkEntryAsset, checkPagesSource, remoteBranchTip, sha256, verifyCandidate } from "./pages-candidate.mjs";
import { expectedPreviousBindings, typographyQueues } from "./pages-typography-deploy.mjs";

const projectName = "chromo";
const branch = "main";
const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, GITHUB_SHA: sha,
  GH_TOKEN: githubToken } = process.env;
delete process.env.GH_TOKEN;
assert.match(account ?? "", /^[a-f0-9]{32}$/, "Set the production CLOUDFLARE_ACCOUNT_ID variable");
assert.ok(token, "Set the production CLOUDFLARE_API_TOKEN secret");
assert.match(sha ?? "", /^[a-f0-9]{40}$/, "Expected a GitHub commit SHA");
if (!process.env.CIRCLECI) assert.ok(githubToken, "Set a GitHub token with read access to this repository");
assert.equal(process.env.GITHUB_REPOSITORY, "myntchoc/chromo");
assert.equal(process.env.GITHUB_REF, `refs/heads/${branch}`);

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

async function currentProductionTip() {
  if (process.env.CIRCLECI) return remoteBranchTip(branch);
  const response = await fetch(`https://api.github.com/repos/myntchoc/chromo/git/ref/heads/${branch}`, {
    headers: { Authorization: `Bearer ${githubToken}`, Accept: "application/vnd.github+json" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  assert.ok(response.ok, `GitHub branch check failed with HTTP ${response.status}`);
  const ref = await response.json();
  assert.equal(ref.ref, `refs/heads/${branch}`);
  assert.match(ref.object?.sha ?? "", /^[a-f0-9]{40}$/, "Expected a valid GitHub branch SHA");
  return ref.object.sha;
}

async function pages(path = "", method = "GET", payload) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${projectName}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: payload && JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  assert.ok(response.ok, `Cloudflare Pages ${method} failed with HTTP ${response.status}`);
  const body = await response.json();
  assert.ok(body.success && body.result, `Cloudflare Pages ${method} did not succeed`);
  return body.result;
}

function commit(deployment) {
  return deployment?.deployment_trigger?.metadata?.commit_hash;
}

function bindings(entries) {
  assert.ok(entries, "Cloudflare must report production bindings");
  return Object.fromEntries(Object.entries(entries).map(([name, binding]) => [
    name,
    binding.type === "plain_text" ? { type: binding.type, value: binding.value } : { type: binding.type },
  ]));
}

function verifyBindings(actual, expected, name) {
  // Report only binding names. Values from the Pages project must stay out of logs.
  const different = [...new Set([...Object.keys(actual), ...Object.keys(expected)])]
    .filter((key) => JSON.stringify(actual[key]) !== JSON.stringify(expected[key]));
  assert.equal(different.length, 0, `${name} binding mismatch: ${different.join(", ")}`);
}

function productionClerkKey(expected) {
  const binding = expected.CLERK_PUBLISHABLE_KEY;
  if (binding?.type !== "secret_text") return binding?.value;
  const issuer = URL.parse(expected.CLERK_ISSUER?.value ?? "");
  assert.ok(issuer?.protocol === "https:" && issuer.origin === expected.CLERK_ISSUER.value,
    "Expected an HTTPS Clerk issuer to verify the encrypted publishable-key binding");
  // Clerk live publishable keys encode the Frontend API hostname with a trailing dollar sign.
  return `pk_live_${Buffer.from(`${issuer.host}$`).toString("base64")}`;
}

async function waitForDeployment(previousId) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const project = await pages();
    const active = project.canonical_deployment;
    if (active?.id !== previousId && commit(active) === sha && active.latest_stage?.status === "success") {
      return { project, active };
    }
    await delay(2_000);
  }
  throw new Error("Cloudflare did not activate the expected production deployment");
}

assert.equal(git("rev-parse", "HEAD"), sha);
const candidateDirectory = process.env.CHROMO_CANDIDATE_DIR;
assert.ok(candidateDirectory || !process.env.CIRCLECI, "CircleCI deployments require a tested Pages candidate");
const candidate = candidateDirectory ? await verifyCandidate(candidateDirectory, "production") : undefined;
const project = await pages();
assert.equal(project.production_branch, branch);
assert.ok(project.domains.includes(new URL(productionUrl).host), "Cloudflare project is missing the production domain");
const previous = project.canonical_deployment;
assert.ok(previous?.id && previous.latest_stage?.status === "success", "Expected a healthy rollback target");
const production = project.deployment_configs.production;
const expected = bindings(production.env_vars);
const activeBindings = bindings(previous.env_vars);
verifyBindings(activeBindings, expectedPreviousBindings(expected, activeBindings), "Active deployment");
const producers = typographyQueues(production, "production");
if (candidate) {
  const clerkKey = productionClerkKey(expected);
  assert.ok(clerkKey?.startsWith("pk_live_"), "Pages is missing the production Clerk public key");
  assert.equal(candidate.clerkKeyHash, sha256(clerkKey), "Candidate Clerk key differs from the production Clerk instance");
  assert.equal(candidate.compatibility_date, production.compatibility_date, "Candidate compatibility date differs from Pages");
  assert.deepEqual([...candidate.compatibility_flags].sort(), [...production.compatibility_flags].sort());
  checkPagesSource(project, await pages("/deployments?per_page=10"));
}

const supportedSettings = new Set([
  "env_vars", "compatibility_date", "compatibility_flags", "always_use_latest_compatibility_date",
  "placement", "fail_open", "build_image_major_version", "usage_model", "wrangler_config_hash", "queue_producers",
]);
const additionalSettings = Object.entries(production)
  .filter(([key, value]) => !supportedSettings.has(key) && value != null && Object.keys(value).length > 0)
  .map(([key]) => key);
assert.equal(additionalSettings.length, 0, `Unexpected production settings: ${additionalSettings.join(", ")}`);

const release = await mkdtemp(join(tmpdir(), "chromo-production-"));
try {
  const config = {
    name: projectName,
    pages_build_output_dir: "dist",
    compatibility_date: production.compatibility_date,
    compatibility_flags: production.compatibility_flags,
    ...(production.placement?.mode ? { placement: production.placement } : {}),
    ...(producers.length ? { queues: { producers } } : {}),
    vars: Object.fromEntries(Object.entries(expected)
      .filter(([, value]) => value.type === "plain_text").map(([name, value]) => [name, value.value])),
  };
  await Promise.all([
    cp(candidate?.dist ?? "dist", join(release, "dist"), { recursive: true }),
    ...(!candidate ? [
      ...["functions", "server", "shared", "package.json", "tsconfig.json"].map((name) =>
        cp(name, join(release, name), { recursive: true })),
      symlink(resolve("node_modules"), join(release, "node_modules"), "junction"),
    ] : []),
    writeFile(join(release, "wrangler.json"), JSON.stringify(config), { mode: 0o600 }),
  ]);

  // A slow run or manual rerun must never deploy a commit superseded on main.
  if (await currentProductionTip() !== sha) {
    console.log("Skipping production deployment because main has advanced.");
  } else {
    try {
      execFileSync(process.execPath, [
        resolve("node_modules/wrangler/bin/wrangler.js"), "pages", "deploy", "dist", ...(candidate ? ["--no-bundle"] : []),
        "--project-name", projectName, "--branch", branch, "--commit-hash", sha,
        "--commit-message", git("log", "-1", "--format=%s"), "--commit-dirty=false",
      ], { cwd: release, stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
      const deployed = await waitForDeployment(previous.id);
      verifyBindings(bindings(deployed.project.deployment_configs.production.env_vars), expected, "Project");
      verifyBindings(bindings(deployed.active.env_vars), expected, "Deployment");
      assert.deepEqual(typographyQueues(deployed.project.deployment_configs.production, "production"), producers);
      await smokeProduction();
      if (candidate) await checkEntryAsset(productionUrl, candidate.dist);
      console.log(`Verified production deployment ${deployed.active.id} for ${sha}`);
    } catch (error) {
      const current = (await pages()).canonical_deployment;
      if (current?.id !== previous.id && commit(current) === sha) {
        await pages(`/deployments/${previous.id}/rollback`, "POST");
        console.error(`Rolled back production to ${previous.id}`);
        const restored = (await pages()).deployment_configs.production;
        const afterRollback = bindings(restored.env_vars);
        const plainToRestore = Object.fromEntries(Object.entries(expected)
          .filter(([name, binding]) => binding.type === "plain_text"
            && JSON.stringify(afterRollback[name]) !== JSON.stringify(binding)));
        const queueToRestore = producers.length && !Object.keys(restored.queue_producers ?? {}).length
          ? production.queue_producers : undefined;
        if (Object.keys(plainToRestore).length || queueToRestore) {
          await pages("", "PATCH", { deployment_configs: { production: {
            ...(Object.keys(plainToRestore).length ? { env_vars: plainToRestore } : {}),
            ...(queueToRestore ? { queue_producers: queueToRestore } : {}),
            wrangler_config_hash: restored.wrangler_config_hash,
          } } });
        }
        const restoredProject = (await pages()).deployment_configs.production;
        verifyBindings(bindings(restoredProject.env_vars), expected, "Restored project");
        assert.deepEqual(typographyQueues(restoredProject, "production"), producers);
        await smokeProduction();
      }
      throw error;
    }
  }
} finally {
  await rm(release, { recursive: true, force: true });
}
