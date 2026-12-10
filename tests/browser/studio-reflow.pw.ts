import { expect, type Page, test } from "@playwright/test";

const studioPages = [
  { path: "/", heading: "Watch lyrics move" },
  { path: "/settings", heading: "Settings" },
  { path: "/import", heading: "Import playlist" },
  { path: "/local-audio", heading: "Play local audio" },
  { path: "/library", heading: "Blue Hour Selects" },
];

async function expectTextReflow(page: Page) {
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = "200%";
    await document.fonts.ready;
  });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const { path, heading } of studioPages) {
  test(`${heading} reflows when the root text size doubles`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expectTextReflow(page);
    await expect(page.getByRole("link", { name: "Library", exact: true })).toBeInViewport();
  });
}

test("an imported row keeps its title and local audio action reachable at 200% text size", async ({ page }) => {
  await page.goto("/import");
  await page.getByRole("button", { name: "Use export file" }).click();
  const title = "A recording with a particularly long name for its playlist row";
  await page.getByLabel("Chromo JSON playlist export").setInputFiles({
    name: "reflow.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
      title: "Original playlist", entries: [{ source: "spotify", id: "local-fixture", title, availability: "listed" }],
    })),
  });
  await expect(page.getByRole("heading", { name: "Import complete", level: 1 })).toBeVisible();
  await expectTextReflow(page);
  await page.getByRole("link", { name: "Open library" }).click();
  await expect(page.getByRole("heading", { name: "Original playlist", level: 1 })).toBeVisible();
  await expectTextReflow(page);
  const match = page.getByRole("link", { name: `Use local audio for ${title}, entry 1` });
  await match.click();
  await expect(page.getByRole("heading", { name: "Use local audio", level: 1 })).toBeVisible();
  await expectTextReflow(page);
});
