import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { neutralDirection } from "../../shared/typography";
import { demoAudio } from "../../src/visualizer/demo";
import { ratio, type Rgb, type ThemeRecipe } from "../../src/visualizer/palette";

const recordings = [
  { title: "Night Recording", album: "Night", color: "#142d60", recipe: "blue-hour" },
  { title: "Morning Recording", album: "Morning", color: "#ffedce", recipe: "paper-sun" },
  { title: "Signal Recording", album: "Signal", color: "#e21981", recipe: "afterimage" },
  { title: "Night Reprise", album: "Night", color: "#152e61", recipe: "blue-hour" },
] as const;

async function holdArtwork(page: Page, fileName: string) {
  await page.addInitScript((name) => {
    const decode = window.createImageBitmap.bind(window);
    const released = new Promise<void>((resolve) => document.addEventListener("release-test-cover", () => resolve(), { once: true }));
    window.createImageBitmap = async (source) => {
      if (!(source instanceof File) || source.name !== name) return decode(source);
      document.documentElement.dataset.fixtureArtwork = "pending";
      await released;
      const bitmap = await decode(source);
      document.documentElement.dataset.fixtureArtwork = "decoded";
      return bitmap;
    };
  }, fileName);
}

async function pairRecordings(
  page: Page,
  selected: readonly { title: string; album: string; color: string; recipe: ThemeRecipe; accent?: string }[] = recordings.slice(0, 2),
  pendingRecipe?: string,
) {
  await page.goto("/import");
  await page.getByRole("button", { name: "Use export file" }).click();
  const entries = selected.map(({ title, album }, index) => ({ source: "spotify", id: `fixture-${index}`, title, album, availability: "listed" }));
  await page.getByLabel("Chromo JSON playlist export").setInputFiles({
    name: "album-playlist.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ title: "Album playlist", entries })),
  });
  await page.getByRole("link", { name: "Open library" }).click();
  const audio = { name: "original.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()) };
  for (const [index, { title, color, recipe, accent }] of selected.entries()) {
    await page.getByRole("link", { name: `Use local audio for ${title}, entry ${index + 1}` }).click();
    await page.getByLabel("Audio file", { exact: true }).setInputFiles(audio);
    const dataUrl = await page.evaluate(({ fill, accent }) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = accent ? 512 : 32;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas is unavailable");
      context.fillStyle = fill;
      context.fillRect(0, 0, canvas.width, canvas.height);
      if (accent) {
        context.fillStyle = accent;
        context.fillRect(230, 230, 48, 48);
      }
      return canvas.toDataURL();
    }, { fill: color, accent });
    await page.getByLabel("Album artwork (optional)").setInputFiles({
      name: `${recipe}.png`, mimeType: "image/png", buffer: Buffer.from(dataUrl.split(",")[1] ?? "", "base64"),
    });
    await page.getByRole("checkbox", { name: /same recording/ }).check();
    await page.getByRole("button", { name: "Open player" }).click();
    if (recipe !== pendingRecipe) {
      await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-artwork-palette", "true");
      await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-theme", recipe);
    }
    if (index < selected.length - 1) await page.getByRole("link", { name: "Library", exact: true }).click();
  }
}

test.use({ reducedMotion: "no-preference" });

const sleeve = (page: Page) => page.locator(".demo-sleeve");
const back = (page: Page) => page.getByRole("button", { name: "Previous playlist track" });
const next = (page: Page) => page.getByRole("button", { name: "Next playlist track" });

test("a prepared recording updates its cover and type while only the backdrop blends", async ({ page }) => {
  await pairRecordings(page);
  const atMorning = page.url();
  const historyLength = await page.evaluate(() => history.length);
  await back(page).click();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(sleeve(page)).toHaveAttribute("data-theme", "blue-hour");
  await expect(sleeve(page).locator(".demo-now-playing img")).toHaveJSProperty("complete", true);
  await expect.poll(() => sleeve(page).evaluate((element) => getComputedStyle(element).getPropertyValue("--display-style"))).toBe("normal");
  expect(await page.evaluate(() => history.length)).toBe(historyLength);

  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("button", { name: "Choose another recording" }).click();
  await page.getByRole("button", { name: /Morning Recording.*Playlist entry 2/ }).click();
  await expect(page).toHaveURL(atMorning);
  await expect(sleeve(page)).toHaveAttribute("data-theme", "paper-sun");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
});

