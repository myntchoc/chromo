import { expect, type Locator, test } from "@playwright/test";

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
