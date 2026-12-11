import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { chromium, webkit } from "@playwright/test";
import { drizzle } from "drizzle-orm/pglite";
import { typographyRepository } from "../server/db/typography";
import type { RenderingFont } from "../shared/typography";
import { handleTypography } from "../server/typography-api";

const [origin, database, output, browserName = "chromium"] = process.argv.slice(2);
assert(origin && database && output, "Pass the Chromo build URL, isolated catalog database and output folder.");
assert(browserName === "chromium" || browserName === "webkit", "Choose chromium or webkit.");
const engine = new PGlite(database);
const repository = typographyRepository(drizzle(engine));
const browser = await (browserName === "chromium" ? chromium : webkit).launch();
const cases = [];

try {
  for (const locale of ["zh-Hans", "zh-Hant"]) {
    const font: RenderingFont | undefined = await repository.font(locale === "zh-Hans" ? "notosanssc.regular" : "notosanstc.regular");
    assert(font?.subset, `Missing subset for ${locale}`);
    for (const scenario of ["common", "rare", "failed-subset", ...(locale === "zh-Hans" ? ["slow-subset"] : [])]) {
      const subset: NonNullable<RenderingFont["subset"]> = font.subset;
      const expected: string = scenario === "common" ? subset.sha256 : font.hash;
      const text = scenario === "rare" ? "龘" : locale === "zh-Hans" ? "清晨，阳光。B" : "清晨，陽光。B";
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const transfers: { hash: string; bytes: number; status: number }[] = [];
      await page.route("**/api/typography/**", async (route) => {
        const url = new URL(route.request().url());
        const hash = url.searchParams.get("hash");
        if (scenario === "slow-subset" && url.pathname.endsWith("/font")) await setTimeout(2_500);
        if (scenario === "slow-subset" && hash === subset.sha256) {
          transfers.push({ hash, bytes: 0, status: 0 });
          await setTimeout(7_500);
          await route.abort().catch(() => {});
          return;
        }
        const response = scenario === "failed-subset" && hash === subset.sha256 ? new Response(null, { status: 503 }) :
          await handleTypography(new Request(url), repository, new Headers());
        const bytes = Buffer.from(await response.arrayBuffer());
        if (hash) transfers.push({ hash, bytes: bytes.length, status: response.status });
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: bytes });
      });
      const browserErrors: string[] = [];
      page.on("console", (message) => { if (message.type() === "warning" || message.type() === "error") browserErrors.push(message.text()); });
      await page.goto(new URL("/player", origin).href);
      await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
      await page.getByRole("button", { name: "Import lyrics", exact: true }).click();
      const importer = page.getByRole("dialog", { name: "Import lyrics" });
      const lyrics = { kind: "timed", lines: [{ id: "han", kind: "line", language: locale, text, startMs: 1000, endMs: 4000 }] };
      await importer.getByLabel("Import lyrics for this recording").setInputFiles({
        name: "han.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(lyrics)),
      });
      await importer.getByText("Imported and selected for this track.").waitFor();
      await importer.getByRole("button", { name: "Back to lyrics" }).click();
      await page.waitForFunction((hash) => [...document.fonts].some((face) =>
        face.family.replaceAll('"', "") === `Chromo-${hash}` && face.status === "loaded"), expected, { timeout: 25_000 })
        .catch(async (error: unknown) => {
          console.error({ locale, scenario, expected, transfers, browserErrors,
            fonts: await page.evaluate(() => [...document.fonts].filter((face) => face.family.includes("Chromo-")).map((face) => [face.family, face.status])) });
          throw error;
        });
      await page.locator("audio").evaluate((media) => { if (media instanceof HTMLAudioElement) media.currentTime = 1.5; });
      const phrase = page.locator(".lyric-active").filter({ hasText: text });
      await phrase.waitFor();
      await page.waitForFunction(({ hash, label }) => {
        const active = document.querySelector(".lyric-active");
        return active?.textContent === label && getComputedStyle(active).fontFamily.includes(hash);
      }, { hash: expected, label: text });
      let fonts: { familyName: string; isCustomFont: boolean; glyphCount: number }[] | undefined;
      if (browserName === "chromium") {
        const protocol = await page.context().newCDPSession(page);
        await protocol.send("DOM.enable");
        await protocol.send("CSS.enable");
        const { root } = await protocol.send("DOM.getDocument");
        const { nodeId } = await protocol.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".lyric-active" });
        const usage = await protocol.send("CSS.getPlatformFontsForNode", { nodeId });
        fonts = usage.fonts;
        assert(usage.fonts.some((font) => font.isCustomFont && font.glyphCount === [...text].length), `Expected all glyphs from the selected font for ${locale}`);
      }
      const hashes = transfers.map(({ hash }) => hash);
      assert.deepEqual(hashes, scenario.endsWith("-subset") ? [subset.sha256, font.hash] : [expected]);
      cases.push({ locale, scenario, text, transfers, fonts });
      await page.close();
    }
  }
  await mkdir(output, { recursive: true });
  await writeFile(resolve(output, browserName === "chromium" ? "font-subsets.json" : "font-subsets-webkit.json"), JSON.stringify(cases, null, 2));
  for (const result of cases) {
    console.log(result.locale, result.scenario, result.transfers.map(({ bytes, status }) => `${status}: ${bytes} bytes`).join(", "));
  }
} finally {
  await browser.close();
  await engine.close();
}