test("the same album colors reach navigation, transport, slider, and the open source sheet", async ({ page, browserName }) => {
  await pairRecordings(page);
  const chrome = page.locator(".chromo-demo[data-listening]");
  const play = page.getByRole("button", { name: "Play", exact: true });
  const slider = page.getByRole("slider", { name: "Playback position" });
  const playColor = await play.evaluate((button) => getComputedStyle(button).backgroundColor);
  const before = await chrome.evaluate((element) => {
    const css = getComputedStyle(element);
    const head = element.querySelector(".studio-header");
    const controls = element.querySelector(".demo-controls");
    return {
      page: css.backgroundColor,
      header: head ? getComputedStyle(head).backgroundColor : "",
      transport: controls ? getComputedStyle(controls).backgroundColor : "",
    };
  });
  await expect(chrome).toHaveCSS("color-scheme", "light");
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  for (let step = 0; step < 14 && !(await slider.evaluate((input) => document.activeElement === input)); step++) {
    await page.keyboard.press(tab);
  }
  await expect(slider).toBeFocused();
  await expect(slider).toHaveCSS("outline-style", "solid");
  await slider.press("ArrowRight");
  await expect.poll(() => slider.evaluate((input) => input.style.getPropertyValue("--played"))).not.toBe("0%");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Lyrics source" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS("color-scheme", "light");
  await expect(dialog).toHaveCSS("background-color", await chrome.evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--raised)";
    element.appendChild(probe);
    const result = getComputedStyle(probe).color;
    probe.remove();
    return result;
  }));
  await page.keyboard.press("Escape");

  await back(page).click();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(chrome).toHaveCSS("color-scheme", "dark");
  await expect(chrome).not.toHaveCSS("background-color", before.page);
  await expect(chrome.locator(".studio-header")).not.toHaveCSS("background-color", before.header);
  await expect(chrome.locator(".demo-controls")).not.toHaveCSS("background-color", before.transport);
  await expect(play).not.toHaveCSS("background-color", playColor);
  await expect(slider).toHaveCSS("accent-color", await play.evaluate((button) => getComputedStyle(button).backgroundColor));
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page.locator(".studio-playback")).toHaveAttribute("data-mini", "true");
  await expect(play).toBeVisible();
});

test("unavailable display fonts leave playback ready and preserve motion preferences", async ({ page }) => {
  await pairRecordings(page);
  await page.evaluate(() => {
    const check = document.fonts.check.bind(document.fonts);
    const load = document.fonts.load.bind(document.fonts);
    document.fonts.check = (font, sample) => font.startsWith("italic") ? false : check(font, sample);
    document.fonts.load = (font, text) => font.startsWith("italic") ? new Promise(() => {}) : load(font, text);
  });
  await back(page).click();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(sleeve(page)).toHaveAttribute("data-theme", "blue-hour");
  await expect(sleeve(page)).toHaveCSS("--display", '"DM Sans Variable", system-ui, sans-serif');
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await next(page).click();
  await expect(page.getByRole("heading", { name: "Morning Recording" })).toBeFocused();
  await expect(page.locator(".chromo-demo[data-listening]")).toHaveCSS("transition-property", "all");
  await expect(page.locator(".chromo-demo[data-listening]")).toHaveCSS("transition-duration", "0s");
  await page.emulateMedia({ reducedMotion: "no-preference", contrast: "more" });
  await back(page).click();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(page.locator(".demo-player")).toHaveAttribute("data-high-contrast", "true");
  await expect(page.locator(".chromo-demo[data-listening]")).toHaveCSS("transition-duration", "0s");
});

