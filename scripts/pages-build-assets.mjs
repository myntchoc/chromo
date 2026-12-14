import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export async function buildPagesAssets(output, target, clerkKey, { browserFixtures = false } = {}) {
  const canaries = {
    PREVIEW_ACCESS_DIGEST: createHash("sha256").update(randomUUID()).digest("hex"),
    DATABASE_URL: `postgresql://smoke:chromo-canary-${randomUUID()}@example.invalid/db`,
    CLERK_SECRET_KEY: `sk_test_chromo_canary_${randomUUID()}`,
    RESEND_API_KEY: `re_chromo_canary_${randomUUID()}`,
    APPLE_MUSIC_DEVELOPER_TOKEN: `chromo.apple.${randomUUID()}`,
    APPLE_MUSIC_WEB_DEVELOPER_TOKEN: `chromo.apple-web.${randomUUID()}`,
    TAVILY_API_KEY: `tvly-chromo-canary-${randomUUID()}`,
    YOUTUBE_DATA_API_KEY: `chromo-youtube-${randomUUID()}`,
    YOUTUBE_OAUTH_CLIENT_SECRET: `chromo-youtube-oauth-${randomUUID()}`,
  };
  // The build receives fixture credentials only. Vite must keep them out of all assets.
  execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--outDir", output, "--emptyOutDir"], {
    env: {
      PATH: process.env.PATH,
      CI: process.env.CI,
      ...canaries,
      VITE_CLERK_PUBLISHABLE_KEY: clerkKey,
      CF_PAGES: target === "local" ? "0" : "1",
      CHROMO_BUILD_ENV: target,
      CHROMO_BROWSER_FIXTURES: browserFixtures ? "1" : "0",
    },
    stdio: "inherit",
  });
  for (const asset of await readdir(output, { recursive: true, withFileTypes: true })) {
    if (!asset.isFile()) continue;
    const source = await readFile(join(asset.parentPath, asset.name));
    for (const [name, secret] of Object.entries(canaries)) {
      assert.ok(!source.includes(secret), `${name} exposed in browser asset ${asset.name}`);
    }
  }
}
