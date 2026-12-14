import { expect, test } from "@playwright/test";

test("listening views share uninterrupted demo playback and fit the viewport", { tag: "@ci-smoke" }, async ({ page }, info) => {
  await page.goto("/player");
  const player = page.locator(".chromo-stage");
  await expect(player.locator("canvas")).toBeVisible();
  await expect(player.locator("canvas")).toHaveCount(0, { timeout: 1000 });
  const views = page.getByRole("group", { name: "Listening view" });
  await views.getByRole("button", { name: "Queue" }).click();
  await expect(page.getByRole("region", { name: "Queue" }).locator("[aria-current]")).toBeVisible();
  await expect(player.locator(".demo-lyric-column")).toBeHidden();
  await views.getByRole("button", { name: "Lyrics" }).click();
  await expect(player.locator(".demo-lyric-column")).toBeVisible();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(.1);
  const before = await page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Library" }).click();
  await expect(page.locator(".studio-playback")).toHaveAttribute("data-mini", "true");
  await expect.poll(() => page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(before);
  await page.getByRole("link", { name: "Open now playing" }).click();
  await expect(player.locator(".demo-lyric-column")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0,
  );
  const targets = [
    page.getByRole("button", { name: "Previous demo track", exact: true }),
    page.getByRole("button", { name: "Pause", exact: true }),
    page.getByRole("button", { name: "Next demo track", exact: true }),
    page.getByRole("slider", { name: "Playback position" }),
  ];
  const boxes = await Promise.all(targets.map((target) => target.boundingBox()));
  boxes.forEach((box, index) => {
    if (!box) throw new Error("Missing playback target");
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    for (const other of boxes.slice(index + 1)) {
      if (!other) throw new Error("Missing playback target");
      const overlap = box.x < other.x + other.width && other.x < box.x + box.width &&
        box.y < other.y + other.height && other.y < box.y + box.height;
      expect(overlap).toBe(false);
    }
  });
  await page.screenshot({ path: info.outputPath("chromo-listening.png") });
});

test("two guest tabs preserve each other's playlist exports", async ({ page, context }) => {
  const second = await context.newPage();
  await Promise.all([page.goto("/import"), second.goto("/import")]);
  for (const [tab, title] of [[page, "Afternoon mix"], [second, "Evening mix"]] as const) {
    await tab.getByRole("button", { name: "Use export file" }).click();
    await tab.getByLabel("Chromo JSON playlist export").setInputFiles({
      name: "playlist.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ title, entries: [{ source: "youtube", id: "aabbccddee1", title: "Track", availability: "listed" }] })),
    });
    await expect(tab.getByRole("heading", { name: title })).toBeVisible();
  }
  await page.goto("/library");
  const playlists = page.getByRole("navigation", { name: "Your playlists" });
  await expect(playlists.getByRole("link", { name: /Afternoon mix/ })).toBeVisible();
  await expect(playlists.getByRole("link", { name: /Evening mix/ })).toBeVisible();
});

test("a playlist export waits until the signed-in session is known", async ({ page }) => {
  await page.goto("http://127.0.0.1:4188/tests/browser/fixtures/playlist-import.html?pendingImport=1");
  await page.getByRole("button", { name: "Use export file" }).click();
  await expect(page.getByLabel("Chromo JSON playlist export")).toBeDisabled();
  await page.getByRole("button", { name: "Resolve test session" }).click();
  await page.getByRole("button", { name: "Use export file" }).click();
  await expect(page.getByLabel("Chromo JSON playlist export")).toBeEnabled();
});