test("rapid skips and a resize leave the current artwork, focus, and lyric contrast intact", async ({ page }) => {
  await pairRecordings(page, recordings.slice(0, 3));
  const main = page.locator(".chromo-demo[data-listening]");
  await expect.poll(() => main.evaluate((stage) => stage.getAnimations().filter((animation) => animation.playState === "running").length)).toBe(0);
  const colors = await main.evaluate(async (stage) => {
    const settled = getComputedStyle(stage).getPropertyValue("--album-light");
    const prev = document.querySelector<HTMLButtonElement>('[aria-label="Previous playlist track"]');
    prev?.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const middle = getComputedStyle(stage).getPropertyValue("--album-light");
    const target = stage.style.getPropertyValue("--album-light");
    const active = stage.querySelector(".lyric-active, .lyric-stage[data-lyric-status] h2");
    const sleeve = stage.querySelector(".demo-sleeve");
    const foreground = active ? getComputedStyle(active).color : "";
    const background = sleeve ? getComputedStyle(sleeve).backgroundColor : "";
    const chrome = getComputedStyle(stage);
    const canvas = stage.querySelector<HTMLCanvasElement>(".album-backdrop");
    const context = canvas?.getContext("2d");
    if (!canvas || !context) throw new Error("Missing album backdrop");
    const pixels = [0.12, 0.5, 0.88].flatMap((x) => [0.17, 0.5, 0.82].map((y) => {
      const pixel = context.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data;
      return [pixel[0], pixel[1], pixel[2]] as Rgb;
    }));
    const labels = [chrome.getPropertyValue("--listen-ink"), chrome.getPropertyValue("--listen-muted")];
    const currentButton = document.querySelector<HTMLButtonElement>('[aria-label="Previous playlist track"]');
    currentButton?.click();
    return { settled, middle, target, foreground, background, pixels, labels };
  });
  expect(colors.middle).not.toBe(colors.target);
  const rgb = (css: string): Rgb => {
    const channels = css.match(/\d+(?:\.\d+)?/g)?.map(Number);
    const [r, g, b] = channels ?? [];
    if (r === undefined || g === undefined || b === undefined) throw new Error(`Expected RGB color, received ${css}`);
    return [r, g, b];
  };
  expect(ratio(rgb(colors.foreground), rgb(colors.background))).toBeGreaterThanOrEqual(4.5);
  const labelColors = colors.labels.map((hex) => {
    const digits = hex.trim().slice(1);
    expect(digits).toMatch(/^[a-f0-9]{6}$/i);
    const byte = (offset: number) => Number.parseInt(digits.slice(offset, offset + 2), 16);
    return [byte(0), byte(2), byte(4)] satisfies Rgb;
  });
  for (const pixel of colors.pixels) {
    for (const text of [rgb(colors.foreground), ...labelColors]) {
      expect(ratio(text, pixel)).toBeGreaterThanOrEqual(4.5);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(sleeve(page)).toHaveAttribute("data-theme", "blue-hour");
  await expect(sleeve(page)).toHaveAttribute("data-artwork-palette", "true");
  await expect(page.locator("audio")).toHaveJSProperty("paused", true);
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
  await expect(main).toHaveCSS("color-scheme", "dark");
  await expect(main.locator(".demo-controls")).not.toHaveCSS("background-color", "rgb(23, 25, 20)");
  await page.waitForTimeout(450);
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(sleeve(page).locator(".demo-now-playing img")).toHaveJSProperty("complete", true);
});

test("slightly different encodings of the same album cover share the presentation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pairRecordings(page, [recordings[0], recordings[3]]);
  await expect(sleeve(page)).toHaveAttribute("data-cover-layout", "start");
  await expect(page.locator(".chromo-demo[data-listening]")).toHaveAttribute("data-instant-album", "");
  const presentation = () => sleeve(page).evaluate((element) => ({
    palette: getComputedStyle(element).backgroundColor,
    lighting: getComputedStyle(element).getPropertyValue("--album-light"),
    width: getComputedStyle(element).getPropertyValue("--cover-width"),
  }));
  let original = { palette: "", lighting: "", width: "" };
  await expect.poll(async () => {
    original = await presentation();
    return Object.values(original).every(Boolean);
  }).toBe(true);
  await back(page).click();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(sleeve(page)).toHaveCSS("background-color", original.palette);
  await expect(sleeve(page)).toHaveCSS("--album-light", original.lighting);
  await expect(sleeve(page)).toHaveCSS("--cover-width", original.width);
});


test("near-identical covers with different accents keep their own lighting", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pairRecordings(page, [
    { ...recordings[0], color: "#080808", accent: "#ff2020" },
    { ...recordings[3], color: "#080808", accent: "#20ff20" },
  ]);
  const shell = page.locator(".chromo-demo[data-listening]");
  const lighting = () => shell.evaluate((element) => (element as HTMLElement).style.getPropertyValue("--album-light"));
  await expect.poll(lighting).toBe("#20ff20");
  await back(page).click();
  await expect.poll(lighting).toBe("#ff2020");
  await next(page).click();
  await expect.poll(lighting).toBe("#20ff20");
});

