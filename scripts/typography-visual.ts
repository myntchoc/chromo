import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { chromium } from "@playwright/test";
import { drizzle } from "drizzle-orm/pglite";
import { z } from "zod";
import { typographyRepository } from "../server/db/typography";
import { handleTypography, typographyPublicPaths } from "../server/typography-api";
import { assetHash, fontId, profileResponse } from "../shared/typography";
import { demoAudio } from "../src/visualizer/demo";

const [baseline, candidate, directory, database, ...extra] = process.argv.slice(2);
if (!baseline || !candidate || !directory || !database) {
  throw new Error("Use: typography-visual.ts <baseline URL> <candidate URL> <review directory> <isolated typography DB>");
}

const licensed = extra.length ? z.tuple([
  z.literal("--licensed"), z.string(), z.string(), z.string().regex(/^[a-f0-9]{40}$/), z.string().regex(/^[a-f0-9]{40}$/), fontId,
]).rest(fontId).parse(extra) : undefined;
const corpus = z.object({ version: z.literal(1), cases: z.array(z.object({
  id: fontId, title: z.string().min(1), artist: z.string().min(1),
  artwork: z.object({
    file: z.string().regex(/^[a-z0-9][a-z0-9.-]*\.(jpg|png|webp|avif)$/),
    sha256: assetHash, bytes: z.int().min(1).max(16 * 1024 * 1024),
  }),
})) });
const checksum = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const mediaTypes = new Map([["jpg", "image/jpeg"], ["png", "image/png"], ["webp", "image/webp"], ["avif", "image/avif"]]);
const python = process.env.TYPOGRAPHY_PYTHON || "python3";
const typographyRoot = fileURLToPath(new URL("../typography", import.meta.url));
type VisualFixture = {
  cover: string;
  album: string;
  title: string;
  artist: string;
  artworkPath: string;
  artworkName: string;
  artworkMime: string;
  catalog: boolean;
  artworkHash?: string;
};
const assets: VisualFixture[] = [
  { cover: "archivo-1", album: "Signal Room", title: "North Window", catalog: true },
  { cover: "bungee-2", album: "North Window", title: "Morning Light", catalog: false },
  { cover: "no-lettering-2", album: "Still Sea", title: "The Quiet Horizon", catalog: false },
].map((fixture) => ({ ...fixture, artist: "Fixture Artist", artworkPath: join(directory, `${fixture.cover}.png`),
  artworkName: "generated-artwork.png", artworkMime: "image/png" }));
if (licensed) {
  const [, manifest, artworkDirectory, previousCommit, updatedCommit, ...ids] = licensed;
  const origins = [baseline, candidate].map((value) => new URL(value));
  if (previousCommit === updatedCommit || origins[0]?.origin === origins[1]?.origin ||
      origins.some((url) => !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
        || !["http:", "https:"].includes(url.protocol) || url.username || url.password)) {
    throw new Error("Licensed captures require two distinct local builds");
  }
  const root = await realpath(artworkDirectory);
  const manifestText = await readFile(manifest, "utf8");
  const { cases } = corpus.parse(JSON.parse(manifestText));
  execFileSync(python, ["-c", "import json,sys; from evaluate_corpus import validate_cases; validate_cases(json.load(sys.stdin)['cases'])"],
    { input: manifestText, cwd: typographyRoot });
  if (new Set(ids).size !== ids.length || new Set(cases.map(({ id }) => id)).size !== cases.length) {
    throw new Error("Use distinct corpus IDs");
  }
  assets.length = 0;
  for (const id of ids) {
    const entry = cases.find((item) => item.id === id);
    if (!entry) throw new Error(`Case is absent from the reviewed corpus: ${id}`);
    const { artwork } = entry;
    const artworkPath = join(root, artwork.file);
    if (await realpath(artworkPath) !== artworkPath || (await stat(artworkPath)).size !== artwork.bytes) {
      throw new Error(`Unverified artwork path or byte count: ${id}`);
    }
    const artworkMime = mediaTypes.get(artwork.file.slice(artwork.file.lastIndexOf(".") + 1));
    if (!artworkMime) throw new Error(`Unsupported artwork media type: ${id}`);
    assets.push({ cover: id, title: entry.title, album: entry.title, artist: entry.artist, catalog: true,
      artworkPath, artworkName: artwork.file, artworkMime, artworkHash: artwork.sha256 });
  }
}
const widths = [{ key: "desktop", width: 1440, height: 900 }, { key: "mobile", width: 390, height: 844 }];
const engine = new PGlite(database);
const repository = typographyRepository(drizzle(engine));
const browser = await chromium.launch({ args: ["--font-render-hinting=none"] });
const captured: { fixture: string; album: string; version: string; device: string; file: string; initializationMs: number;
  frames: number[]; material?: string | null; font: string | null; clips: boolean; overflow: boolean;
  geometry?: Record<string, string> | null; build?: string; artworkSha256?: string; screenshotSha256?: string;
  coverMasked?: boolean; profileId?: string; albumMethod?: string; servedBundleSha256?: string;
  albumFont?: string | null; albumMaterial?: string | null; albumGeometry?: Record<string, string> | null;
  titleBounds?: Record<string, number[] | null> }[] = [];
