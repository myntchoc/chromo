import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

export const productionUrl = "https://chromo.live";

async function request(path, status, headers) {
  const response = await fetch(productionUrl + path, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, status, path);
  return response;
}

export async function smokeProduction() {
  const [health, anonymous, invalidToken, typography] = await Promise.all([
    request("/api/health", 200),
    request("/api/me", 401),
    request("/api/me", 401, { Authorization: "Bearer chromo-smoke-invalid" }),
    request("/api/typography/profile?provider=apple&id=1739079976", 200),
    request("/account", 200),
  ]);
  assert.equal((await health.json()).status, "ok");
  for (const response of [anonymous, invalidToken]) {
    assert.equal((await response.json()).error?.code, "authentication_required");
  }
  assert.ok((await typography.json()).profile, "The public BRAT edition must have a typography profile");

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15_000);
    assert.equal((await page.goto(productionUrl)).status(), 200);
    const track = page.getByRole("link", { name: /Porch Light/ });
    const playerPath = await track.getAttribute("href");
    assert.equal(playerPath, "/player?track=porch-light");
    assert.equal((await page.goto(productionUrl + playerPath)).status(), 200);
    await page.getByRole("heading", { name: "Porch Light" }).waitFor();
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.waitForFunction(() => {
      const media = document.querySelector("audio");
      return media && !media.error && media.currentTime > 0.5;
    });
  } finally {
    await browser.close();
  }

  console.log("Production smoke passed: Studio, demo deep link and playback, account route, health, auth, and typography.");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await smokeProduction();