test("late artwork keeps the current lyric steady and activates at the next timed cue", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await holdArtwork(page, "delayed.png");
  await page.goto("/local-audio");
  const audio = Buffer.from(await demoAudio(50).arrayBuffer());
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({ name: "fixture.wav", mimeType: "audio/wav", buffer: audio });
  await page.getByLabel("Recording title", { exact: true }).fill("Delayed cover");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 72;
    canvas.height = 48;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#12151f";
    ctx.fillRect(0, 0, 72, 48);
    ctx.fillStyle = "#f8f8e0";
    ctx.fillRect(18, 8, 25, 25);
    return canvas.toDataURL().split(",")[1] ?? "";
  });
  await page.getByLabel("Album artwork (optional)").setInputFiles({ name: "delayed.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.getByRole("button", { name: "Open player" }).click();
  await expect(sleeve(page).locator(".demo-cover-placeholder")).toBeVisible();
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Import lyrics", exact: true }).click();
  await page.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "lyrics.lrc", mimeType: "text/plain", buffer: Buffer.from("[00:00.00] First phrase stays steady\n[00:10.00] Next phrase enters\n[00:14.00] A final phrase"),
  });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(.2);
  await expect(sleeve(page).locator(".lyric-active")).toHaveText("First phrase stays steady");
  const line = sleeve(page).locator(".lyric-active");
  const lineGeometry = () => line.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const stage = element.closest(".demo-sleeve")?.getBoundingClientRect();
    return { y: box.y - (stage?.y ?? 0), width: box.width, height: box.height };
  });
  const firstPosition = await lineGeometry();
  const firstStyle = await sleeve(page).evaluate((element) => getComputedStyle(element).getPropertyValue("--display"));
  const chrome = page.locator(".chromo-demo[data-listening]");
  const fallbackColor = await chrome.evaluate((element) => getComputedStyle(element).backgroundColor);
  await page.evaluate(() => document.dispatchEvent(new Event("release-test-cover")));
  await expect(sleeve(page).locator(".demo-now-playing img")).toBeVisible();
  await expect(chrome).not.toHaveCSS("background-color", fallbackColor);
  await expect(sleeve(page).locator(".lyric-active")).toHaveText("First phrase stays steady");
  await expect(sleeve(page)).toHaveCSS("--display", firstStyle);
  await expect(sleeve(page)).not.toHaveAttribute("data-cover-layout", /./);
  expect(await lineGeometry()).toEqual(firstPosition);
  await page.locator("audio").evaluate((audio: HTMLAudioElement) => { audio.currentTime = 10.02; });
  await expect(line).toHaveText("Next phrase enters");
  await expect(sleeve(page)).toHaveAttribute("data-cover-layout", /^(start|center|end)$/);
  const shape = await sleeve(page).locator(".demo-now-playing img").evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight);
  expect(shape).toBeGreaterThan(1.45);
  expect(shape).toBeLessThan(1.55);
});


test("a provisional profile without a recognition job stops polling", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await page.clock.install();
  await pairRecordings(page, recordings.slice(0, 1));
  let lookups = 0;
  await page.route("**/api/typography/profile?provider=artwork&*", (route) => {
    lookups += 1;
    return route.fulfill({ json: { profile: {
      id: "fixture-fallback", schemaVersion: 1, status: "provisional", resolverVersion: "fixture",
      resolvedAt: "2026-12-11T00:00:00Z", catalogVersion: null, modelVersion: null,
      edition: { key: "fixture.release", title: "Night", artist: "Fixture artist", edition: "Original",
        artworkHash: new URL(route.request().url()).searchParams.get("id"), references: [], evidence: "Browser fixture." },
      direction: neutralDirection, recognition: null, roles: {},
    } } });
  });
  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  await page.getByRole("button", { name: "Check the catalog for this cover" }).click();
  await expect(page.locator('[data-profile-id="fixture-fallback"]').first()).toBeVisible();
  await page.clock.runFor(13_000);
  expect(lookups).toBe(1);
});

