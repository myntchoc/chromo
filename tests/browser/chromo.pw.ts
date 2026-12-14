import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { demoAudio } from "../../src/visualizer/demo";
import { ratio, type Rgb } from "../../src/visualizer/palette";
import { tagWave } from "./fixtures/tagged-wave";

test.beforeEach(async ({ context, baseURL }) => {
  await context.route(/^https?:/, (route) => new URL(route.request().url()).origin === baseURL
    ? route.continue() : route.abort());
});

test("page titles identify Studio routes and follow browser history", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Studio | Chromo");
  await page.getByRole("link", { name: "Try demo" }).click();
  await expect(page).toHaveTitle("Now playing | Chromo");
  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  await expect(page).toHaveTitle("Album theme | Chromo");
  await page.goBack();
  await expect(page).toHaveTitle("Now playing | Chromo");

  for (const [path, title] of [
    ["/library", "Library"], ["/settings", "Settings"], ["/local-audio", "Local audio"],
    ["/import", "Import playlist"], ["/import/summary", "Playlist import summary"], ["/account", "Account"],
  ] as const) {
    await page.goto(path);
    await expect(page).toHaveTitle(`${title} | Chromo`);
  }
});

test("keyboard users can bypass the shared navigation on Studio routes", async ({ page, browserName }) => {
  // macOS WebKit uses Option-Tab to include links in the default keyboard order.
  const nextItem = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  for (const path of ["/", "/player?track=window-open", "/import", "/library", "/settings"]) {
    await page.goto(path);
    const originalUrl = page.url();
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip, `Skip link on ${path}`).toBeAttached();
    await page.keyboard.press(nextItem);
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Enter");
    await expect(page.locator("#studio-content")).toBeFocused();
    await expect(page).toHaveURL(originalUrl);
    await page.keyboard.press(nextItem);
    expect(await page.getByRole("main").evaluate((main) => main.contains(document.activeElement))).toBe(true);
  }
});

