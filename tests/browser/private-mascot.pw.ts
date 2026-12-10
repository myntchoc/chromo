import { expect, type Locator, test } from "@playwright/test";
import { defaultPreferences } from "../../shared/contracts";
import { demoAudio } from "../../src/visualizer/demo";

const origin = "http://127.0.0.1:4188";

function stripeHeights(mascot: Locator) {
  return mascot.locator("[data-band]").evaluateAll((stripes) =>
    stripes.map((stripe) => stripe.getAttribute("height")));
}

test("private mascot follows playback on desktop and rests with reduced motion or a smaller layout", async ({ page, viewport }) => {
  test.skip(process.env.CHROMO_TEST_PRIVATE_MASCOT !== "1", "Requires the private SVG exports in local-design");
  await page.route(/^https?:/, (route) => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(`${origin}/player`);

  const compact = page.locator(".demo-mascot-compact svg");
  const docked = page.locator(".demo-mascot-docked svg");
  const desktop = (viewport?.width ?? 0) >= 961;
  const visibleMascot = desktop ? compact : docked;
  await expect(visibleMascot).toBeVisible();
  await expect(desktop ? docked : compact).toBeHidden();
  await expect(visibleMascot.locator("[data-band]")).toHaveCount(3);
  await expect(visibleMascot).toBeInViewport({ ratio: 1 });
  const resting = await stripeHeights(visibleMascot);

  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => page.locator("audio").evaluate((audio) =>
    audio instanceof HTMLAudioElement ? audio.currentTime : 0)).toBeGreaterThan(0.5);

  if (desktop) {
    await expect.poll(() => stripeHeights(compact)).not.toEqual(resting);
    await page.emulateMedia({ reducedMotion: "reduce" });
  }
  await expect.poll(() => stripeHeights(visibleMascot)).toEqual(resting);
});

test("private mascot illustrates playlist, artwork, and lyric states", async ({ page }) => {
  test.skip(process.env.CHROMO_TEST_PRIVATE_MASCOT !== "1", "Requires the private SVG exports in local-design");
  let finishImport: (() => void) | undefined;
  const importPending = new Promise<void>((resolve) => { finishImport = resolve; });
  let finishLookup: (() => void) | undefined;
  const lookupPending = new Promise<void>((resolve) => { finishLookup = resolve; });
  await page.route(/^https?:/, async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    switch (url.pathname) {
      case "/api/preferences":
        return route.fulfill({ json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null } });
      case "/api/song-overrides":
        return route.fulfill({ json: { initialized: true, overrides: {} } });
      case "/api/playlists/capabilities":
        return route.fulfill({ json: { spotify: false, youtubePublic: false, youtubePrivate: false, appleCatalog: true, appleLibrary: false } });
      case "/api/lyrics/capabilities":
        return route.fulfill({ json: { lrclib: true, unison: false } });
      case "/api/playlists/import":
        await importPending;
        return route.fulfill({ status: 403, json: { error: { code: "playlist_forbidden" } } });
      case "/api/lyrics/lookup":
        await lookupPending;
        return route.fulfill({ json: { kind: "no_match" } });
      default:
        return route.continue();
    }
  });
  await page.addInitScript(() => {
    window.createImageBitmap = new Proxy(window.createImageBitmap, {
      async apply(decode, target, args) {
        if (args[0] instanceof File && args[0].name === "mascot-fixture.png") {
          await new Promise<void>((resolve) => window.addEventListener("release-mascot-cover", () => resolve(), { once: true }));
        }
        return Reflect.apply(decode, target, args);
      },
    });
  });
  async function expectMascot(state: string) {
    const image = page.locator(`img[data-mascot-state="${state}"]`);
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((element) => element instanceof HTMLImageElement && element.naturalWidth)).toBeGreaterThan(0);
  }
  try {
    await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
    await page.getByLabel("Playlist URL").fill("https://music.apple.com/us/playlist/pl.fixture");
    await page.getByRole("button", { name: "Import playlist", exact: true }).click();
    await expectMascot("importing");
    finishImport?.();
    await expectMascot("error");

    await page.getByRole("link", { name: "Play local audio" }).click();
    const cover = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      const ink = canvas.getContext("2d");
      if (!ink) throw new Error("Canvas is unavailable");
      ink.fillStyle = "#1b2b50";
      ink.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL().split(",")[1] ?? "";
    });
    await page.getByLabel("Audio file", { exact: true }).setInputFiles({
      name: "mascot-fixture.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()),
    });
    await page.getByLabel("Recording title").fill("Mascot fixture");
    await page.getByLabel("Artist", { exact: true }).fill("Fixture artist");
    await page.getByLabel("Album", { exact: true }).fill("Fixture album");
    await page.getByLabel("Album artwork (optional)").setInputFiles({
      name: "mascot-fixture.png", mimeType: "image/png", buffer: Buffer.from(cover, "base64"),
    });
    await page.getByRole("button", { name: "Open player" }).click();
    await page.getByRole("button", { name: "Album theme", exact: true }).click();
    await expectMascot("adapting");
    await page.evaluate(() => window.dispatchEvent(new Event("release-mascot-cover")));
    await expect(page.locator(".album-inspector-art .demo-cover img")).toBeVisible();
    await page.getByRole("button", { name: "Back to lyrics", exact: true }).filter({ visible: true }).click();

    await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
    await page.getByRole("button", { name: "Look up lyrics on LRCLIB" }).click();
    await expectMascot("searching");
    finishLookup?.();
    await expectMascot("missing");
    await page.getByRole("dialog", { name: "Lyrics source" }).getByRole("button", { name: "Import lyrics", exact: true }).click();
    const lyrics = page.getByLabel("Import lyrics for this recording");
    await lyrics.setInputFiles({ name: "word.lrc", mimeType: "text/plain", buffer: Buffer.from("[00:01]<00:01>Soft <00:02>light<00:03>") });
    await expectMascot("word-found");
    await lyrics.setInputFiles({ name: "line.lrc", mimeType: "text/plain", buffer: Buffer.from("[00:01]Soft light") });
    await expectMascot("line-found");
  } finally {
    finishImport?.();
    finishLookup?.();
  }
});
