import { defineConfig } from "@playwright/test";

const previewPort = Number(process.env.CHROMO_PLAYWRIGHT_PORT ?? 4187);
if (!Number.isInteger(previewPort) || previewPort < 1024 || previewPort > 65_535 || previewPort === 4188) {
  throw new Error("CHROMO_PLAYWRIGHT_PORT must be an integer between 1024 and 65535 other than the fixture port 4188.");
}
const baseURL = `http://127.0.0.1:${previewPort}`;
const guestAssets = process.env.CHROMO_GUEST_ASSETS;
const releaseMatrix = process.env.CHROMO_BROWSER_RELEASE_MATRIX === "1";
const representativeProjects = new Set(["chromium-desktop", "webkit-mobile"]);
const viewports = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
  compact: { width: 320, height: 640 },
};
const browsers = ["chromium", "webkit"] as const;

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.pw.ts",
  outputDir: "output/playwright",
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL, reducedMotion: "reduce", trace: "retain-on-failure" },
  projects: browsers.flatMap((browserName) => Object.entries(viewports).map(([size, viewport]) => {
    const name = `${browserName}-${size}`;
    return {
      name,
      use: { browserName, viewport },
      grepInvert: releaseMatrix && !representativeProjects.has(name) ? /@ci-single-viewport\b/ : undefined,
    };
  })),
  webServer: [{
    // CI supplies the same guest bundle to every browser shard.
    command: guestAssets
      ? `vite preview --outDir "$CHROMO_GUEST_ASSETS" --host 127.0.0.1 --port ${previewPort} --strictPort`
      : `npm run build -- --outDir output/playwright-build && vite preview --outDir output/playwright-build --host 127.0.0.1 --port ${previewPort} --strictPort`,
    url: baseURL,
    env: { CF_PAGES: "0", VITE_CLERK_PUBLISHABLE_KEY: "" },
    reuseExistingServer: false,
  }, {
    command: "vite --host 127.0.0.1 --port 4188 --strictPort --bypass-lock",
    url: "http://127.0.0.1:4188/tests/browser/fixtures/playlist-import.html",
    env: { CF_PAGES: "0", VITE_CLERK_PUBLISHABLE_KEY: "" },
    reuseExistingServer: false,
  }],
});
