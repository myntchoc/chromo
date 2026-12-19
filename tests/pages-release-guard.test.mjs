import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256 } from "../scripts/pages-candidate.mjs";

let directory;

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock("node:child_process");
  vi.doUnmock("../scripts/production-smoke.mjs");
  vi.resetModules();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function configureRelease(branchTip, issuer, candidateHost = "clerk.chromo.example") {
  vi.resetModules();
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  directory = await mkdtemp(join(tmpdir(), "chromo-release-guard-"));
  const env = {
    CHROMO_CANDIDATE_DIR: directory, GITHUB_SHA: sha, CHROMO_CONFIG_SHA: sha, GITHUB_REF: "refs/heads/main",
    GITHUB_REPOSITORY: "myntchoc/chromo", GH_TOKEN: undefined, CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    CLOUDFLARE_API_TOKEN: "fixture", CIRCLECI: "true",
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const clerk = issuer ? `pk_live_${Buffer.from(`${candidateHost}$`).toString("base64")}` : "pk_live_fixture";
  const { compatibility_date, compatibility_flags } = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
  const lock = await readFile("package-lock.json");
  const files = { "index.html": "index", "_routes.json": "routes", "_worker.js/index.js": "worker" };
  await mkdir(join(directory, "dist", "_worker.js"), { recursive: true });
  for (const [file, value] of Object.entries(files)) await writeFile(join(directory, "dist", file), value);
  await writeFile(join(directory, "manifest.json"), JSON.stringify({
    target: "production", sha, configSha: sha, node: process.version, lock: sha256(lock),
    wrangler: JSON.parse(lock).packages["node_modules/wrangler"].version, compatibility_date, compatibility_flags,
    files: Object.fromEntries(Object.entries(files).map(([file, value]) => [file, sha256(value)])),
    clerkKeyHash: sha256(clerk),
  }));

  const operations = [];
  const env_vars = issuer ? {
    CLERK_PUBLISHABLE_KEY: { type: "secret_text" },
    CLERK_ISSUER: { type: "plain_text", value: issuer },
  } : { CLERK_PUBLISHABLE_KEY: { type: "plain_text", value: clerk } };
  const healthy = { id: "previous", latest_stage: { status: "success" }, env_vars };
  const attempted = { ...healthy, id: "attempted", deployment_trigger: { metadata: { commit_hash: sha } } };
  let active = healthy;
  vi.doMock("node:child_process", () => ({
    execFileSync(command, args) {
      if (command === "git") {
        if (args[0] === "rev-parse") return sha;
        if (args[0] === "ls-remote") {
          expect(args).toEqual(["ls-remote", "--exit-code", "origin", "refs/heads/main"]);
          return branchTip ?? `${sha}\trefs/heads/main\n`;
        }
        return "test release";
      }
      expect(args).toContain("--no-bundle");
      operations.push("upload");
      active = attempted;
    },
  }));
  let smokeRuns = 0;
  vi.doMock("../scripts/production-smoke.mjs", () => ({
    productionUrl: "https://chromo.live",
    smokeProduction() {
      smokeRuns++;
      operations.push("smoke");
      if (smokeRuns === 1) throw new Error("Failed production smoke fixture");
    },
  }));
  vi.stubGlobal("fetch", async (url, options) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/deployments")) return Response.json({ success: true, result: [] });
    if (path.endsWith("/deployments/previous/rollback")) {
      expect(options.method).toBe("POST");
      operations.push("rollback");
      active = healthy;
      return Response.json({ success: true, result: {} });
    }
    expect(path.endsWith("/pages/projects/chromo")).toBe(true);
    expect(options.method).toBe("GET");
    return Response.json({ success: true, result: {
      name: "chromo", production_branch: "main", domains: ["chromo.live"],
      canonical_deployment: active, deployment_configs: { production: { env_vars, compatibility_date, compatibility_flags } },
    } });
  });
  return operations;
}

describe("CircleCI production deploy guards", () => {
  // b3921177. The fixture fails the first smoke intentionally.
  const hosts = ["clerk.chromo.example", "clerk.other.example"];
  for (const issuer of hosts) for (const candidate of hosts) for (const current of [false, true]) {
    it(`checks encrypted issuer ${issuer} against ${candidate} with current main=${current}`, async () => {
      const tip = current ? undefined : `${"0".repeat(40)}\trefs/heads/main\n`;
      const operations = await configureRelease(tip, `https://${issuer}`, candidate);
      const run = import("../scripts/deploy-production.mjs");
      if (issuer !== candidate) await expect(run).rejects.toThrow("Candidate Clerk key differs from the production Clerk instance");
      else if (current) await expect(run).rejects.toThrow("Failed production smoke fixture");
      else await run;
      expect(operations).toEqual(current && issuer === candidate ? ["upload", "smoke", "rollback", "smoke"] : []);
    });
  }

  it("does not upload a candidate superseded on main", async () => {
    const operations = await configureRelease(`${"0".repeat(40)}\trefs/heads/main\n`);
    await import("../scripts/deploy-production.mjs");
    expect(operations).toEqual([]);
  });

  it("rejects an unexpected remote ref before uploading", async () => {
    const operations = await configureRelease(`${"0".repeat(40)}\trefs/heads/dev\n`);
    await expect(import("../scripts/deploy-production.mjs")).rejects.toThrow("Expected the requested remote branch ref");
    expect(operations).toEqual([]);
  });

  it("rolls back its own active release and smokes the restored deployment", async () => {
    const operations = await configureRelease();
    await expect(import("../scripts/deploy-production.mjs")).rejects.toThrow("Failed production smoke fixture");
    expect(operations).toEqual(["upload", "smoke", "rollback", "smoke"]);
  });
});
