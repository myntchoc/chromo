import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { chromium } from "@playwright/test";
import { drizzle } from "drizzle-orm/pglite";
import { typographyRepository } from "../server/db/typography";
import { handleTypography, typographyPublicPaths } from "../server/typography-api";
import { demoAudio } from "../src/visualizer/demo";

const [baseline, candidate, directory, database] = process.argv.slice(2);
if (!baseline || !candidate || !directory || !database) {
  throw new Error("Use: typography-visual.ts <baseline URL> <candidate URL> <review directory> <isolated typography DB>");
}

const assets = [
  { cover: "archivo-1", album: "Signal Room", title: "North Window", catalog: true },
  { cover: "bungee-2", album: "North Window", title: "Morning Light" },
  { cover: "no-lettering-2", album: "Still Sea", title: "The Quiet Horizon" },
];
const widths = [{ key: "desktop", width: 1440, height: 900 }, { key: "mobile", width: 390, height: 844 }];
const engine = new PGlite(database);
const repository = typographyRepository(drizzle(engine));
const browser = await chromium.launch({ args: ["--font-render-hinting=none"] });
const captured: { fixture: string; album: string; version: string; device: string; file: string; initializationMs: number; frames: number[]; material?: string | null; font: string | null; clips: boolean; overflow: boolean }[] = [];
try {
  await mkdir(directory, { recursive: true });
  const audio = Buffer.from(await demoAudio(50).arrayBuffer());
  for (const fixture of assets) {
    const artwork = await readFile(join(directory, `${fixture.cover}.png`));
    for (const screen of widths) {
      for (const [version, origin] of [["before", baseline], ["after", candidate]] as const) {
        if (!origin) continue;
        const page = await browser.newPage({ viewport: screen, reducedMotion: "reduce" });
        try {
          if (version === "after") {
            await page.route("**/api/typography/**", async (route) => {
              const url = new URL(route.request().url());
              if (!typographyPublicPaths.has(url.pathname)) { await route.abort(); return; }
              const response = await handleTypography(new Request(url), repository, new Headers());
              await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
                body: Buffer.from(await response.arrayBuffer()) });
            });
          }
          await page.goto(new URL("/local-audio", origin).href);
          await page.getByLabel("Audio file", { exact: true }).setInputFiles({ name: "generated-audio.wav", mimeType: "audio/wav", buffer: audio });
          await page.getByLabel("Recording title", { exact: true }).fill(fixture.title);
          await page.getByLabel("Album", { exact: true }).fill(fixture.album);
          await page.getByLabel("Artist", { exact: true }).fill("Fixture Artist");
          await page.getByLabel("Album artwork (optional)", { exact: true })
            .setInputFiles({ name: "generated-artwork.png", mimeType: "image/png", buffer: artwork });
          const start = performance.now();
          await page.getByRole("button", { name: "Open player" }).click();
          await page.getByRole("button", { name: "Play", exact: true }).waitFor();
          const initializationMs = Math.round(performance.now() - start);
          await page.locator(".demo-now-playing .demo-cover img").waitFor();

          if (fixture.catalog && version === "after") {
            await page.getByRole("button", { name: "Album theme", exact: true }).click();
            const response = page.waitForResponse((result) => result.url().includes("/api/typography/profile"));
            await page.getByRole("button", { name: "Check the catalog for this cover" }).click();
            await response;
            await page.getByText(/Visual approximation · Archivo/).waitFor();
            await page.getByRole("button", { name: "Back to lyrics", exact: true }).filter({ visible: true }).click();
          }

          await page.getByRole("button", { name: "Play", exact: true }).click();
          await page.waitForFunction(() => {
            const media = document.querySelector("audio");
            return media && media.currentTime > .15;
          });
          const metrics = await page.evaluate(async () => {
            const frames: number[] = [];
            let previous = await new Promise<number>((done) => requestAnimationFrame(done));
            for (let index = 0; index < 30; index += 1) {
              const now = await new Promise<number>((done) => requestAnimationFrame(done));
              frames.push(now - previous);
              previous = now;
            }
            const title = document.querySelector("#track-title");
            const treatment = title?.querySelector(".album-typography-title");
            const clips = [title, document.querySelector(".lyric-active")].some((item) =>
              item instanceof HTMLElement && item.scrollWidth > item.clientWidth + 1);
            return { frames, material: treatment?.getAttribute("data-material"),
              font: treatment ? getComputedStyle(treatment).fontFamily : title ? getComputedStyle(title).fontFamily : null,
              clips, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
          });
          const file = `${fixture.cover}-${screen.key}-${version}.png`;
          await page.screenshot({ path: join(directory, file), fullPage: true });
          captured.push({ fixture: fixture.cover, album: fixture.album, version, device: screen.key, file, initializationMs, ...metrics });
        } finally { await page.close(); }
      }
    }
  }
  const phrases = [
    ["en", "Morning light"], ["ru", "Ранний свет"], ["el", "Πρωινό φως"], ["ar", "مرحبا بالعالم"],
    ["he", "שלום עולם"], ["hi", "नमस्ते दुनिया"], ["th", "สวัสดีชาวโลก"], ["ja", "静かな朝です"],
    ["ko", "한글 아침"], ["zh-Hans", "清晨的阳光"], ["zh-Hant", "清晨的陽光"],
  ] as const;
  const scripts = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await scripts.route("**/api/typography/**", async (route) => {
    const response = await handleTypography(new Request(route.request().url()), repository, new Headers());
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()) });
  });
  await scripts.goto(new URL("/player", candidate).href);
  await scripts.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await scripts.getByRole("button", { name: "Import lyrics", exact: true }).click();
  const importer = scripts.getByRole("dialog", { name: "Import lyrics" });
  const lines = phrases.map(([language, text], index) => {
    const startMs = 1000 + 1050 * index;
    const endMs = startMs + 950;
    if (language === "ar") {
      return { id: `script-${index}`, kind: "words", language, startMs, endMs,
        words: [{ text: "مر", startMs, endMs: startMs + 400 }, { text: "حبا بالعالم", startMs: startMs + 400, endMs }] };
    }
    return { id: `script-${index}`, kind: "line", language, text, startMs, endMs };
  });
  await importer.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "scripts.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ kind: "timed", lines })),
  });
  await importer.getByText("Imported and selected for this track.").waitFor();
  await importer.getByRole("button", { name: "Back to lyrics" }).click();
  await scripts.waitForFunction(() => [...document.fonts].filter((font) => font.family.startsWith("Chromo-") && font.status === "loaded").length >= 6,
    undefined, { timeout: 20_000 });
  const protocol = await scripts.context().newCDPSession(scripts);
  await protocol.send("DOM.enable");
  await protocol.send("CSS.enable");
  const { root } = await protocol.send("DOM.getDocument");
  const shaping = [];
  for (const [index, [language, text]] of phrases.entries()) {
    await scripts.locator("audio").evaluate((element, time) => {
      if (element instanceof HTMLAudioElement) element.currentTime = time;
    }, 1.2 + 1.05 * index);
    const phrase = scripts.locator(".lyric-active");
    await phrase.filter({ hasText: text }).waitFor();
    const { nodeId } = await protocol.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".lyric-active" });
    const { fonts } = await protocol.send("CSS.getPlatformFontsForNode", { nodeId });
    shaping.push({ language, text, fonts, rendered: await phrase.textContent(),
      mode: await phrase.getAttribute("data-cue-kind"),
      wordSpans: await phrase.locator("[data-active]").count(),
      direction: await phrase.evaluate((element) => getComputedStyle(element).direction) });
  }
  await scripts.screenshot({ path: join(directory, "multilingual-mobile.png"), fullPage: true });
  await writeFile(join(directory, "shaping.json"), JSON.stringify(shaping, null, 2));
  await scripts.close();
} finally {
  await browser.close();
  await engine.close();
}

