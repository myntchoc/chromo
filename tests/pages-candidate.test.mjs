import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkPagesSource, sha256, verifyCandidate } from "../scripts/pages-candidate.mjs";

describe("Pages candidate upload preflight", () => {
  let directory;
  let sha;

  beforeEach(async () => {
    sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    vi.stubEnv("GITHUB_SHA", sha);
    vi.stubEnv("CHROMO_CONFIG_SHA", sha);
    directory = await mkdtemp(join(tmpdir(), "chromo-candidate-test-"));
    const { compatibility_date, compatibility_flags } = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
    const lock = await readFile("package-lock.json");
    const contents = { "index.html": "<html></html>", "_routes.json": "{}", "_worker.js/index.js": "export default {};" };
    await mkdir(join(directory, "dist", "_worker.js"), { recursive: true });
    await Promise.all(Object.entries(contents).map(([name, body]) => writeFile(join(directory, "dist", name), body)));
    await writeFile(join(directory, "manifest.json"), JSON.stringify({
      target: "preview", sha, configSha: sha, node: process.version, lock: sha256(lock),
      wrangler: JSON.parse(lock).packages["node_modules/wrangler"].version,
      compatibility_date, compatibility_flags, clerkKeyHash: sha256("test key"),
      files: Object.fromEntries(Object.entries(contents).map(([name, body]) => [name, sha256(body)])),
    }));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  it("accepts the complete candidate and rejects changed, extra, and missing files", async () => {
    await expect(verifyCandidate(directory, "preview")).resolves.toMatchObject({ sha, target: "preview" });
    const entry = join(directory, "dist", "index.html");
    await writeFile(entry, "changed");
    await expect(verifyCandidate(directory, "preview")).rejects.toThrow("files differ");
    await writeFile(entry, "<html></html>");
    const extra = join(directory, "dist", "extra.js");
    await writeFile(extra, "extra");
    await expect(verifyCandidate(directory, "preview")).rejects.toThrow("files differ");
    await rm(extra);
    await rm(entry);
    await expect(verifyCandidate(directory, "preview")).rejects.toThrow("files differ");
    await rm(join(directory, "manifest.json"));
    await expect(verifyCandidate(directory, "preview")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a wrong environment, checkout, or config commit", async () => {
    await expect(verifyCandidate(directory, "production")).rejects.toThrow("identity or toolchain mismatch");
    vi.stubEnv("GITHUB_SHA", "0".repeat(40));
    await expect(verifyCandidate(directory, "preview")).rejects.toThrow("Checkout revision differs");
    vi.stubEnv("GITHUB_SHA", sha);
    vi.stubEnv("CHROMO_CONFIG_SHA", "0".repeat(40));
    await expect(verifyCandidate(directory, "preview")).rejects.toThrow("Pipeline config revision differs");
  });
});

it("only accepts Direct Upload or Git sources with both automatic build modes disabled", () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(() => checkPagesSource({ name: "chromo-dev" }, [])).not.toThrow();
    const config = { production_deployments_enabled: false, preview_deployment_setting: "none" };
    expect(() => checkPagesSource({ name: "chromo-dev", source: { type: "github", config } }, [])).not.toThrow();
    for (const enabled of [{ ...config, production_deployments_enabled: true }, { ...config, preview_deployment_setting: "all" }]) {
      expect(() => checkPagesSource({ name: "chromo-dev", source: { type: "github", config: enabled } }, []))
        .toThrow("Disable automatic Pages Git builds");
    }
  } finally {
    log.mockRestore();
  }
});