test("a catalog typography upgrade after the worker budget waits for the next lyric cue", async ({ page }) => {
  test.setTimeout(45_000);
  await page.clock.install();
  await page.goto("/local-audio");
  const wordmark = await readFile(new URL("./fixtures/typography-wordmark.png", import.meta.url));
  const wordmarkHash = createHash("sha256").update(wordmark).digest("hex");
  const lettering = {
    id: "fixture.wordmark", hash: wordmarkHash, role: "album-title", text: "Fixture album",
    classification: "wordmark", source: "https://example.com/fixture-wordmark", license: "Original test artwork",
    version: 1, transformation: "scale-proportionally", width: 128, height: 32,
  };
  const bytes = await readFile("node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const family = `Chromo-${hash}`;
  const font = {
    id: "fixture.regular", family: "Fixture", variant: "Regular", hash, notice: "a".repeat(64),
    classification: "sans", weight: 400, italic: false, axes: [{ tag: "wght", min: 100, default: 400, max: 1000 }], scripts: ["Latn"], languages: ["en"],
    coverage: [[32, 126]],
  };
  let releaseProfile: (() => void) | undefined;
  const profileReady = new Promise<void>((resolve) => { releaseProfile = resolve; });
  let requests = 0;
  await page.route("**/api/typography/profile?*", async (route) => {
    const { searchParams } = new URL(route.request().url());
    const artworkHash = searchParams.get("id");
    if (searchParams.get("provider") !== "artwork" || !artworkHash || !/^[a-f0-9]{64}$/.test(artworkHash)) {
      await route.fulfill({ json: { profile: null } });
      return;
    }
    const attempt = ++requests;
    const pending = attempt < 8;
    if (attempt === 2) {
      await route.fulfill({ status: 503 });
      return;
    }
    if (!pending) await profileReady;
    await route.fulfill({ json: { profile: {
      id: pending ? "fixture-pending" : "fixture-resolved", schemaVersion: 1, status: "resolved", resolverVersion: "fixture",
      resolvedAt: "2026-12-11T00:00:00Z", catalogVersion: hash, modelVersion: null,
      edition: { key: "fixture.release", title: "Fixture album", artist: "Fixture artist", edition: "Original",
        artworkHash, references: [], evidence: "Browser test fixture." },
      direction: neutralDirection, recognition: null,
      ...(pending ? { recognitionPending: true } : {}),
      roles: pending ? {
        "album-title": { method: "authorized-lettering", alternatives: [], lettering },
        "track-title": { method: "authorized-lettering", alternatives: [], lettering: { ...lettering, role: "track-title" } },
      } : {
        "primary-lyrics": { method: "verified-original", alternatives: [], font },
        "album-title": { method: "knowledge-based-substitute", alternatives: [], font, axes: { wght: 650 }, substitute: {
          role: "album-title", originalFontId: "fixture.original", originalFamily: "Fixture Original",
          substituteFontId: font.id, reason: "The original license does not allow delivery.",
          reviewedOn: "2026-12-11",
        } },
      },
    } } });
  });
  await page.route(`**/api/typography/asset?hash=${hash}`, (route) =>
    route.fulfill({ body: bytes, contentType: "font/woff2" }));
  await page.route(`**/api/typography/asset?hash=${wordmarkHash}`, (route) =>
    route.fulfill({ body: wordmark, contentType: "image/png" }));
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({
    name: "fixture.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()),
  });
  await page.getByLabel("Recording title", { exact: true }).fill("Catalog fixture");
  await page.getByLabel("Album", { exact: true }).fill("Fixture album");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "#142d60";
    context.fillRect(0, 0, 32, 32);
    return canvas.toDataURL().split(",")[1];
  });
  await page.getByLabel("Album artwork (optional)").setInputFiles({
    name: "fixture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
  });
  await page.getByRole("button", { name: "Open player" }).click();
  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  const request = page.waitForRequest("**/api/typography/profile?*");
  await page.getByRole("button", { name: "Check the catalog for this cover" }).click();
  await request;
  await expect(page.locator('[data-profile-id="fixture-pending"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Back to lyrics" }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Import lyrics", exact: true }).click();
  const lyricsFile = page.getByLabel("Import lyrics for this recording");
  await expect(lyricsFile).toBeEnabled();
  await lyricsFile.setInputFiles({
    name: "lyrics.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ kind: "timed",
      lines: [{ kind: "line", id: "first", startMs: 100, endMs: 8_000, text: "First phrase" },
        { kind: "line", id: "second", startMs: 8_000, endMs: 12_000, text: "Next phrase" }],
    })),
  });
  await expect(page.getByText("Imported and selected for this track.")).toBeVisible();
  await page.keyboard.press("Escape");
  const unavailable = page.waitForResponse("**/api/typography/profile?*", { timeout: 5_000 });
  await page.clock.fastForward(12_000);
  expect((await unavailable).status()).toBe(503);
  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  await expect(page.locator('[data-profile-id="fixture-pending"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Back to lyrics" }).filter({ visible: true }).click();
  for (let attempt = 3; attempt < 8; attempt += 1) {
    const response = page.waitForResponse("**/api/typography/profile?*", { timeout: 5_000 });
    await page.clock.fastForward(12_000);
    expect((await (await response).json()).profile.recognitionPending).toBe(true);
    expect(requests).toBe(attempt);
  }
  const audio = page.locator("audio");
  const line = sleeve(page).locator(".lyric-active");
  const mark = sleeve(page).locator('.album-typography-title img[alt="Fixture album"]');
  await expect(mark).toHaveCount(1);
  await expect(mark).toBeVisible();
  await expect.poll(() => mark.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(128);
  await expect(page.getByRole("heading", { name: "Catalog fixture" })).toBeVisible();
  await expect(line.getByRole("img")).toHaveCount(0);
  await page.clock.fastForward(12_000);
  await page.getByRole("button", { name: "Play", exact: true }).press("Enter");
  await expect(line).toHaveText("First phrase");
  const before = await audio.evaluate((element: HTMLAudioElement) => element.currentTime);
  releaseProfile?.();
  await expect.poll(() => requests).toBe(8);
  await expect.poll(() => page.evaluate((name) =>
    Array.from(document.fonts).some((face) => face.family === name && face.status === "loaded"), family)).toBe(true);
  await expect(line).toHaveText("First phrase");
  await expect(line).not.toHaveCSS("font-family", new RegExp(family));
  await expect(audio).toHaveJSProperty("paused", false);
  await expect.poll(() => audio.evaluate((element: HTMLAudioElement) => element.currentTime)).toBeGreaterThan(before);
  await audio.evaluate((element: HTMLAudioElement) => { element.currentTime = 6; });
  await expect(line).toHaveText("First phrase");
  await expect(line).not.toHaveCSS("font-family", new RegExp(family));
  await expect(line).toHaveText("Next phrase");
  await expect(line).toHaveCSS("font-family", new RegExp(family));
  await expect(mark).toHaveCount(0);
  const albumTitle = sleeve(page).locator(".album-typography-title").filter({ hasText: /^Fixture album$/ });
  await expect(albumTitle).toHaveCSS("font-variation-settings", '"wght" 650');
  await expect(audio).toHaveJSProperty("paused", false);
  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  await expect(page.getByText("Reviewed substitute · Fixture Regular", { exact: true })).toBeVisible();
  await expect(page.getByText("Original typeface: Fixture Original", { exact: true })).toBeVisible();
  await expect(page.getByText("The original license does not allow delivery.", { exact: true })).toBeVisible();
});

for (const source of ["OCR", "reviewed"]) {
  test(`returning to an album checks whether its ${source} profile is still available`, { tag: "@ci-single-viewport" }, async ({ page }) => {
    await pairRecordings(page);
    const inspector = page.getByRole("button", { name: "Album theme", exact: true });
    let allowed = true;
    let originalHash: string | null = null;
    let originalLookups = 0;
    await page.route("**/api/typography/profile?*", async (route) => {
      const { searchParams } = new URL(route.request().url());
      const artworkHash = searchParams.get("id");
      if (searchParams.get("provider") !== "artwork" || !artworkHash || !/^[a-f0-9]{64}$/.test(artworkHash)) {
        await route.fulfill({ json: { profile: null } });
        return;
      }
      originalHash ??= artworkHash;
      if (artworkHash === originalHash) originalLookups += 1;
      const profile = allowed && artworkHash === originalHash ? {
        id: "fixture-recognized", schemaVersion: 1, status: "resolved", resolverVersion: "fixture",
        resolvedAt: "2026-12-11T00:00:00Z", catalogVersion: "a".repeat(64), modelVersion: source === "OCR" ? "fixture-ocr" : null,
        edition: { key: "fixture.release", title: "Morning", artist: "Fixture artist", edition: "Original",
          artworkHash, references: [], evidence: "Browser test fixture." },
        direction: neutralDirection, recognition: null, roles: {},
      } : null;
      await route.fulfill({ json: { profile }, headers: { "cache-control": "no-store" } });
    });

    await inspector.click();
    await page.getByRole("button", { name: "Check the catalog for this cover" }).click();
    const recognized = page.locator('[data-profile-id="fixture-recognized"]').first();
    await expect(recognized).toBeVisible();
    await page.getByRole("button", { name: "Back to lyrics" }).filter({ visible: true }).click();
    await back(page).click();
    await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
    allowed = false;
    await next(page).click();
    await expect(page.getByRole("heading", { name: "Morning Recording" })).toBeFocused();
    await inspector.click();
    const lookup = page.getByRole("button", { name: "Check the catalog for this cover" });
    if (await lookup.isVisible()) await lookup.click();
    await expect.poll(() => originalLookups).toBe(2);
    await expect(recognized).toHaveCount(0);
  });
}

test("a decoded cover from a discarded queue cannot take over the current sleeve", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await holdArtwork(page, "afterimage.png");
  await pairRecordings(page, recordings.slice(0, 3), "afterimage");
  await expect(page.locator("html")).toHaveAttribute("data-fixture-artwork", "pending");
  await expect(sleeve(page).locator(".demo-cover-placeholder")).toBeVisible();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Clear imported playlist" }).click();
  await page.getByRole("link", { name: "Open player" }).click();
  await expect(page.getByRole("heading", { name: "Porch Light" })).toBeFocused();
  const chrome = page.locator(".chromo-demo[data-listening]");
  const pageColor = await chrome.evaluate((element) => getComputedStyle(element).backgroundColor);
  await page.evaluate(() => document.dispatchEvent(new Event("release-test-cover")));
  await expect(page.locator("html")).toHaveAttribute("data-fixture-artwork", "decoded");
  await expect(sleeve(page)).toHaveAttribute("data-theme", "blue-hour");
  await expect(sleeve(page)).not.toHaveAttribute("data-local-album", /./);
  await expect(chrome).toHaveCSS("background-color", pageColor);
  await expect(page.getByRole("heading", { name: "Porch Light" })).toBeFocused();
});

