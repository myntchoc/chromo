import { expect, type Page, test } from "@playwright/test";
import { demoAudio } from "../../src/visualizer/demo";

const recordings = [
  { title: "Night Recording", color: "#142d60", recipe: "blue-hour" },
  { title: "Morning Recording", color: "#ffedce", recipe: "paper-sun" },
];

async function pairRecordings(page: Page) {
  await page.goto("/import");
  await page.getByRole("button", { name: "Use export file" }).click();
  const entries = recordings.map(({ title }, index) => ({ source: "spotify", id: `fixture-${index}`, title, availability: "listed" }));
  await page.getByLabel("Chromo JSON playlist export").setInputFiles({
    name: "album-playlist.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ title: "Album playlist", entries })),
  });
  await page.getByRole("link", { name: "Open library" }).click();
  const audio = { name: "original.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()) };
  for (const [index, { title, color, recipe }] of recordings.entries()) {
    await page.getByRole("link", { name: `Use local audio for ${title}, entry ${index + 1}` }).click();
    await page.getByLabel("Audio file", { exact: true }).setInputFiles(audio);
    const dataUrl = await page.evaluate((fill) => {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 32;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas is unavailable");
      context.fillStyle = fill;
      context.fillRect(0, 0, 32, 32);
      return canvas.toDataURL();
    }, color);
    await page.getByLabel("Album artwork (optional)").setInputFiles({
      name: `${recipe}.png`, mimeType: "image/png", buffer: Buffer.from(dataUrl.split(",")[1] ?? "", "base64"),
    });
    await page.getByRole("checkbox", { name: /same recording/ }).check();
    await page.getByRole("button", { name: "Open player" }).click();
    await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-artwork-palette", "true");
    await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-theme", recipe);
    if (index === 0) await page.getByRole("link", { name: "Library", exact: true }).click();
  }
}

test.use({ reducedMotion: "no-preference" });

test("paired playlist and recording picker blend to the prepared album while preserving history", async ({ page }) => {
  await page.addInitScript(() => {
    if (!document.startViewTransition) return;
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (callback) => {
      document.documentElement.dataset.transitionDialog = document.querySelector("dialog[open]") ? "open" : "closed";
      return start(typeof callback === "function" ? async () => {
        await callback();
        const sleeve = document.querySelector<HTMLElement>(".demo-sleeve");
        const font = sleeve?.style.getPropertyValue("--display-style");
        const coverWidth = sleeve?.querySelector<HTMLImageElement>(".demo-cover img")?.naturalWidth;
        document.documentElement.dataset.transitionTarget = `${sleeve?.dataset.theme}:${sleeve?.dataset.artworkPalette}:${font}:${coverWidth}`;
      } : callback);
    };
  });
  await pairRecordings(page);
  const canBlend = await page.evaluate(() => typeof document.startViewTransition === "function");
  const atMorning = page.url();
  const historyLength = await page.evaluate(() => history.length);
  await page.getByRole("button", { name: "Previous playlist track" }).click();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeVisible();
  if (canBlend) await expect(page.locator("html")).toHaveAttribute("data-transition-target", "blue-hour:true:italic:256");
  expect(await page.evaluate(() => history.length)).toBe(historyLength);

  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("button", { name: "Choose another recording" }).click();
  await page.getByRole("button", { name: /Morning Recording.*Playlist entry 2/ }).click();
  await expect(page).toHaveURL(atMorning);
  if (canBlend) {
    await expect(page.locator("html")).toHaveAttribute("data-transition-target", "paper-sun:true:normal:256");
    await expect(page.locator("html")).toHaveAttribute("data-transition-dialog", "closed");
  }
  expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-theme", "blue-hour");
});

test("slow fonts and reduced motion do not hold up a local recording switch", async ({ page }) => {
  await pairRecordings(page);
  await page.evaluate(() => {
    const load = document.fonts.load.bind(document.fonts);
    document.fonts.load = (font, text) => text === "Night Recording" ? new Promise(() => {}) : load(font, text);
    window.addEventListener("restore-fixture-font-load", () => { document.fonts.load = load; }, { once: true });
    if (document.startViewTransition) {
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = (callback) => {
        document.documentElement.dataset.blended = "true";
        return start(callback);
      };
    }
  });
  await page.getByRole("button", { name: "Previous playlist track" }).click();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-theme", "blue-hour");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
  await expect(page.locator("html")).not.toHaveAttribute("data-blended", "true");
  await page.evaluate(() => window.dispatchEvent(new Event("restore-fixture-font-load")));

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Next playlist track" }).click();
  await expect(page.getByRole("heading", { name: "Morning Recording" })).toBeFocused();
  await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-theme", "paper-sun");
  await expect(page.locator("html")).not.toHaveAttribute("data-blended", "true");

  await page.emulateMedia({ reducedMotion: "no-preference", contrast: "more" });
  await page.getByRole("button", { name: "Previous playlist track" }).click();
  await expect(page.getByRole("heading", { name: "Night Recording" })).toBeFocused();
  await expect(page.locator(".demo-player")).toHaveAttribute("data-high-contrast", "true");
  await expect(page.locator("html")).not.toHaveAttribute("data-blended", "true");
});