const builds = licensed ? { before: licensed[3], after: licensed[4] } : undefined;
const servedBundles = new Map<string, string>();
const maskColor = "#565f68";
try {
  await mkdir(directory, { recursive: true });
  const audio = Buffer.from(await demoAudio(50).arrayBuffer());
  for (const fixture of assets) {
    const artwork = await readFile(fixture.artworkPath);
    if (fixture.artworkHash && checksum(artwork) !== fixture.artworkHash) {
      throw new Error(`Artwork differs from the reviewed hash: ${fixture.cover}`);
    }
    for (const screen of widths) {
      for (const [version, origin] of [["before", baseline], ["after", candidate]] as const) {
        if (!origin) continue;
        const page = await browser.newPage({ viewport: screen, reducedMotion: "reduce", ...(licensed && { serviceWorkers: "block" }) });
        try {
          const originUrl = new URL(origin);
          if (licensed) await page.route("**/*", (route) => new URL(route.request().url()).origin === originUrl.origin
            ? route.continue() : route.abort());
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
          if (licensed) {
            const script = await page.locator('script[type="module"][src]').first().getAttribute("src");
            if (!script) throw new Error(`Missing player entry bundle: ${version}`);
            const url = new URL(script, origin).href;
            if (new URL(url).origin !== originUrl.origin) throw new Error("Expected a locally served player bundle");
            const bundle = await page.request.get(url, { maxRedirects: 0 });
            if (!bundle.ok()) throw new Error(`Could not read player entry bundle: ${version}`);
            const fingerprint = checksum(await bundle.body());
            if (servedBundles.has(version) && servedBundles.get(version) !== fingerprint) {
              throw new Error(`The served player entry bundle changed during the capture: ${version}`);
            }
            servedBundles.set(version, fingerprint);
            if (servedBundles.size === 2 && servedBundles.get("before") === servedBundles.get("after")) {
              throw new Error("The baseline and candidate serve identical player entry bundles");
            }
          }
          await page.getByLabel("Audio file", { exact: true }).setInputFiles({ name: "generated-audio.wav", mimeType: "audio/wav", buffer: audio });
          await page.getByLabel("Recording title", { exact: true }).fill(fixture.title);
          await page.getByLabel("Album", { exact: true }).fill(fixture.album);
          await page.getByLabel("Artist", { exact: true }).fill(fixture.artist);
          await page.getByLabel("Album artwork (optional)", { exact: true })
            .setInputFiles({ name: fixture.artworkName, mimeType: fixture.artworkMime, buffer: artwork });
          const start = performance.now();
          await page.getByRole("button", { name: "Open player" }).click();
          await page.getByRole("button", { name: "Play", exact: true }).waitFor();
          const initializationMs = Math.round(performance.now() - start);
          await page.locator(".demo-now-playing .demo-cover img").waitFor();

          let profile: z.infer<typeof profileResponse> | undefined;
          if (fixture.catalog && version === "after") {
            await page.getByRole("button", { name: "Album theme", exact: true }).click();
            const response = page.waitForResponse((result) => result.url().includes("/api/typography/profile"));
            await page.getByRole("button", { name: "Check the catalog for this cover" }).click();
            const result = await response;
            if (licensed) {
              profile = z.object({ profile: profileResponse }).parse(await result.json()).profile;
              if (profile.edition.artworkHash !== fixture.artworkHash || profile.status !== "resolved" || !profile.roles["album-title"]) {
                throw new Error(`No resolved profile for the captured artwork: ${fixture.cover}`);
              }
              await page.waitForFunction((id) => document.querySelector(".album-inspector-typography")?.getAttribute("data-profile-id") === id,
                profile.id);
            } else {
              await page.getByText(/Visual approximation · Archivo/).waitFor();
            }
            await page.getByRole("button", { name: "Back to lyrics", exact: true }).filter({ visible: true }).click();
          }

          await page.getByRole("button", { name: "Play", exact: true }).click();
          await page.waitForFunction(() => {
            const media = document.querySelector("audio");
            return media && media.currentTime > .15;
          });
          if (licensed) await page.evaluate(() => document.fonts.ready.then(() => undefined));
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
            const album = document.querySelector(".demo-stage-heading");
            const albumTreatment = album?.querySelector(".album-typography-title");
            const clips = [title, album, document.querySelector(".lyric-active")].some((item) =>
              item instanceof HTMLElement && item.scrollWidth > item.clientWidth + 1);
            const [geometry, albumGeometry] = [treatment, albumTreatment].map((node) => {
              if (!node) return null;
              const style = getComputedStyle(node);
              return {
                tracking: style.getPropertyValue("--type-tracking"), width: style.getPropertyValue("--type-width"),
                slant: style.getPropertyValue("--type-slant"), texture: style.getPropertyValue("--type-texture"),
                composition: node.getAttribute("data-composition") ?? "",
              };
            });
            return { frames, material: treatment?.getAttribute("data-material"),
              font: title ? getComputedStyle(treatment ?? title).fontFamily : null, geometry,
              albumFont: album ? getComputedStyle(albumTreatment ?? album).fontFamily : null,
              albumMaterial: albumTreatment?.getAttribute("data-material"), albumGeometry,
              clips, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
          });
          const file = `${fixture.cover}-${screen.key}-${version}.png`;
          const covers = page.locator(".demo-cover img:visible, .album-typography-title img:visible, img[src^='blob:']:visible, img[src^='data:']:visible");
          const masks = licensed ? await covers.evaluateAll((images) => images.map((image) => {
            const rect = image.getBoundingClientRect();
            return [Math.floor(rect.x + scrollX + rect.width / 2), Math.floor(rect.y + scrollY + rect.height / 2)];
          })) : [];
          if (licensed && !masks.length) throw new Error(`No cover images to mask: ${fixture.cover}`);
          const titleBounds = await page.evaluate(() => {
            const [track, album] = ["#track-title", ".demo-stage-heading > span:first-child"].map((selector) => {
              const title = document.querySelector(selector);
              const text = title?.querySelector(".album-typography-title") ?? title;
              if (!text?.textContent?.trim() || text.querySelector("img")) return null;
              const range = document.createRange();
              range.selectNodeContents(text);
              const { left, top, right, bottom, width, height } = range.getBoundingClientRect();
              if (width <= 0 || height <= 0) return null;
              return [Math.max(0, Math.floor(left + scrollX) - 3), Math.max(0, Math.floor(top + scrollY) - 3),
                Math.min(document.documentElement.scrollWidth, Math.ceil(right + scrollX) + 3),
                Math.min(document.documentElement.scrollHeight, Math.ceil(bottom + scrollY) + 3)];
            });
            return { track: track ?? null, album: album ?? null };
          });
          const screenshot = await page.screenshot({ fullPage: true,
            ...(licensed && { mask: [covers], maskColor }),
          });
          if (licensed) {
            execFileSync(python, ["-c", [
              "import io,json,sys",
              "from PIL import Image,ImageColor",
              "image=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGB')",
              "color=ImageColor.getrgb(sys.argv[2])",
              "assert all(image.getpixel(tuple(point))==color for point in json.loads(sys.argv[1])), 'A cover mask failed'",
            ].join("\n"), JSON.stringify(masks), maskColor], { input: screenshot });
          }
          await writeFile(join(directory, file), screenshot);
          captured.push({ fixture: fixture.cover, album: fixture.album, version, device: screen.key, file, initializationMs, ...metrics, titleBounds,
            ...(licensed && { artworkSha256: fixture.artworkHash, screenshotSha256: checksum(screenshot), coverMasked: true,
              build: builds?.[version], servedBundleSha256: servedBundles.get(version),
              profileId: profile?.id, albumMethod: profile?.roles["album-title"]?.method }),
          });
        } finally { await page.close(); }
      }
    }
  }
  if (!licensed) await captureShaping(candidate, directory);
} finally {
  await browser.close();
  await engine.close();
}