test("a cold same-album cover does not stop preloading the next distinct album", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window);
    window.createImageBitmap = async (source) => {
      if (source instanceof File) {
        document.documentElement.dataset.decodedCovers += `|${source.name}`;
      }
      return decode(source);
    };
  });
  await pairRecordings(page, [
    recordings[0], recordings[3], recordings[1], recordings[2],
    { title: "Last Recording", album: "Last", color: "#333333", recipe: "blue-hour" },
  ]);
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.locator("html").evaluate((html) => { html.dataset.decodedCovers = ""; });
  await page.getByRole("link", { name: /play local audio for Night Recording/i }).click();
  await expect(page.getByRole("heading", { name: "Night Recording", exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-decoded-covers", /paper-sun\.png/);
});

test("saved intensity changes the glow for a local cover with a distinct accent", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pairRecordings(page, [{ ...recordings[0], color: "#080808", accent: "#ff2020" }]);
  const recordingUrl = page.url();
  const glow = () => sleeve(page).evaluate((stage) => getComputedStyle(stage).backgroundImage);
  const backdrop = sleeve(page).locator(".album-backdrop");
  const samples = [];
  for (const intensity of ["low", "high"]) {
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByLabel("Album background intensity").selectOption(intensity);
    await page.getByRole("button", { name: "Save settings" }).click();
    await page.goBack();
    await expect(page).toHaveURL(recordingUrl);
    await expect(page.locator(".chromo-demo")).toHaveAttribute("data-listening-local-accent", "");
    await expect(backdrop).toHaveCSS("opacity", intensity === "low" ? "0.48" : "1");
    await expect(sleeve(page).locator(".demo-now-playing")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    samples.push(await glow());
  }
  expect(samples[0]).toContain("radial-gradient");
  expect(samples[1]).toContain("radial-gradient");
  expect(samples[0]).not.toBe(samples[1]);
});
