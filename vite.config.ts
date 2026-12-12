import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode, command, isPreview }) => {
  const { VITE_CLERK_PUBLISHABLE_KEY: key } = loadEnv(
    mode,
    process.cwd(),
    "VITE_CLERK_PUBLISHABLE_KEY",
  );
  const hosted = process.env.CF_PAGES === "1";
  const browserFixtures = !hosted && process.env.CHROMO_BROWSER_FIXTURES === "1";
  const appEnvironment = hosted ? process.env.CHROMO_BUILD_ENV : "local";
  if (hosted && appEnvironment !== "preview" && appEnvironment !== "production") {
    throw new Error("Set CHROMO_BUILD_ENV to preview or production in the Pages build environment.");
  }
  const guestOnly = process.env.CHROMO_PREVIEW_GUEST_ONLY === "1";
  if (guestOnly && (appEnvironment !== "preview" || key)) {
    throw new Error("CHROMO_PREVIEW_GUEST_ONLY requires a hosted preview with no Clerk publishable key.");
  }
  const expectedKey = appEnvironment === "production" ? /^pk_live_\S+$/ : /^pk_test_\S+$/;
  if (!guestOnly && (hosted || key) && !expectedKey.test(key ?? "")) {
    throw new Error("VITE_CLERK_PUBLISHABLE_KEY must match the Clerk instance for this environment.");
  }

  const localDesign = command === "serve" && !isPreview && existsSync("local-design")
    ? readdirSync("local-design", { withFileTypes: true })
      .filter((file) => file.isFile() && /^(?:cover|chromo)-[a-z0-9-]+\.(?:png|svg)$/.test(file.name))
      .map((file) => file.name)
    : [];

  return {
    define: { "import.meta.env.CHROMO_LOCAL_DESIGN": JSON.stringify(localDesign) },
    plugins: [
      react(),
      localDesign.includes("chromo-favicon-24.svg") && {
        name: "chromo-local-favicon",
        transformIndexHtml: () => [
          { tag: "link", attrs: { rel: "icon", type: "image/svg+xml", href: "/local-design/chromo-favicon-24.svg" } },
        ],
      },
      appEnvironment === "preview" && {
        name: "chromo-preview-routes",
        apply: "build",
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "_routes.json",
            source: JSON.stringify({ version: 1, include: ["/*"], exclude: [] }),
          });
        },
      },
    ],
    ...(browserFixtures && {
      build: {
        rolldownOptions: {
          input: [
            resolve("index.html"),
            resolve("tests/browser/fixtures/playlist-import.html"),
          ],
        },
      },
    }),
    envPrefix: "VITE_CLERK_PUBLISHABLE_KEY",
    optimizeDeps: { include: ["saxes", "music-metadata"] },
    server: { host: "localhost", strictPort: true },
  };
});