async function captureShaping(candidate: string, directory: string) {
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
}

await writeFile(join(directory, licensed ? "licensed-player-comparisons.json" : "player-comparisons.json"),
  JSON.stringify(captured, null, 2));
const esc = (value: string) => value.replace(/[<>&"]/g, (char) =>
  ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[char] ?? char);
const rows = assets.flatMap((fixture) => widths.map(({ key }) => {
  const views = captured.filter((view) => view.fixture === fixture.cover && view.device === key);
  return `<section><h2>${esc(fixture.album)} · ${key}</h2><div class="views">${views.map((view) =>
    `<figure><img src="${view.file}" alt="${esc(view.album)} ${view.version} player on ${key}"><figcaption>${view.version}.
    ${view.material ? `${esc(view.material)} material. ` : ""}${view.clips || view.overflow ? "Overflow detected." : "No horizontal overflow measured."}
    </figcaption></figure>`).join("")}</div></section>`;
})).join("");
if (!licensed) await writeFile(join(directory, "player-comparisons.html"), `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Chromo player typography comparison</title>
<style>body{background:#111524;color:#f7f4ff;font:1rem/1.5 system-ui;margin:2rem}figure{margin:0}img{display:block;max-width:100%}
.views{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(24rem,100%),1fr));gap:1rem}a{color:#b4d7ff}</style>
<h1>Chromo player typography comparison</h1><p>Generated artwork and audio. Chromium desktop and mobile viewports.</p>
<p><a href="recognition.html">Lettering regions and candidate scores</a></p>${rows}</html>`);