test("player controls remain usable at twice the default text size", async ({ page }) => {
  await page.goto("/player");
  await page.locator("html").evaluate((root) => { root.style.fontSize = "200%"; });
  const play = page.getByRole("button", { name: "Play", exact: true });
  const fullscreen = page.getByRole("button", { name: "Enter fullscreen" });
  const speed = page.getByRole("combobox", { name: "Speed" });
  const timeline = page.getByRole("slider", { name: "Playback position" });

  for (const control of [play, timeline, speed, fullscreen]) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 0.99 });
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => innerWidth));
  await page.locator(".stage-display-settings summary").click();
  await expect(page.getByRole("checkbox", { name: "Album typography", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => innerWidth));
  await page.locator(".stage-display-settings summary").click();
  await speed.selectOption("1.5");
  await expect(page.locator("audio")).toHaveJSProperty("playbackRate", 1.5);
  await play.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("the active lyric and pause button stay in view when a song starts on a small screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/player?track=window-open");
  const play = page.getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeEnabled();
  await expect(play).toBeInViewport({ ratio: .98 });
  const before = await play.boundingBox();
  if (!before) throw new Error("Expected visible play button");
  await page.mouse.click(before.x + before.width / 2, before.y + before.height / 2);
  await expect(page.locator(".lyric-flow .lyric-active")).toBeInViewport({ ratio: .98 });
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  await expect(pause).toBeInViewport({ ratio: .98 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect((await pause.boundingBox())?.y).toBeCloseTo(before.y, 0);
});

test("keyboard focus survives a change from a long lyric to a short lyric", async ({ page }) => {
  await page.goto("/player");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("button", { name: "Import lyrics", exact: true }).click();
  const longLine = "All through the storm the small lamp lights the way. ".repeat(5).trim();
  await page.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "reading-window.lrc", mimeType: "text/plain",
    buffer: Buffer.from(`[00:01.00]${longLine}\n[00:06.00]Morning comes`),
  });
  await expect(page.getByText("Imported and selected for this track.")).toBeVisible();
  await page.getByRole("button", { name: "Back to lyrics" }).click();

  const audio = page.locator("audio");
  const seek = (seconds: number) => audio.evaluate((media, time) => {
    if (media instanceof HTMLAudioElement) media.currentTime = time;
  }, seconds);
  await expect(page.getByRole("slider", { name: "Playback position" })).toBeEnabled();
  await seek(2);
  const reader = page.getByRole("region", { name: "Current lyric" });
  await expect(reader).toHaveText(longLine);
  await reader.focus();
  await expect(reader).toBeFocused();

  await seek(7);
  await expect(page.locator(".lyric-active")).toHaveText("Morning comes");
  await expect(reader).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(reader).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

test("imported TTML preserves word and line timing with implicit paragraph starts", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/player");
  expect(await page.evaluate(() => [...document.fonts].some((font) => font.family.includes("Noto Sans JP")))).toBe(false);
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  const sources = page.getByRole("dialog", { name: "Lyrics source" });
  await sources.getByRole("button", { name: "Import lyrics", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  await importer.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "word-spans.ttml", mimeType: "application/ttml+xml",
    buffer: Buffer.from(`<tt xmlns="http://www.w3.org/ns/ttml" xmlns:m="http://www.w3.org/ns/ttml#metadata">
      <body><div begin="2s"><p>“<span begin="1s" end="2s">Quiet</span>, <span begin="2s" end="3s">bay</span>!”
      <span m:role="x-bg" dur="2s">Soft echo</span>
      <span m:role="x-translation" xml:lang="ar">خليج هادئ</span></p></div>
      <div begin="6s"><p dur="1s">Across the water</p></div>
      <div><p m:role="x-translation" xml:lang="ja">静かな湾</p>
      <p m:role="x-roman" xml:lang="ja-Latn">Shizuka na wan</p></div></body></tt>`),
  });
  await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
  await importer.getByRole("button", { name: "Back to sources" }).click();
  await expect(sources.getByRole("radio", { name: "Imported lyrics", exact: true })).toHaveAccessibleDescription(/Mixed timing/);
  await sources.getByRole("button", { name: "Back to lyrics" }).click();
  const seek = (seconds: number) => page.locator("audio").evaluate((audio, time) => {
    if (!(audio instanceof HTMLAudioElement)) throw new Error("The audio player is missing");
    audio.currentTime = time;
  }, seconds);
  const word = page.locator('.lyric-active [data-active="true"]');
  await seek(4.2);
  await expect(word).toHaveText("bay!”");
  await expect(page.locator(".lyric-active [data-sung]")).toHaveText("“Quiet,");
  await expect(word).toHaveAttribute("style", /--word-progress:/);
  await expect(word).toHaveCSS("text-decoration-line", "none");
  await expect(word).toHaveCSS("background-image", /linear-gradient/);
  await expect(word).toHaveCSS("filter", /drop-shadow/);
  await expect(page.locator(".lyric-parallel")).toHaveCount(0);
  await seek(3.2);
  await expect(word).toHaveText("“Quiet,");
  await expect(page.locator(".lyric-active [data-sung]")).toHaveCount(0);
  await expect(page.locator(".lyric-parallel")).toHaveText("Soft echo");
  await seek(5.2);
  await expect(page.locator(".lyric-active")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Porch Light", exact: true })).toBeVisible();
  await seek(6.4);
  await expect(page.locator(".lyric-active")).toHaveText("Across the water");
  await expect(word).toHaveCount(0);
  await seek(7.2);
  await expect(page.locator(".lyric-active")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Porch Light", exact: true })).toBeVisible();
  await expect(page.locator(".lyric-stage")).not.toHaveAttribute("data-lyric-font", "reading");
  await page.getByText("Read lyrics", { exact: true }).click();
  const arabic = page.locator('.demo-transcript p[lang="ar"]');
  const japanese = page.locator('.demo-transcript p[lang="ja"]');
  await expect(arabic).toContainText("خليج هادئ");
  await expect(arabic).toHaveCSS("direction", "rtl");
  await expect(arabic.locator("small")).toHaveCSS("text-align", "right");
  await expect(japanese).toHaveText("Translation静かな湾");
  await expect(page.locator('.demo-transcript p[lang="ja-Latn"]')).toHaveText("RomanizationShizuka na wan");
  await expect.poll(() => page.evaluate(() => [...new Set([...document.fonts]
    .filter((font) => font.status === "loaded" && /Noto Sans (Arabic|JP)/.test(font.family))
    .map((font) => font.family.replaceAll('"', "")))].sort())).toEqual(["Noto Sans Arabic", "Noto Sans JP"]);
});

test("active words stay distinct with reduced motion and high contrast", async ({ page }) => {
  const seekToActiveWord = async () => {
    await expect(page.getByRole("slider", { name: "Playback position" })).toBeEnabled();
    await page.locator("audio").evaluate((audio: HTMLAudioElement) => { audio.currentTime = 4.2; });
  };
  await page.goto("/settings");
  const reduceMotion = page.getByRole("checkbox", { name: /Reduce motion/ });
  await reduceMotion.check();
  const save = page.getByRole("button", { name: "Save settings" });
  await save.click();
  await expect(save).toBeDisabled();

  await page.goto("/");
  await page.getByRole("link", { name: "Try demo" }).click();
  await seekToActiveWord();
  const activeWord = page.locator('.lyric-active [data-active="true"]');
  await expect(activeWord).toHaveText("on");
  await expect(page.locator(".lyric-stage")).toHaveAttribute("data-reduce-motion", "true");
  await expect(activeWord).toHaveCSS("text-decoration-line", "none");
  await expect(activeWord).not.toHaveCSS("text-shadow", "none");
  await expect(activeWord).not.toHaveCSS("color", await page.locator(".lyric-active").evaluate((line) => getComputedStyle(line).color));

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("link", { name: "Settings" }).click();
  await reduceMotion.uncheck();
  await page.getByRole("checkbox", { name: /High contrast/ }).check();
  await save.click();
  await expect(save).toBeDisabled();

  await page.goto("/");
  await page.getByRole("link", { name: "Try demo" }).click();
  await seekToActiveWord();
  await expect(activeWord).toHaveText("on");
  await expect(page.locator(".demo-player")).toHaveAttribute("data-high-contrast", "true");
  await expect(activeWord).toHaveCSS("text-decoration-line", "underline");
});

test("the final enhanced LRC word fills to its paragraph end", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/player");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  const sources = page.getByRole("dialog", { name: "Lyrics source" });
  await sources.getByRole("button", { name: "Import lyrics", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  await importer.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "final-word.ttml", mimeType: "application/ttml+xml",
    buffer: Buffer.from(`<tt xmlns="http://www.w3.org/ns/ttml"><body>
      <p begin="1s" end="5s">“<span begin="0s">Quiet</span>, <span begin="1s">bay</span>!”</p>
      </body></tt>`),
  });
  await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
  await importer.getByRole("button", { name: "Back to lyrics" }).click();
  await page.locator("audio").evaluate((media) => { if (media instanceof HTMLAudioElement) media.currentTime = 3; });
  const activeWord = page.locator('.lyric-active [data-active="true"]');
  await expect(activeWord).toHaveText("bay!”");
  await expect(activeWord).toHaveAttribute("style", /--word-progress:/);
  await expect(activeWord).toHaveCSS("background-image", /linear-gradient/);
});

test("timed lyrics glide upward across a late frame and settle immediately on seek", { tag: "@ci-smoke" }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/player?track=porch-light");
  const audio = page.locator("audio[src]");
  await audio.evaluate((element: HTMLAudioElement) => {
    // Metadata preload can leave WebKit without a seekable range until playback starts.
    element.preload = "auto";
    element.load();
  });
  const seek = (time: number) => audio.evaluate((element: HTMLAudioElement, seconds) => { element.currentTime = seconds; }, time);
  await expect.poll(() => audio.evaluate((element: HTMLAudioElement) =>
    element.seekable.length > 0 && element.seekable.end(0) > 4.1)).toBe(true);
  await seek(4.1);
  const strip = page.locator(".lyric-flow-strip");
  await expect(strip.locator(".lyric-active")).toHaveText("Leave the porch light on");
  await expect(strip.locator("p").filter({ hasText: "Blue drifts across the lawn" })).toHaveCount(1);
  const measureGlide = strip.evaluate((element) => new Promise<number[]>((resolve) => {
    const media = document.querySelector("audio");
    let delayed = false;
    let deadline = 0;
    const observer = new MutationObserver(() => {
      if (!delayed || element.querySelector(".lyric-active")?.textContent !== "Blue drifts across the lawn") return;
      observer.disconnect();
      clearTimeout(deadline);
      const animation = element.getAnimations()[0];
      const duration = animation?.effect?.getComputedTiming().activeDuration;
      if (!animation || typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
        resolve([]);
        return;
      }
      // Inspect rendered positions on the real animation timeline, independent of runner frame rate.
      animation.pause();
      const positions = [0, 0.25, 0.5, 0.75, 1].map((phase) => {
        animation.currentTime = duration * phase;
        return element.getBoundingClientRect().top;
      });
      animation.currentTime = duration * 0.5;
      resolve(positions);
    });
    observer.observe(element, { attributes: true, childList: true, subtree: true });
    media?.addEventListener("playing", () => {
      const frameMayResume = performance.now() + 1_000;
      while (performance.now() < frameMayResume) { /* Keep the media clock running between renders. */ }
      delayed = true;
      deadline = window.setTimeout(() => {
        observer.disconnect();
        resolve([]);
      }, 6_000);
    }, { once: true });
    element.setAttribute("data-glide-test-ready", "true");
  }));
  await expect(strip).toHaveAttribute("data-glide-test-ready", "true");
  await page.getByRole("button", { name: "Play", exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  const samples = await measureGlide;
  expect(samples).toHaveLength(5);
  expect((samples[0] ?? 0) - (samples.at(-1) ?? 0)).toBeGreaterThan(12);
  let furthestUp = samples[0] ?? 0;
  const visibleReversal = samples.some((sample) => {
    const reversed = sample > furthestUp + 2;
    furthestUp = Math.min(furthestUp, sample);
    return reversed;
  });
  expect(visibleReversal).toBe(false);

  await page.getByRole("button", { name: "Pause", exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await seek(1.3);
  await expect(strip.locator(".lyric-active")).toHaveText("Leave the porch light on");
  expect(await strip.evaluate((element) => element.getAnimations().length)).toBe(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seek(5.3);
  await expect(strip.locator(".lyric-active")).toHaveText("Blue drifts across the lawn");
  expect(await strip.evaluate((element) => element.getAnimations().length)).toBe(0);
});

test("fullscreen listening keeps the cover, lyric and transport together", async ({ page }) => {
  await page.goto("/player?track=porch-light");
  const timeline = page.getByRole("slider", { name: "Playback position" });
  await expect(timeline).toBeEnabled();
  await page.locator("audio").evaluate((audio: HTMLAudioElement) => { audio.currentTime = 2.2; });
  const enter = page.getByRole("button", { name: "Enter fullscreen", exact: true });
  if ((page.viewportSize()?.width ?? 0) >= 1280) await expect(enter).toBeInViewport({ ratio: .99 });
  await enter.click();
  const stage = page.locator(".studio-playback");
  await expect(stage).toHaveAttribute("data-stage-fullscreen", /native|viewport/);
  await expect(page.locator(".demo-now-playing .demo-cover")).toBeVisible();
  await expect(page.locator(".album-backdrop")).toBeVisible();
  await expect(page.locator(".lyric-flow .lyric-active")).toHaveText("Leave the porch light on");
  await expect(timeline).toBeEnabled();
  await expect(timeline).toBeInViewport({ ratio: .99 });
  const options = page.getByRole("button", { name: "Options", exact: true });
  const exit = page.getByRole("button", { name: "Exit fullscreen", exact: true });
  for (const target of [options, exit, page.getByRole("button", { name: "Play", exact: true }),
    page.getByRole("button", { name: "Next demo track", exact: true })]) {
    await expect(target).toBeInViewport({ ratio: .99 });
    const bounds = await target.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
  }
  await expect(options).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "Lyrics source", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Next demo track", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Window Open", exact: true })).toBeVisible();
  await expect(stage).toHaveAttribute("data-stage-fullscreen", /native|viewport/);
  await exit.click();
  await expect(enter).toBeFocused();
  await enter.click();
  await expect(stage).toHaveAttribute("data-stage-fullscreen", /native|viewport/);
  await options.press("Enter");
  await expect(options).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Lyrics source", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  await expect(stage).not.toHaveAttribute("data-stage-fullscreen");
  await expect(page.getByRole("button", { name: "Back to lyrics" }).filter({ visible: true })).toBeVisible();
});

test("fullscreen lyrics enlarges the active timed lyric", async ({ page }) => {
  await page.goto("/player?track=porch-light");
  const audio = page.locator("audio");
  await expect(page.getByRole("slider", { name: "Playback position" })).toBeEnabled();
  await audio.evaluate((node: HTMLAudioElement) => { node.currentTime = 2.2; });
  const line = page.locator(".lyric-flow .lyric-active");
  await expect(line).toHaveText("Leave the porch light on");
  const size = () => line.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
  const inlineSize = await size();
  await page.getByRole("button", { name: "Fullscreen lyrics", exact: true }).click();
  await expect(page.locator(".demo-player")).toHaveAttribute("data-fullscreen", /native|viewport/);
  await expect.poll(size).toBeGreaterThan(inlineSize);
});

test("opening settings from fullscreen lyrics releases the old stage", async ({ page }) => {
  await page.goto("/player?track=horizon");
  await page.getByRole("button", { name: "Fullscreen lyrics", exact: true }).click();
  await expect(page.locator(".chromo-stage")).toHaveAttribute("data-fullscreen", /native|viewport/);
  await page.getByRole("button", { name: "Import lyrics", exact: true }).click();
  await page.getByRole("button", { name: "Back to sources", exact: true }).click();
  await page.getByRole("dialog", { name: "Lyrics source" }).getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator(".chromo-stage")).not.toHaveAttribute("data-fullscreen");
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(page.getByRole("link", { name: "Open now playing", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
});

test("a cue that outgrows the glide becomes keyboard-scrollable after text resize", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto("/player");
  const cue = "風の音を聞きながら遠くまで歩いて行く夜の街に小さな灯りがともる".repeat(3);
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("dialog", { name: "Lyrics source" }).getByRole("button", { name: "Import lyrics", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  await importer.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "wrapped.lrc", mimeType: "text/plain", buffer: Buffer.from(`[00:01.00] ${cue}\n[00:09.00] 終わり`),
  });
  await importer.getByRole("button", { name: "Back to lyrics" }).click();
  const audio = page.locator("audio");
  await audio.evaluate((node: HTMLAudioElement) => { node.currentTime = 2.1; });
  await expect(page.locator(".lyric-flow .lyric-active")).toHaveText(cue);

  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const reader = page.getByRole("region", { name: "Current lyric" });
  await expect(reader).toHaveText(cue);
  await expect(reader).toHaveAttribute("tabindex", "0");
  await reader.focus();
  await reader.press("End");
  await expect.poll(() => reader.evaluate((element) =>
    element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);

  await reader.press("Tab");
  await audio.evaluate((node: HTMLAudioElement) => { node.currentTime = 9.5; });
  await expect(page.locator(".lyric-flow .lyric-active")).toHaveText("終わり");
});

test("local lyrics without language tags load the Japanese font when they contain kana", async ({ page }) => {
  await page.goto("/player");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("button", { name: "Import lyrics", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  await importer.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "local.lrc", mimeType: "text/plain", buffer: Buffer.from("[00:01.00]月光\n[00:03.00]静かな夜"),
  });
  await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
  await importer.getByRole("button", { name: "Back to lyrics" }).click();
  const phrase = page.locator(".lyric-active");
  const timeline = page.getByRole("slider", { name: "Playback position" });
  const seek = (seconds: number) => page.locator("audio").evaluate((audio, time) => {
    if (audio instanceof HTMLAudioElement) audio.currentTime = time;
  }, seconds);
  await expect(timeline).toBeEnabled();
  await seek(1.5);
  await expect(phrase).toHaveText("月光");
  await expect(phrase).not.toHaveAttribute("lang", "ja");
  await seek(3.5);
  await expect(phrase).toHaveText("静かな夜");
  await expect(phrase).toHaveAttribute("lang", "ja");
  await expect(phrase).toHaveCSS("font-family", /Noto Sans JP/);
  await expect.poll(() => page.evaluate(() => [...document.fonts].some((font) =>
    font.family.includes("Noto Sans JP") && font.status === "loaded"))).toBe(true);
  await page.getByText("Read lyrics", { exact: true }).click();
  await expect(page.locator(".demo-transcript p").getByText("静かな夜", { exact: true })).toBeVisible();
});

test("demo playback follows the media clock and preserves per-track choices", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Afterimage Signal" })).toBeInViewport({ ratio: 1 });
  await page.getByRole("link", { name: "Try demo" }).click();
  await expect(page.getByRole("heading", { name: "Porch Light" })).toBeVisible();
  const playMode = page.locator(".demo-stage-heading .demo-badge");
  await expect(playMode).toHaveText("Word by word");
  const audio = page.locator("audio");
  const currentTime = () => audio.evaluate((media) => media instanceof HTMLAudioElement ? media.currentTime : NaN);
  const timeline = page.getByRole("slider", { name: "Playback position" });
  const play = page.getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeInViewport({ ratio: 1 });
  await play.click();
  await expect(page.locator('.lyric-active [data-active="true"]')).toBeVisible();
  await expect.poll(currentTime).toBeGreaterThan(1);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(audio).toHaveJSProperty("paused", true);
  await page.getByRole("combobox").selectOption("1.5");
  await expect(audio).toHaveJSProperty("playbackRate", 1.5);
  await timeline.press("End");
  await expect.poll(async () => Math.abs(await currentTime() - 16)).toBeLessThan(0.1);
  await expect(timeline).toHaveAttribute("aria-valuetext", "0:16 of 0:16");
  await expect(timeline).toBeEnabled();
  await timeline.press("Home");
  await expect.poll(currentTime).toBeCloseTo(0, 1);
  await timeline.press("End");
  await expect.poll(async () => Math.abs(await currentTime() - 16)).toBeLessThan(0.1);
  await play.click();
  await expect.poll(currentTime).toBeLessThan(3);
  await expect.poll(currentTime).toBeGreaterThan(0.2);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await timeline.press("Home");
  await expect.poll(currentTime).toBeCloseTo(0, 1);

  const viewSources = page.getByRole("button", { name: "Lyrics source", exact: true });
  const sources = page.getByRole("dialog", { name: "Lyrics source" });
  const timing = page.getByRole("dialog", { name: "Timing offset" });
  const timingTrigger = sources.getByRole("button", { name: "Timing offset", exact: true });
  const lineEdition = sources.getByRole("radio", { name: "Chromo demo line edition" });
  await viewSources.click();
  await lineEdition.check();
  await timingTrigger.click();
  await expect(timing.getByRole("slider", { name: "Timing offset" })).toBeFocused();
  await timing.getByRole("button", { name: "+100 ms", exact: true }).click();
  await expect(timing.getByRole("slider", { name: "Timing offset" })).toHaveValue("100");
  await timing.getByRole("button", { name: "Back to sources" }).click();
  await expect(timingTrigger).toBeFocused();
  await sources.getByRole("button", { name: "Back to lyrics" }).click();
  await expect(playMode).toHaveText("Line synced");
  await expect(viewSources).toBeFocused();

  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  await expect(page.getByRole("heading", { name: /theme inspector/i })).toBeVisible();
  await page.getByRole("button", { name: "Afterimage", exact: true }).click();
  await expect(page.getByText("Archivo Black", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to lyrics" }).click();
  await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-theme", "blue-hour");

  await page.getByRole("button", { name: "Next demo track" }).click();
  await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-theme", "paper-sun");
  await expect(playMode).toHaveText("Mixed timing");
  await page.getByRole("button", { name: "Next demo track" }).click();
  await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-theme", "afterimage");
  await page.getByRole("button", { name: "Next demo track" }).click();
  await expect(page.getByRole("region", { name: "Untimed lyrics" })).toBeVisible();
  await page.getByRole("button", { name: "Next demo track" }).click();
  await expect(playMode).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Horizon", exact: true })).toBeVisible();
  await expect(page.locator(".lyric-stage").getByRole("heading", { name: "Instrumental", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next demo track" }).click();
  await viewSources.click();
  await expect(lineEdition).toBeChecked();
  await expect(sources.getByRole("button", { name: "Back to lyrics" })).toBeInViewport();
  await timingTrigger.click();
  await expect(timing.getByRole("slider", { name: "Timing offset" })).toHaveValue("100");
  await page.keyboard.press("Escape");
  await expect(viewSources).toBeFocused();
  const library = page.getByRole("link", { name: "Library", exact: true });
  await library.click();
  const porchRows = page.locator(".studio-playlist-row").filter({ has: page.getByRole("link", { name: /Porch Light/ }) });
  await expect(porchRows.getByText(/^Line synced/)).toHaveCount(2);
  await expect(porchRows.getByText("Pinned", { exact: true })).toHaveCount(2);

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("checkbox", { name: "Chromo demo line edition" }).uncheck();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("button", { name: "Save settings" })).toBeDisabled();
  await library.click();
  await expect(porchRows.getByText(/^Word by word/)).toHaveCount(2);
  await expect(porchRows.getByText("Pinned source disabled", { exact: true })).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await porchRows.first().getByRole("link").click();
  await expect(playMode).toHaveText("Word by word");
});

test("a native clock reset cannot discard the local pause position", async ({ page }) => {
  await page.goto("/player");
  const audio = page.locator("audio");
  const timeline = page.getByRole("slider", { name: "Playback position" });
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => audio.evaluate((media: HTMLAudioElement) => media.currentTime)).toBeGreaterThan(0.25);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(audio).toHaveJSProperty("paused", true);
  const held = await audio.evaluate((media: HTMLAudioElement) => media.currentTime);

  const recovered = await audio.evaluate((media: HTMLAudioElement) => {
    const native = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime");
    let restored = 0;
    Object.defineProperty(media, "currentTime", {
      configurable: true,
      get: () => 0,
      set: (seconds: number) => {
        restored = seconds;
        native?.set?.call(media, seconds);
      },
    });
    try {
      media.dispatchEvent(new Event("timeupdate"));
    } finally {
      Reflect.deleteProperty(media, "currentTime");
    }
    return restored;
  });
  expect(recovered).toBeGreaterThan(0.25);
  expect(Math.abs(held - recovered)).toBeLessThan(0.15);
  await timeline.press("Home");
  await expect.poll(() => audio.evaluate((media: HTMLAudioElement) => media.currentTime)).toBeCloseTo(0, 1);
});

test("Horizon shows the instrumental state with the chosen reading font", async ({ page }) => {
  await page.goto("/player?track=horizon");
  const state = page.locator(".lyric-stage").getByRole("heading", { name: "Instrumental", exact: true });
  await expect(state).toBeVisible();
  await expect(page.getByRole("heading", { name: "Horizon", exact: true })).toHaveCount(1);
  await expect(state).toHaveCSS("font-family", /DM Sans/);

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByText("Font fallback", { exact: true }).click();
  await page.getByRole("checkbox", { name: /Use a reading font for all lyrics/ }).check();
  const save = page.getByRole("button", { name: "Save settings" });
  await save.click();
  await expect(save).toBeDisabled();

  await page.goto("/player?track=horizon");
  await expect(state).toBeVisible();
  await expect(state).toHaveCSS("font-family", /^"?Noto Sans"?,/);
  await expect(state).toHaveCSS("font-style", "normal");
});

test("the recording picker keeps the current recording or switches to an explicitly chosen demo", async ({ page }) => {
  await page.goto("/player");
  const audio = page.locator("audio");
  const position = () => audio.evaluate((node) => node instanceof HTMLAudioElement ? node.currentTime : NaN);
  await expect.poll(() => audio.evaluate((node) => node instanceof HTMLAudioElement ? node.readyState : 0)).toBeGreaterThan(0);
  await audio.evaluate((node) => {
    if (node instanceof HTMLAudioElement) node.currentTime = 6;
  });
  const opener = page.getByRole("button", { name: "Lyrics source", exact: true });
  const sources = page.getByRole("dialog", { name: "Lyrics source", exact: true });
  const openPicker = sources.getByRole("button", { name: "Choose another recording", exact: true });
  const picker = page.getByRole("dialog", { name: "Choose recording", exact: true });
  const keep = picker.getByRole("button", { name: "Keep this recording", exact: true });
  await opener.click();
  await openPicker.click();
  await expect(keep).toBeFocused();
  await expect(picker.getByText("Current recording · Porch Light · 0:16", { exact: true })).toBeVisible();
  await picker.getByRole("button", { name: "Back to sources", exact: true }).click();
  await expect(openPicker).toBeFocused();
  await openPicker.click();
  await keep.click();
  await expect(opener).toBeFocused();
  await expect.poll(position).toBeCloseTo(6, 1);

  await opener.click();
  await openPicker.click();
  await picker.getByRole("button", { name: /Window Open/ }).click();
  await expect(page.getByRole("heading", { name: "Window Open", exact: true })).toBeFocused();
  await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-theme", "paper-sun");
  await expect.poll(position).toBe(0);
  await expect(audio).toHaveJSProperty("paused", true);
});

test("theme preview, override and reset preserve the current recording and playback position", async ({ page }) => {
  await page.goto("/player");
  const audio = page.locator("audio");
  const shell = page.locator(".chromo-demo[data-listening]");
  const automaticColor = await shell.evaluate((element) => getComputedStyle(element).backgroundColor);
  const position = () => audio.evaluate((node) => node instanceof HTMLAudioElement ? node.currentTime : NaN);
  await expect.poll(() => audio.evaluate((node) => node instanceof HTMLAudioElement ? node.readyState : 0)).toBeGreaterThan(0);
  await audio.evaluate((node) => {
    if (node instanceof HTMLAudioElement) node.currentTime = 6;
  });
  const albumTheme = page.getByRole("button", { name: "Album theme", exact: true });
  await albumTheme.click();
  await expect(page.getByText(/Timed lines glide upward/)).toBeVisible();
  await expect(page.getByText(/active word sits in a pink block/)).toHaveCount(0);
  const samples = page.getByRole("group", { name: "Preview an album theme" });
  const preview = samples.getByRole("button", { name: "Paper Sun", exact: true });
  await preview.click();
  await expect(preview).toHaveAttribute("aria-pressed", "true");
  const override = page.getByRole("button", { name: "Override theme", exact: true });
  const dialog = page.getByRole("dialog", { name: "Override album theme", exact: true });
  await override.click();
  await expect(dialog.getByText("Blue Hour is the current theme (automatic).")).toBeVisible();
  const title = await dialog.getByRole("heading").boundingBox();
  const help = await dialog.getByText("Choose a theme for this recording.", { exact: false }).boundingBox();
  expect(title && help && title.y + title.height <= help.y).toBe(true);
  await page.keyboard.press("Escape");
  await expect(override).toBeFocused();
  await override.click();
  await dialog.getByRole("button", { name: "Use Afterimage", exact: true }).click();
  await expect(override).toBeFocused();
  await expect(samples.getByRole("button", { name: "Afterimage", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Back to lyrics", exact: true }).click();
  const stage = page.locator(".demo-sleeve");
  await expect(stage).toHaveAttribute("data-theme", "afterimage");
  await expect(shell).not.toHaveCSS("background-color", automaticColor);
  await expect(stage.locator('.demo-cover[data-cover="blue-hour"]')).toBeVisible();
  const trackTitle = page.getByRole("heading", { name: "Porch Light", exact: true });
  await expect(trackTitle).toHaveCSS("font-family", /Archivo Black/);
  await expect.poll(position).toBeCloseTo(6, 1);
  await expect(audio).toHaveJSProperty("paused", true);
  await page.reload();
  await expect(stage).toHaveAttribute("data-theme", "afterimage");
  await albumTheme.click();
  await override.click();
  await dialog.getByRole("button", { name: "Use automatic theme", exact: true }).click();
  await page.getByRole("button", { name: "Back to lyrics", exact: true }).click();
  await expect(stage).toHaveAttribute("data-theme", "blue-hour");
  await expect(shell).toHaveCSS("background-color", automaticColor);
  await expect(trackTitle).toHaveCSS("font-style", "italic");
});

test("keyboard source reordering keeps focus and persists the enabled order", async ({ page }) => {
  await page.goto("/settings");
  const sources = page.getByRole("list", { name: "Lyric sources in order" });
  const names = sources.getByRole("checkbox");
  const up = sources.getByRole("button", { name: "Move LRCLIB up" });
  const down = sources.getByRole("button", { name: "Move LRCLIB down" });
  await expect(names.nth(2)).toHaveAccessibleName("LRCLIB");
  await down.focus();
  await down.press("Space");
  await expect(names.last()).toHaveAccessibleName("LRCLIB");
  await expect(down).toBeFocused();
  await expect(down).toBeDisabled();
  await expect(page.getByText("LRCLIB moved to position 4 among enabled sources.")).toBeVisible();

  await names.nth(2).uncheck();
  await up.focus();
  await up.press("Space");
  await expect(names.nth(1)).toHaveAccessibleName("LRCLIB");
  await expect(names.nth(2)).toHaveAccessibleName("Unison");
  await expect(names.nth(2)).not.toBeChecked();
  await expect(up).toBeFocused();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("button", { name: "Save settings" })).toBeDisabled();
  await page.reload();
  await expect(names.nth(1)).toHaveAccessibleName("LRCLIB");
  await expect(names.nth(2)).toHaveAccessibleName("Unison");
  await expect(names.nth(2)).not.toBeChecked();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true);
});

test("a media stall keeps pause available and clears on resume or track change", async ({ page }) => {
  await page.goto("/player");
  const play = page.getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeEnabled();
  const audio = page.locator("audio");
  // The demo's local blob cannot reliably starve. Control its media events and clock at the browser boundary.
  await audio.evaluate((element) => {
    if (!(element instanceof HTMLAudioElement)) throw new Error("Expected an audio element");
    let paused = true;
    let time = 1.2;
    Object.defineProperties(element, {
      paused: { get: () => paused },
      currentTime: { get: () => time, set: (seconds: number) => { time = seconds; } },
    });
    element.play = async () => {
      paused = false;
      element.dispatchEvent(new Event("play"));
      element.dispatchEvent(new Event("waiting"));
    };
    element.pause = () => {
      paused = true;
      element.dispatchEvent(new Event("pause"));
    };
  });
  const waiting = page.getByRole("status").filter({ hasText: "Buffering audio…" });
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  const timeline = page.getByRole("slider", { name: "Playback position" });
  const activeWord = page.locator('.lyric-active [data-active="true"]');

  await play.click();
  await expect(waiting).toBeInViewport();
  await expect(pause).toBeEnabled();
  await expect(timeline).toHaveValue("1.2");
  await expect(activeWord).toHaveText("Leave");
  await page.getByRole("button", { name: "Fullscreen lyrics", exact: true }).click();
  const exit = page.getByRole("button", { name: "Exit fullscreen" });
  await expect(exit).toBeVisible();
  await expect(page.getByRole("link", { name: "Skip to main content" })).toHaveCount(0);
  await expect(waiting).toBeVisible();
  await expect(activeWord).toHaveText("Leave");
  await exit.click();
  await expect(timeline).toBeVisible();
  await pause.click();
  await expect(waiting).toHaveCount(0);
  await expect(play).toBeEnabled();
  await expect(timeline).toHaveValue("1.2");

  await play.click();
  await expect(waiting).toBeVisible();
  await timeline.press("Home");
  await expect(timeline).toHaveValue("0");
  await expect(timeline).toHaveAttribute("aria-valuetext", "0:00 of 0:16");
  await audio.dispatchEvent("playing");
  await expect(waiting).toHaveCount(0);
  await audio.evaluate((element) => { if (element instanceof HTMLAudioElement) element.currentTime = 4; });
  await expect(timeline).toHaveValue("4");
  await expect(activeWord).toHaveText("on");

  await audio.dispatchEvent("waiting");
  await expect(waiting).toBeVisible();
  await page.getByRole("button", { name: "Next demo track" }).click();
  await expect(page.getByRole("heading", { name: "Window Open" })).toBeVisible();
  await expect(waiting).toHaveCount(0);
  await expect(play).toBeEnabled();
  await expect(timeline).toHaveValue("0");
});

test("returning to the tab restores lyric timing and media controls from the audio state", async ({ page }) => {
  await page.goto("/player");
  const play = page.getByRole("button", { name: "Play", exact: true });
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  await expect(play).toBeEnabled();
  const audio = page.locator("audio");
  const timeline = page.getByRole("slider", { name: "Playback position" });
  const activeWord = page.locator('.lyric-active [data-active="true"]');
  const buffering = page.getByRole("status").filter({ hasText: "Buffering audio…" });
  await audio.evaluate((element) => {
    if (!(element instanceof HTMLAudioElement)) throw new Error("Expected an audio element");
    Object.defineProperties(element, {
      paused: { configurable: true, value: false },
      currentTime: { configurable: true, value: 1.2 },
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA },
    });
    element.dispatchEvent(new Event("waiting"));
  });
  await expect(buffering).toBeVisible();
  await expect(activeWord).toHaveText("Leave");

  const visible = (hidden: boolean) => page.evaluate((value) => {
    Object.defineProperty(document, "hidden", { configurable: true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await visible(true);
  await audio.evaluate((element) => {
    Object.defineProperties(element, {
      currentTime: { configurable: true, value: 4 },
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_FUTURE_DATA },
    });
  });
  await visible(false);
  await expect(buffering).toHaveCount(0);
  await expect(pause).toBeEnabled();
  await expect(timeline).toHaveValue("4");
  await expect(activeWord).toHaveText("on");

  await visible(true);
  await audio.evaluate((element) => { Object.defineProperty(element, "paused", { configurable: true, value: true }); });
  await visible(false);
  await expect(play).toBeEnabled();
  await expect(timeline).toHaveValue("4");
});

test("authored phrase ends leave lyric gaps unhighlighted after seeks", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await page.goto("/player");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  const sources = page.getByRole("dialog", { name: "Lyrics source" });
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  const importTrigger = sources.getByRole("button", { name: "Import lyrics", exact: true });
  await importTrigger.click();
  const file = importer.getByLabel("Import lyrics for this recording");
  await expect(file).toBeFocused();
  await expect(importer.getByText("For Porch Light", { exact: true })).toBeVisible();
  await expect(file).toBeEnabled();
  const lyrics = { kind: "timed", lines: [
    { kind: "line", id: "first", text: "Rain taps on the steps", startMs: 1_000, endMs: 3_000 },
    { kind: "line", id: "second", text: "The street goes quiet", startMs: 5_000, endMs: 6_000 },
  ] };
  await file.setInputFiles({ name: "timed.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(lyrics)) });
  await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
  await file.setInputFiles({ name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("{") });
  await expect(importer.getByRole("status").filter({ hasText: /JSON/i })).toBeVisible();
  await importer.getByRole("button", { name: "Back to sources" }).click();
  await expect(importTrigger).toBeFocused();
  await expect(sources.getByRole("radio", { name: "Imported lyrics", exact: true })).toBeChecked();
  await sources.getByRole("button", { name: "Back to lyrics" }).click();

  const seek = (seconds: number) => page.locator("audio").evaluate((audio, time) => {
    if (!(audio instanceof HTMLAudioElement)) throw new Error("The audio player is missing");
    audio.currentTime = time;
  }, seconds);
  const current = page.locator(".lyric-active");
  const nearby = page.locator(".lyric-nearby");
  await seek(2);
  await expect(current).toHaveText("Rain taps on the steps");
  await seek(3);
  await expect(current).toHaveCount(0);
  await expect(nearby).toHaveText(["Rain taps on the steps", "The street goes quiet"]);
  await seek(5);
  await expect(current).toHaveText("The street goes quiet");
  await seek(3.5);
  await expect(current).toHaveCount(0);
  await expect(nearby).toHaveText(["Rain taps on the steps", "The street goes quiet"]);
});

test("a playlist export preserves duplicate positions and matches lyrics to the paired file", async ({ page }) => {
  test.setTimeout(45_000);
  await page.goto("/import");
  const link = page.getByRole("textbox", { name: "Playlist URL" });
  await link.fill("missing-scheme");
  await link.press("Enter");
  await expect(link).toHaveAccessibleDescription("Enter a valid HTTPS playlist URL.");
  await link.fill("https://open.spotify.com/track/fixture");
  await link.press("Enter");
  await expect(page.getByRole("heading", { name: "Check the playlist link" })).toBeVisible();
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute("aria-invalid", "true");
  await expect(link).toHaveAccessibleDescription("Use a Spotify playlist or album link.");

  await link.fill("https://open.spotify.com/playlist/1234567890123456789012");
  await expect(link).toHaveAttribute("aria-invalid", "false");
  await expect(link).toHaveAccessibleDescription("");
  await link.press("Enter");
  await expect(page.getByRole("heading", { name: "Playlist access required" })).toBeVisible();
  await expect(link).toHaveAttribute("aria-invalid", "false");
  await page.getByRole("button", { name: "Use export file" }).click();
  const listed = { source: "spotify", id: "fixture-recording", title: "Morning fixture", durationMs: 16_000, availability: "listed",
    isrc: "USAAA2400001" };
  const playlist = { title: "Original browser fixture", entries: [
    listed,
    { source: "apple", id: "fixture-missing", title: "Unavailable recording", availability: "unavailable" },
    listed,
    { source: "spotify", id: "fixture-episode", title: "Podcast fixture", availability: "unsupported" },
  ] };
  await page.getByLabel("Chromo JSON playlist export").setInputFiles({
    name: "original-playlist.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(playlist)),
  });
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeFocused();
  await expect(page.getByRole("heading", { name: playlist.title, level: 2 })).toBeVisible();
  await expect(page.getByText("4 entries from an export file")).toBeVisible();
  await expect(page.getByText("2 tracks listed")).toBeVisible();
  await expect(page.getByText("1 unavailable recording")).toBeVisible();
  await expect(page.getByText("Track 2 stays in the playlist.")).toBeVisible();
  await expect(page.getByText("1 duplicate kept in the original order")).toBeVisible();
  await expect(page.getByText("1 unsupported entry kept in the playlist.")).toBeVisible();
  await expect(page.getByText("2 entries need matching local audio.")).toBeVisible();
  await page.getByRole("link", { name: "Open library" }).click();
  await expect(page.getByRole("heading", { name: playlist.title })).toBeVisible();
  await expect(page.getByText("4 entries, 1 unavailable, 1 unsupported")).toBeVisible();
  await expect(page.getByRole("link", { name: /local audio for Unavailable recording/ })).toHaveCount(0);
  const rows = page.locator(".studio-playlist-row");
  await expect(rows.nth(1).getByText("Unavailable", { exact: true })).toBeVisible();
  await expect(rows.nth(3).getByText("Unsupported media", { exact: true })).toBeVisible();
  await expect(rows.nth(3).getByRole("link")).toHaveCount(0);
  await expect(rows.nth(0).getByText("Needs matching audio")).toBeVisible();

  const file = { name: "original-demo.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()) };
  for (const position of [1, 3]) {
    await page.getByRole("link", { name: `Use local audio for Morning fixture, entry ${position}` }).click();
    await page.getByLabel("Audio file", { exact: true }).setInputFiles(file);
    await page.getByRole("checkbox", { name: /same recording/ }).check();
    await page.getByRole("button", { name: "Open player" }).click();
    await expect(page.getByRole("heading", { name: listed.title })).toBeVisible();
    if (position === 1) {
      await page.getByRole("button", { name: "Import lyrics", exact: true }).click();
      const importer = page.getByRole("dialog", { name: "Import lyrics" });
      const lyrics = importer.getByLabel("Import lyrics for this recording");
      await expect(lyrics).toBeFocused();
      await lyrics.setInputFiles({ name: "original-lyrics.lrc", mimeType: "text/plain", buffer: Buffer.from("[00:00.00]Morning finds the window open") });
      await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
      await importer.getByRole("button", { name: "Back to lyrics" }).click();
      await expect(page.locator(".lyric-active")).toHaveText("Morning finds the window open");
      await page.getByRole("link", { name: "Library", exact: true }).click();
      await expect(rows.nth(0).getByText("Line synced", { exact: true })).toBeVisible();
      await expect(rows.nth(0).getByText("Pinned", { exact: true })).toBeVisible();
      await expect(rows.nth(0).getByText("Needs matching audio")).toHaveCount(0);
      await expect(rows.nth(2).getByText("Line synced", { exact: true })).toHaveCount(0);
    }
  }
  await expect(page.getByRole("heading", { name: "Lyrics unavailable", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Previous playlist track" }).click();
  await expect(page.locator(".lyric-active")).toHaveText("Morning finds the window open");
  await page.getByRole("button", { name: "Next playlist track" }).click();
  await expect(page.getByRole("heading", { name: "Lyrics unavailable", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("button", { name: "Choose another recording", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Choose recording", exact: true });
  await expect(picker.getByText(/Playlist entry 3/)).toBeVisible();
  const playerChoices = picker.getByRole("list", { name: "Other playable recordings", exact: true });
  await expect(playerChoices.getByRole("listitem")).toHaveCount(1);
  await playerChoices.getByRole("button", { name: /Morning fixture.*Playlist entry 1/ }).click();
  await expect(page.locator(".lyric-active")).toHaveText("Morning finds the window open");
  await page.getByRole("button", { name: "Next playlist track" }).click();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(rows.nth(0).getByText("Line synced", { exact: true })).toBeVisible();
  await expect(rows.nth(2).getByText("No local lyrics", { exact: true })).toBeVisible();

  await rows.nth(2).getByRole("link", { name: /Change local audio/ }).click();
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({
    ...file, buffer: tagWave(file.buffer, ["TSRC", Buffer.from("\0USAAA2400002")]),
  });
  await page.getByRole("checkbox", { name: /same recording/ }).check();
  await page.getByRole("button", { name: "Open player" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The recording ISRC differs from the playlist entry." })).toBeVisible();
  const tagged = tagWave(file.buffer,
    ["TSRC", Buffer.from("\0us-aaa-24-00001")],
    ["USLT", Buffer.from("\0eng\0[00:00.00]<00:00.00>Early <00:04.90>light<00:07.90>")],
    ["TIT2", Buffer.from("\0Tag title must not replace the export")],
    ["TALB", Buffer.from("\0Album supplied by this file")]);
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({ ...file, buffer: tagged });
  await expect(page.getByLabel("Album", { exact: true })).toHaveValue("Album supplied by this file");
  await expect(page.getByLabel("Recording title", { exact: true })).toHaveValue(listed.title);
  await page.getByRole("checkbox", { name: /same recording/ }).check();
  const code = page.getByLabel("ISRC (optional)", { exact: true });
  await code.fill("USAAA2400002");
  await page.getByRole("button", { name: "Open player" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The recording ISRC differs from the playlist entry." })).toBeVisible();
  await code.clear();
  await page.getByRole("button", { name: "Open player" }).click();
  await expect(page.locator('.lyric-active [data-active="true"]')).toHaveText("Early");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  const sources = page.getByRole("dialog", { name: "Lyrics source" });
  const embeddedLyrics = sources.getByRole("radio", { name: "Embedded lyrics", exact: true });
  await embeddedLyrics.check();
  await expect(embeddedLyrics).toHaveAccessibleDescription(/Read from the selected audio file/);
  await sources.getByRole("button", { name: "Back to lyrics" }).click();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(rows.nth(0).getByText("Line synced", { exact: true })).toBeVisible();
  await expect(rows.nth(2).getByText("Word by word", { exact: true })).toBeVisible();
  await expect(rows.nth(2).getByText("Pinned", { exact: true })).toBeVisible();
});

async function coverPng(page: Page, color: string) {
  const data = await page.evaluate((fill) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ink = canvas.getContext("2d");
    if (!ink) throw new Error("Canvas is unavailable");
    ink.fillStyle = fill;
    ink.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL().slice("data:image/png;base64,".length);
  }, color);
  return Buffer.from(data, "base64");
}

async function openLocalAudioThenDisconnect(page: Page) {
  const [worker] = await Promise.all([
    page.waitForResponse((response) => response.ok() && /\/assets\/embedded-media\.worker-[^/]+\.js$/.test(response.url()), { timeout: 6000 }),
    page.goto("/local-audio"),
  ]);
  expect(await worker.finished()).toBeNull();
  await page.context().setOffline(true);
}

test("embedded ID3 syllables play as words after disconnecting before file selection", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const header = Buffer.from([0, 0x65, 0x6e, 0x67, 2, 1, 0]);
  const segments = [["Ear", 1000], ["ly", 1150], [" lantern\n", 1550], ["One long phrase", 5000]] as const;
  const syllables = segments.flatMap(([text, timestamp]) => {
    const time = Buffer.alloc(4);
    time.writeUInt32BE(timestamp);
    return [Buffer.from(`${text}\0`), time];
  });
  const audio = Buffer.from(await demoAudio(50).arrayBuffer());
  await openLocalAudioThenDisconnect(page);
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({
    name: "original-syllables.wav", mimeType: "audio/wav",
    buffer: tagWave(audio, ["SYLT", Buffer.concat([header, ...syllables])]),
  });
  await page.getByLabel("Recording title", { exact: true }).fill("Embedded syllables fixture");
  await page.getByRole("button", { name: "Open player" }).click();
  await expect(page.locator(".demo-stage-heading .demo-badge")).toHaveText("Mixed timing");
  const seek = (seconds: number) => page.locator("audio").evaluate((audio, time) => {
    if (!(audio instanceof HTMLAudioElement)) throw new Error("The audio player is missing");
    audio.currentTime = time;
  }, seconds);
  const activeWord = page.locator('.lyric-active [data-active="true"]');
  await seek(1.3);
  await expect(activeWord).toHaveText("Early");
  await seek(1.8);
  await expect(activeWord).toHaveText("lantern");
  await seek(5.2);
  await expect(page.locator(".lyric-active")).toHaveText("One long phrase");
  await expect(activeWord).toHaveCount(0);
  await seek(1.8);
  await expect(activeWord).toHaveText("lantern");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByText("Source details", { exact: true }).click();
  await expect(page.getByText("Each highlighted word starts at its first tagged syllable.")).toBeVisible();
});

test("local file tags fill recording fields while preserving listener edits offline", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await openLocalAudioThenDisconnect(page);
  const audio = Buffer.from(await demoAudio(50).arrayBuffer());
  const title = page.getByLabel("Recording title", { exact: true });
  const artist = page.getByLabel("Artist", { exact: true });
  const album = page.getByLabel("Album", { exact: true });
  const choose = (label: string) => page.getByLabel("Audio file", { exact: true }).setInputFiles({
    name: `${label}.wav`, mimeType: "audio/wav", buffer: tagWave(audio,
      ["TIT2", Buffer.from(`\0${label} recording`)],
      ["TPE1", Buffer.from(`\0${label} artist`)],
      ["TALB", Buffer.from(`\0${label} album`)]),
  });

  await choose("First");
  await expect(title).toHaveValue("First recording");
  await expect(artist).toHaveValue("First artist");
  await expect(album).toHaveValue("First album");
  await artist.fill("Listener artist");
  await album.clear();
  await choose("Next");
  await expect(title).toHaveValue("Next recording");
  await expect(artist).toHaveValue("Listener artist");
  await expect(album).toHaveValue("");
  await page.getByRole("button", { name: "Open player" }).click();
  await expect(page.getByRole("heading", { name: "Next recording" })).toBeVisible();
  await expect(page.locator(".demo-now-playing").getByText("Listener artist", { exact: true })).toBeVisible();
});

test("the public visualizer responds to the decoded local audio bands", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) < 961, "The audio levels are shown on desktop.");
  const wav = Buffer.from(await demoAudio(50).arrayBuffer());
  const rate = wav.readUInt32LE(24);
  const bands = [
    { frequency: 80, seconds: 2 },
    { frequency: 650, seconds: 2 },
    { frequency: 3500, seconds: 8 },
  ];
  // Keep the last tone playing through the reduced-motion and playback assertions.
  const samples = rate * bands.reduce((seconds, band) => seconds + band.seconds, 0);
  const recording = wav.subarray(0, 44 + samples * 2);
  recording.writeUInt32LE(recording.length - 8, 4);
  recording.writeUInt32LE(samples * 2, 40);
  let offset = 0;
  for (const { frequency, seconds } of bands) {
    const count = rate * seconds;
    for (let sample = 0; sample < count; sample++) {
      const value = Math.round(Math.sin(2 * Math.PI * frequency * sample / rate) * 6500);
      recording.writeInt16LE(value, 44 + (offset + sample) * 2);
    }
    offset += count;
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/local-audio");
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({
    name: "audio-band-check.wav", mimeType: "audio/wav", buffer: recording,
  });
  await page.getByLabel("Recording title", { exact: true }).fill("Audio band check");
  await page.getByRole("button", { name: "Open player" }).click();
  const visualizer = page.locator(".demo-audio-levels");
  await expect(visualizer).toBeVisible();
  const barHeights = () => visualizer.locator("[data-band]").evaluateAll((bars) =>
    bars.map((bar) => bar.getBoundingClientRect().height));
  const resting = await barHeights();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  for (const index of bands.keys()) {
    await expect.poll(async () => {
      const heights = await barHeights();
      const current = heights[index] ?? 0;
      return current > (resting[index] ?? 0) + 4 &&
        heights.every((height, other) => other === index || current > height + 3);
    }).toBe(true);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(barHeights).toEqual(resting);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("local audio advances through three album designs and timed lyrics after one Play", { tag: "@ci-single-viewport" }, async ({ page }) => {
  test.setTimeout(60_000);
  const original = Buffer.from(await demoAudio(50).arrayBuffer());
  const sampleBytes = original.readUInt32LE(28) * 6;
  const shortRecording = original.subarray(0, 44 + sampleBytes);
  shortRecording.writeUInt32LE(shortRecording.length - 8, 4);
  shortRecording.writeUInt32LE(sampleBytes, 40);
  const recordings = [
    { title: "First local track", album: "Violet", color: "#bc00f4", theme: "afterimage" },
    { title: "Second local track", album: "Copper", color: "#f5ddaf", theme: "paper-sun" },
    { title: "Third local track", album: "Indigo", color: "#1b2b50", theme: "blue-hour" },
  ];
  const library = page.getByRole("link", { name: "Library", exact: true });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/local-audio");
  for (const [index, { title, album, color }] of [...recordings].reverse().entries()) {
    const cover = await coverPng(page, color);
    await page.getByLabel("Audio file", { exact: true }).setInputFiles({
      name: `${album}.wav`, mimeType: "audio/wav",
      buffer: tagWave(shortRecording,
        ["TIT2", Buffer.from(`\0${title}`)],
        ["TALB", Buffer.from(`\0${album}`)],
        ["APIC", Buffer.concat([Buffer.from("\0image/png\0\x03\0", "latin1"), cover])],
        ["USLT", Buffer.from(`\0eng\0[00:00.00]${album} opening\n[00:01.00]${album} second line`)],
      ),
    });
    await expect(page.getByLabel("Recording title", { exact: true })).toHaveValue(title);
    await page.getByRole("button", { name: "Open player" }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    if (index < recordings.length - 1) {
      await library.click();
      await page.getByRole("link", { name: "Add local audio" }).click();
    }
  }

  const sleeve = page.locator(".demo-sleeve");
  const cover = sleeve.locator(".demo-now-playing .demo-cover img");
  const activeLyric = page.locator(".lyric-active");
  const displayedCovers = new Set<string>();
  const stageColors = new Set<string>();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  for (const { title, album, theme } of recordings) {
    await expect(page.getByRole("heading", { name: title })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await expect(sleeve).toHaveAttribute("data-theme", theme);
    await expect(sleeve).toHaveAttribute("data-artwork-palette", "true");
    await expect(cover).toBeVisible();
    await expect(activeLyric).toHaveText(`${album} second line`);
    displayedCovers.add(await cover.evaluate((image: HTMLImageElement) => image.currentSrc));
    stageColors.add(await sleeve.evaluate((stage) => getComputedStyle(stage).backgroundColor));
  }
  expect(displayedCovers.size).toBe(recordings.length);
  expect(stageColors.size).toBe(recordings.length);

  const position = () => page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime);
  expect(await position()).toBeGreaterThanOrEqual(1);
  await expect(page.locator("audio")).toHaveJSProperty("ended", true, { timeout: 10_000 });
  await library.click();
  await page.getByRole("link", { name: "Third local track", exact: true }).click();
  await expect(page.locator("audio")).toHaveJSProperty("paused", true);
  await expect.poll(position).toBeGreaterThan(0.1);
});

test("Library reopens local recordings with their own lyrics and timing offset", async ({ page }) => {
  const first = "First local recording";
  const second = "Second local recording";
  const audio = { name: "original-demo.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()) };
  const openRecording = async (title: string) => {
    await page.getByLabel("Audio file", { exact: true }).setInputFiles(audio);
    await page.getByLabel("Recording title", { exact: true }).fill(title);
    await page.getByRole("button", { name: "Open player" }).click();
    await expect(page.getByRole("heading", { name: title })).toBeFocused();
  };
  await page.goto("/local-audio");
  await openRecording(first);
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  const sources = page.getByRole("dialog", { name: "Lyrics source" });
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  const timing = page.getByRole("dialog", { name: "Timing offset" });
  await sources.getByRole("button", { name: "Import lyrics", exact: true }).click();
  const lyricFile = importer.getByLabel("Import lyrics for this recording");
  await expect(lyricFile).toBeEnabled();
  await lyricFile.setInputFiles({ name: "first-local.lrc", mimeType: "text/plain", buffer: Buffer.from("[00:00.00]A verse for the first recording") });
  await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
  await importer.getByRole("button", { name: "Back to sources" }).click();
  const imported = sources.getByRole("radio", { name: "Imported lyrics", exact: true });
  await expect(imported).toBeChecked();
  await sources.getByRole("button", { name: "Timing offset", exact: true }).click();
  await timing.getByRole("button", { name: "+100 ms", exact: true }).click();
  await timing.getByRole("button", { name: "Back to lyrics" }).click();

  const library = page.getByRole("link", { name: "Library", exact: true });
  await library.click();
  const recordings = page.getByRole("region", { name: "Local recordings", exact: true });
  const firstRow = recordings.getByRole("listitem").filter({ hasText: first });
  await expect(firstRow.getByText("Pinned", { exact: true })).toBeVisible();
  await recordings.getByRole("link", { name: "Add local audio" }).click();
  await openRecording(second);
  await expect(page.getByRole("heading", { name: "Lyrics unavailable", exact: true })).toBeVisible();
  await expect(page.locator(".demo-stage-heading .demo-badge")).toHaveCount(0);

  const picker = page.getByRole("dialog", { name: "Choose recording" });
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await sources.getByRole("button", { name: "Choose another recording" }).click();
  await expect(picker.getByRole("button", { name: /First local recording.*original-demo\.wav/ })).toBeVisible();
  await picker.getByRole("button", { name: /First local recording/ }).click();
  await expect(page.locator(".lyric-active")).toHaveText("A verse for the first recording");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await expect(imported).toBeChecked();
  await sources.getByRole("button", { name: "Timing offset", exact: true }).click();
  await expect(timing.getByRole("slider", { name: "Timing offset" })).toHaveValue("100");
  await timing.getByRole("button", { name: "Back to sources" }).click();
  await sources.getByRole("button", { name: "Choose another recording" }).click();
  await picker.getByRole("button", { name: "Open library", exact: true }).click();
  await expect(recordings.getByRole("listitem")).toHaveCount(2);
  await expect(recordings.getByRole("listitem").filter({ hasText: second }).getByText("No local lyrics")).toBeVisible();
  await firstRow.getByRole("button", { name: `Remove ${first} from this tab` }).click();
  await expect(page.getByRole("heading", { name: "Blue Hour Selects" })).toBeFocused();
  await expect(firstRow).toHaveCount(0);
  await expect(recordings.getByRole("link", { name: second })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Recording unavailable" })).toBeVisible();
});

test("local audio and separate lyrics work when the tag reader cannot load", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await page.route(/\/assets\/embedded-media\.worker-[^/]+\.js$/, (route) => route.abort());
  await page.goto("/local-audio");
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({
    name: "original-demo.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()),
  });
  await page.getByLabel("Recording title", { exact: true }).fill("Manual recording");
  await page.getByRole("button", { name: "Open player" }).click();
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  const sources = page.getByRole("dialog", { name: "Lyrics source" });
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  await sources.getByRole("button", { name: "Import lyrics", exact: true }).click();
  const lyricsFile = importer.getByLabel("Import lyrics for this recording");
  await expect(lyricsFile).toBeEnabled();
  await lyricsFile.setInputFiles({
    name: "original-lyrics.lrc", mimeType: "text/plain", buffer: Buffer.from("[00:00.00]Read the local verse"),
  });
  await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
  await importer.getByRole("button", { name: "Back to sources" }).click();
  await expect(sources.getByRole("radio", { name: "Imported lyrics", exact: true })).toBeChecked();
  await sources.getByRole("button", { name: "Back to lyrics", exact: true }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator(".lyric-active")).toHaveText("Read the local verse");
  await expect.poll(() => page.locator("audio").evaluate((audio) => audio instanceof HTMLAudioElement && audio.currentTime)).toBeGreaterThan(0.5);
});

test("a single click opens local audio even as metadata reading finishes", async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      override postMessage(message: unknown) {
        window.addEventListener("chromo-release-metadata", () => super.postMessage(message), { once: true });
      }
    };
  });
  await page.goto("/local-audio");
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({
    name: "original.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()),
  });
  const metadata = page.getByText("Reading recording details…", { exact: true });
  await expect(metadata).toBeVisible();
  await page.getByLabel("Recording title", { exact: true }).fill("Metadata fixture");
  const submit = page.getByRole("button", { name: "Open player" });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(submit).toBeInViewport({ ratio: 1 });
  const target = await submit.boundingBox();
  if (!target) throw new Error("Open player must be visible");
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
  await page.mouse.down();
  await page.evaluate(() => window.dispatchEvent(new Event("chromo-release-metadata")));
  await expect(metadata).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByRole("heading", { name: "Metadata fixture" })).toBeVisible();
});

test("an embedded cover themes local audio and a separate cover takes priority", async ({ page }) => {
  await page.goto("/local-audio");
  const original = Buffer.from(await demoAudio(50).arrayBuffer());
  const embedded = await coverPng(page, "#f5ddaf");
  const override = await coverPng(page, "#bc00f4");
  const play = page.getByRole("button", { name: "Play", exact: true });
  const sleeve = page.locator(".demo-sleeve");
  for (const [image, cover, expected] of [
    [embedded, undefined, "paper-sun"], [embedded, override, "afterimage"], [Buffer.from("Undecodable image"), undefined, "blue-hour"],
  ] as const) {
    await page.goto("/local-audio");
    await page.getByLabel("Audio file", { exact: true }).setInputFiles({
      name: "original-with-cover.wav", mimeType: "audio/wav",
      buffer: tagWave(original, ["APIC", Buffer.concat([Buffer.from("\0image/png\0\x03\0", "latin1"), image])]),
    });
    await page.getByLabel("Recording title", { exact: true }).fill("Embedded cover fixture");
    if (cover) {
      await page.getByLabel("Album artwork (optional)", { exact: true }).setInputFiles({
        name: "original-override.png", mimeType: "image/png", buffer: cover,
      });
    }
    await page.getByRole("button", { name: "Open player" }).click();
    await play.click();
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await expect(sleeve).toHaveAttribute("data-theme", expected);
    if (expected !== "blue-hour") await expect(sleeve.locator(".demo-now-playing .demo-cover img")).toBeVisible();
    await expect.poll(() => page.locator("audio").evaluate((audio) => audio instanceof HTMLAudioElement && audio.currentTime)).toBeGreaterThan(0.5);
    if (expected !== "afterimage") {
      await page.getByRole("button", { name: "Album theme", exact: true }).click();
      await expect(page.getByText(expected === "paper-sun" ? /cover embedded in this audio file/ : /uses the default palette/)).toBeVisible();
    }
  }
});

test("local artwork changes the album theme and keeps the title readable", async ({ page }) => {
  const file = { name: "original-demo.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()) };
  const colors = new Set<string>();
  const covers = [["#1b2b50", "blue-hour"], ["#f5ddaf", "paper-sun"], ["#bc00f4", "afterimage"]] as const;
  for (const [color, theme] of covers) {
    await page.goto("/local-audio");
    await page.getByLabel("Audio file", { exact: true }).setInputFiles(file);
    await page.getByLabel("Recording title", { exact: true }).fill("Cover fixture");
    await page.getByLabel("Album artwork (optional)", { exact: true }).setInputFiles({
      name: "original-cover.png", mimeType: "image/png", buffer: await coverPng(page, color),
    });
    await page.getByRole("button", { name: "Open player" }).click();
    const sleeve = page.locator(".demo-sleeve");
    await expect(sleeve.locator(".demo-now-playing .demo-cover img")).toBeVisible();
    await expect(sleeve).toHaveAttribute("data-theme", theme);
    const { surface, ink } = await sleeve.evaluate((stage) => {
      const title = stage.querySelector(".demo-now-playing h1");
      if (!title) throw new Error("Stage title is missing");
      return { surface: getComputedStyle(stage).backgroundColor, ink: getComputedStyle(title).color };
    });
    const rgb = (value: string): Rgb => {
      const [red, green, blue] = value.match(/\d+/g)?.map(Number) ?? [];
      if (red === undefined || green === undefined || blue === undefined) throw new Error(`Invalid color ${value}`);
      return [red, green, blue];
    };
    expect(ratio(rgb(ink), rgb(surface)), theme).toBeGreaterThanOrEqual(4.5);
    colors.add(surface);
  }
  expect(colors.size).toBe(3);
});

for (const { face, lettering, height, baseline, album, background, catalog, ambiguous, failedDelivery } of [
  { face: "bold 66px Georgia, serif", lettering: "FIELD NOTES", height: 1024, baseline: 160 },
  { face: "66px Arial, sans-serif", lettering: "STILL WATER", height: 512, baseline: 292 },
  { face: "66px Courier New, monospace", lettering: "FIELD NOTES", height: 512, baseline: 292 },
  { face: '46px "Archivo Black"', lettering: "NIGHT GARDEN", height: 512, baseline: 292, album: "Night Garden" },
  { face: '46px "Archivo Black"', lettering: "SILENT HARBOR", height: 512, baseline: 292, album: "Silent Harbors" },
  { face: '24px "Archivo Black"', lettering: "DUSK PARADE", height: 512, baseline: 502, album: "Dusk Parade", background: true },
  { face: '42px "Cover Fixture"', lettering: "ORBITAL SIGNAL", height: 512, baseline: 281, album: "Orbital Signal", catalog: true },
  { face: '42px "Cover Fixture"', lettering: "RADIO SILENCE", height: 512, baseline: 281, album: "Radio Silence", catalog: true, ambiguous: true },
  { face: '42px "Cover Fixture"', lettering: "STAR CHAMBER", height: 512, baseline: 281, album: "Star Chamber", catalog: true, failedDelivery: true },
]) {
  test(`cover lettering is analyzed automatically without changing the palette (${lettering}, ${face})`, async ({ page }) => {
    const audio = Buffer.from(await demoAudio(50).arrayBuffer());
    const fontBytes = catalog ? await readFile("node_modules/@fontsource/oxanium/files/oxanium-latin-400-normal.woff2") : undefined;
    const hash = fontBytes && createHash("sha256").update(fontBytes).digest("hex");
    let assetUnavailable = failedDelivery;
    if (hash && fontBytes) {
      const font = {
        id: "oxanium.regular", family: "Oxanium", variant: "Regular", hash, notice: "b".repeat(64),
        classification: "geometric", weight: 400, italic: false, axes: [],
        coverage: [[32, 126]], scripts: ["Latn"], languages: ["en"],
      };
      const fonts = ambiguous ? [font, { ...font, id: "second.regular", family: "Second candidate" }] : [font];
      await page.route("**/api/typography/cover-fonts", (route) =>
        route.fulfill({ json: { version: "a".repeat(64), fonts } }));
      await page.route(`**/api/typography/asset?hash=${hash}`, (route) => assetUnavailable
        ? route.fulfill({ status: 503 })
        : route.fulfill({ body: fontBytes, contentType: "font/woff2" }));
      await page.route("**/cover-fixture.woff2", (route) =>
        route.fulfill({ body: fontBytes, contentType: "font/woff2" }));
    }
    await page.goto("/local-audio");
    const cover = await page.evaluate(async ({ face, lettering, height, baseline, background, catalog }) => {
      if (catalog) {
        const fixture = new FontFace("Cover Fixture", "url(/cover-fixture.woff2)");
        document.fonts.add(await fixture.load());
      }
      await document.fonts.load(face, lettering);
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = height;
      const ink = canvas.getContext("2d");
      if (!ink) throw new Error("Canvas is unavailable");
      ink.fillStyle = "#1b2b50";
      ink.fillRect(0, 0, canvas.width, canvas.height);
      if (background) {
        for (let x = 12; x < 510; x += 31) {
          ink.fillStyle = "#324a77";
          ink.beginPath();
          ink.ellipse(x, 237, 6 + x / 21, 42 + x * 0.38, x / 90, 0, Math.PI * 2);
          ink.fill();
        }
      }
      ink.fillStyle = "#fff";
      ink.font = face;
      ink.textAlign = "center";
      ink.fillText(lettering, canvas.width / 2, baseline);
      return canvas.toDataURL().slice("data:image/png;base64,".length);
    }, { face, lettering, height, baseline, background, catalog });
    await page.getByLabel("Audio file", { exact: true }).setInputFiles({ name: "original-demo.wav", mimeType: "audio/wav", buffer: audio });
    await page.getByLabel("Recording title", { exact: true }).fill("A different title");
    if (album) await page.getByLabel("Album", { exact: true }).fill(album);
    await page.getByLabel("Album artwork (optional)", { exact: true }).setInputFiles({
      name: "original-cover.png", mimeType: "image/png", buffer: Buffer.from(cover, "base64"),
    });
    await page.getByRole("button", { name: "Open player" }).click();
    const stage = page.locator(".demo-sleeve");
    await expect(stage).toHaveAttribute("data-theme", "blue-hour");
    await expect(stage.locator(".demo-now-playing .demo-cover img")).toBeVisible();
    const palette = await stage.evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.getByRole("button", { name: "Album theme", exact: true }).click();
    await expect(page.getByText(/palette comes from your artwork/)).toBeVisible();
    if (failedDelivery) {
      await expect(page.getByText("Artwork-inspired · DM Sans", { exact: true }).first()).toBeVisible();
      const retry = page.getByRole("button", { name: "Retry cover lettering" });
      await expect(retry).toBeVisible();
      assetUnavailable = false;
      await retry.click();
    }
    await expect(page.getByText(`Read “${lettering}” on the cover.`)).toBeVisible({ timeout: 10_000 });
    const approximate = album && !ambiguous;
    const family = approximate ? catalog ? "Oxanium Regular" : "Archivo Black" : "DM Sans";
    const source = approximate ? "Cover lettering approximation" : "Artwork-inspired";
    await expect(page.getByText(`${source} · ${family}`, { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Back to lyrics", exact: true }).filter({ visible: true }).click();
    await expect.poll(() => stage.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(palette);
    await expect.poll(() => stage.evaluate((element) => getComputedStyle(element).getPropertyValue("--display-style"))).toBe("normal");
    const title = stage.getByRole("heading", { name: "A different title" });
    await expect(title.locator(".album-typography-title")).toHaveCSS("font-family", new RegExp(hash && approximate ? `Chromo-${hash}` : family));
  });
}

test("local cover and palette stay usable while cover lettering is unavailable", async ({ page }) => {
  const matcher = /\/assets\/cover-ocr-[^/]+\.js$/;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(matcher, async (route) => {
    await held;
    await route.abort();
  });

  await page.goto("/local-audio");
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({
    name: "original-demo.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()),
  });
  await page.getByLabel("Recording title", { exact: true }).fill("Cover fixture");
  await page.getByLabel("Album artwork (optional)", { exact: true }).setInputFiles({
    name: "original-cover.png", mimeType: "image/png", buffer: await coverPng(page, "#f5ddaf"),
  });
  try {
    const matching = page.waitForRequest(matcher);
    await page.getByRole("button", { name: "Open player" }).click();
    const sleeve = page.locator(".demo-sleeve");
    await expect(sleeve.locator(".demo-now-playing .demo-cover img")).toBeVisible();
    await expect(sleeve).toHaveAttribute("data-theme", "paper-sun");
    await expect(sleeve.locator(".demo-now-playing > div").filter({ has: page.getByRole("heading", { name: "Cover fixture" }) }))
      .toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect.poll(() => page.locator("audio").evaluate((audio) => audio instanceof HTMLAudioElement && audio.currentTime)).toBeGreaterThan(0.5);

    await page.getByRole("button", { name: "Album theme", exact: true }).click();
    await matching;
    release();
    await expect(page.getByText("Cover lettering could not be read. You can try again.")).toBeVisible();
    await expect(sleeve).toHaveAttribute("data-theme", "paper-sun");
    await expect(page.getByText(/palette comes from your artwork/)).toBeVisible();
  } finally {
    release();
  }
});

test("album typography searches licensed specimens, previews drafts and saves a chosen face", async ({ page }) => {
  const audio = Buffer.from(await demoAudio(50).arrayBuffer());
  const fontBytes = await readFile("node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2");
  const hash = createHash("sha256").update(fontBytes).digest("hex");
  const font = { id: "fixture.bold", family: "Catalog Fixture", variant: "Bold", classification: "sans",
    provider: "google-fonts", weight: 700, italic: false, scripts: ["Latn"], languages: ["en"] };
  const unsupported = { ...font, id: "unsupported.bold", family: "Unsupported Fixture" };
  const searchTerm = "sans bold 700 Google Fonts";
  await page.route("**/api/typography/catalog?*", (route) => {
    const query = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill({ json: { fonts: query === searchTerm ? [font, unsupported] : [] } });
  });
  await page.route("**/api/typography/font?*", (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    const selected = id === font.id ? font : id === unsupported.id ? unsupported : undefined;
    return selected ? route.fulfill({ json: { font: { ...selected, hash, notice: "a".repeat(64), axes: [],
      coverage: id === font.id ? [[32, 126]] : [[0x370, 0x3ff]] } } }) : route.fallback();
  });
  await page.route(`**/api/typography/asset?hash=${hash}`, (route) => route.fulfill({ body: fontBytes, contentType: "font/woff2" }));
  await page.goto("/local-audio");
  const art = await coverPng(page, "#1b2b50");

  async function openEdition(bytes = audio) {
    await page.getByLabel("Audio file", { exact: true }).setInputFiles({ name: "original-demo.wav", mimeType: "audio/wav", buffer: bytes });
    await page.getByLabel("Recording title", { exact: true }).fill("North Window");
    await page.getByLabel("Artist", { exact: true }).fill("Window Band");
    await page.getByLabel("Album", { exact: true }).fill("Night Glass");
    await page.getByLabel("Album artwork (optional)", { exact: true }).setInputFiles({
      name: "original-cover.png", mimeType: "image/png", buffer: art,
    });
    await page.getByRole("button", { name: "Open player" }).click();
    await page.getByRole("button", { name: "Album theme", exact: true }).click();
  }

  await openEdition();
  const customize = page.getByRole("button", { name: "Customize album typography" });
  const title = page.locator(".album-typography-preview .album-typography-title").first();
  const search = page.getByRole("searchbox", { name: "Search the font catalog" });
  const candidate = page.getByRole("button", { name: /Catalog Fixture · Bold/ });
  const unavailable = page.getByRole("button", { name: /Unsupported Fixture · Bold/ });
  await customize.click();
  await search.fill("no matching style");
  await expect(page.getByText("No matching typefaces.")).toBeVisible();
  await search.fill(searchTerm);
  await expect(candidate.locator(".album-typeface-title")).toHaveText("Night Glass");
  await expect(candidate.locator(".album-typography-title")).toHaveCSS("font-family", new RegExp(hash));
  await expect(candidate.getByText("sans · Google Fonts", { exact: true })).toBeVisible();
  await expect(unavailable).toBeDisabled();
  await expect(unavailable.getByText("Missing characters for this title")).toBeVisible();
  await candidate.press("Enter");
  await expect(candidate).toHaveAttribute("aria-pressed", "true");
  await expect(title).toHaveCSS("font-family", new RegExp(hash));
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(title).not.toHaveCSS("font-family", new RegExp(hash));
  await customize.click();
  await search.fill(searchTerm);
  await candidate.click();
  await page.getByRole("combobox", { name: "Material", exact: true }).selectOption("chrome");
  await expect(page.locator(".album-typography-preview [data-material=chrome]")).toBeVisible();
  await page.getByRole("button", { name: "Save typography", exact: true }).click();
  await expect(page.getByText("Typography saved.", { exact: true })).toBeVisible();
  const customizeTrack = page.getByRole("button", { name: "Customize track typography" });
  const trackEditor = page.getByRole("group", { name: "Track title typography" });
  await customizeTrack.click();
  await trackEditor.getByLabel("Apply to").selectOption("track");
  await trackEditor.getByLabel("Material").selectOption("ink");
  await trackEditor.getByRole("button", { name: "Save typography", exact: true }).click();
  await expect(trackEditor).toBeHidden();
  await page.goto("/local-audio");
  await openEdition();
  await customizeTrack.click();
  await expect(trackEditor.getByLabel("Apply to")).toHaveValue("track");
  await expect(trackEditor.getByLabel("Material")).toHaveValue("ink");
  await trackEditor.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("Manually selected · Catalog Fixture Bold", { exact: true })).toBeVisible();
  await expect(title).toHaveCSS("font-family", new RegExp(hash));
  await customize.click();
  await page.getByRole("button", { name: "Clear this preference" }).click();
  await expect(page.getByText("Typography preference cleared for this scope.", { exact: true })).toBeVisible();
  await expect(page.locator(".album-typography-preview [data-material=chrome]")).toHaveCount(0);
  await expect(title).not.toHaveCSS("font-family", new RegExp(hash));

  await page.getByRole("button", { name: "Customize artist typography" }).click();
  const artist = page.getByRole("group", { name: "Artist name typography" });
  await artist.getByLabel("Apply to").selectOption("global");
  await artist.getByLabel("Material").selectOption("glass");
  await artist.getByRole("button", { name: "Save typography", exact: true }).click();
  await expect(artist).toBeHidden();
  await page.getByRole("button", { name: "Customize artist typography" }).click();
  await artist.getByLabel("Apply to").selectOption("artist");
  await artist.getByLabel("Material").selectOption("metal");
  await artist.getByRole("button", { name: "Save typography", exact: true }).click();
  await expect(artist).toBeHidden();
  await page.getByRole("button", { name: "Back to lyrics", exact: true }).filter({ visible: true }).click();
  const artistHeading = page.locator(".demo-now-playing").getByText("Window Band", { exact: true });
  await expect(artistHeading).toHaveAttribute("data-material", "metal");
  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  await page.getByRole("button", { name: "Customize artist typography" }).click();
  await expect(artist.getByLabel("Apply to")).toHaveValue("artist");
  await artist.getByRole("button", { name: "Clear this preference" }).click();
  await page.getByRole("button", { name: "Back to lyrics", exact: true }).filter({ visible: true }).click();
  await expect(artistHeading).toHaveAttribute("data-material", "glass");

  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("dialog", { name: "Lyrics source" }).getByRole("button", { name: "Import lyrics", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  await importer.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "role-typography.ttml", mimeType: "application/ttml+xml",
    buffer: Buffer.from(`<tt xmlns="http://www.w3.org/ns/ttml" xmlns:m="http://www.w3.org/ns/ttml#metadata">
      <body><div><p begin="0s" end="4s">Quiet bay<span m:role="x-bg" dur="2s">Soft echo</span></p></div></body></tt>`),
  });
  await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
  await importer.getByRole("button", { name: "Back to lyrics" }).click();
  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  await page.getByText("Lyric typefaces", { exact: true }).click();
  await page.getByRole("button", { name: "Customize primary lyrics" }).click();
  const vocal = page.getByRole("group", { name: "Primary lyrics typography" });
  await vocal.getByRole("searchbox").fill(searchTerm);
  await vocal.getByRole("button", { name: /Catalog Fixture · Bold/ }).click();
  await vocal.getByRole("button", { name: "Save typography", exact: true }).click();
  await expect(vocal).toBeHidden();
  await page.getByRole("button", { name: "Back to lyrics", exact: true }).filter({ visible: true }).click();
  await expect(page.locator(".lyric-active")).toHaveCSS("font-family", new RegExp(hash));
  const background = page.locator(".lyric-parallel p[data-reading-role=background]");
  await expect(background).toHaveText("Soft echo");
  await expect(background).not.toHaveCSS("font-family", new RegExp(hash));
  await expect(artistHeading).toHaveAttribute("data-material", "glass");

  await page.getByRole("button", { name: "Album theme", exact: true }).click();
  await page.getByText("Lyric typefaces", { exact: true }).click();
  await page.getByRole("button", { name: "Customize background lyrics" }).click();
  const backgroundEditor = page.getByRole("group", { name: "Background lyrics typography" });
  await backgroundEditor.getByRole("searchbox").fill(searchTerm);
  await backgroundEditor.getByRole("button", { name: /Catalog Fixture · Bold/ }).click();
  await backgroundEditor.getByRole("button", { name: "Save typography", exact: true }).click();
  await expect(backgroundEditor).toBeHidden();
  await page.getByRole("button", { name: "Back to lyrics", exact: true }).filter({ visible: true }).click();
  await expect(background).toHaveCSS("font-family", new RegExp(hash));

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByText("Font fallback", { exact: true }).click();
  await page.getByRole("checkbox", { name: /Use a reading font for all lyrics/ }).check();
  const saveSettings = page.getByRole("button", { name: "Save settings" });
  await saveSettings.click();
  await expect(saveSettings).toBeDisabled();
  await page.getByRole("link", { name: "Open now playing" }).click();
  await expect(page.locator(".lyric-active")).toHaveText("Quiet bay");
  await expect(page.locator(".lyric-active")).toHaveCSS("font-family", /^"?Noto Sans"?,/);
  await expect(artistHeading).toHaveAttribute("data-material", "glass");

  const alternate = Buffer.from(audio);
  alternate.writeUInt8(alternate.readUInt8(140_000) ^ 1, 140_000);
  await page.goto("/local-audio");
  await openEdition(alternate);
  await customizeTrack.click();
  await trackEditor.getByLabel("Apply to").selectOption("track");
  await expect(trackEditor.getByLabel("Material")).toHaveValue("");
});
