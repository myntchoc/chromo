import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const { VITE_CLERK_PUBLISHABLE_KEY: key } = loadEnv(
    mode,
    process.cwd(),
    "VITE_CLERK_PUBLISHABLE_KEY",
  );
  const hosted = process.env.CF_PAGES === "1";
  const appEnvironment = hosted ? process.env.CHROMO_BUILD_ENV : "local";
  if (hosted && appEnvironment !== "preview" && appEnvironment !== "production") {
    throw new Error("Set CHROMO_BUILD_ENV to preview or production in the Pages build environment.");
  }
  const expectedKey = appEnvironment === "production" ? /^pk_live_\S+$/ : /^pk_test_\S+$/;
  if ((hosted || key) && !expectedKey.test(key ?? "")) {
    throw new Error("VITE_CLERK_PUBLISHABLE_KEY must match the Clerk instance for this environment.");
  }

  return {
    plugins: [
      react(),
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
    envPrefix: "VITE_CLERK_PUBLISHABLE_KEY",
    server: { host: "localhost", strictPort: true },
  };
});