await writeFile(join(directory, "player-comparisons.json"), JSON.stringify(captured, null, 2));
const esc = (value: string) => value.replace(/[<>&"]/g, (char) =>
  ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[char] ?? char);
const rows = assets.flatMap((fixture) => widths.map(({ key }) => {
  const views = captured.filter((view) => view.fixture === fixture.cover && view.device === key);
  return `<section><h2>${esc(fixture.album)} · ${key}</h2><div class="views">${views.map((view) =>
    `<figure><img src="${view.file}" alt="${esc(view.album)} ${view.version} player on ${key}"><figcaption>${view.version}.
    ${view.material ? `${esc(view.material)} material. ` : ""}${view.clips || view.overflow ? "Overflow detected." : "No horizontal overflow measured."}
    </figcaption></figure>`).join("")}</div></section>`;
})).join("");
await writeFile(join(directory, "player-comparisons.html"), `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Chromo player typography comparison</title>
<style>body{background:#111524;color:#f7f4ff;font:1rem/1.5 system-ui;margin:2rem}figure{margin:0}img{display:block;max-width:100%}
.views{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(24rem,100%),1fr));gap:1rem}a{color:#b4d7ff}</style>
<h1>Chromo player typography comparison</h1><p>Generated artwork and audio. Chromium desktop and mobile viewports.</p>
<p><a href="recognition.html">Lettering regions and candidate scores</a></p>${rows}</html>`);
