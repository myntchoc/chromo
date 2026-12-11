import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, webkit } from "@playwright/test";

const [report] = process.argv.slice(2);
if (!report) throw new Error("Supply the path to typography-review.html");

const viewports = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

for (const browserType of [chromium, webkit]) {
  const browser = await browserType.launch();
  try {
    for (const [device, viewport] of Object.entries(viewports)) {
      const page = await browser.newPage({ viewport });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(pathToFileURL(resolve(report)).href);

      const articles = page.locator("article");
      const count = await articles.count();
      assert.ok(count > 0, "The report must contain cases");
      await page.locator("details:not([open]) > summary").first().focus();
      await page.keyboard.press("Space");
      assert.equal(await page.locator("details > summary:focus").evaluate((item) => item.parentElement.open), true);

      const decisions = page.getByText("Resolved edition and role decisions", { exact: true });
      if (await decisions.count()) {
        await decisions.first().focus();
        await page.keyboard.press("Space");
        assert.equal(await decisions.first().evaluate((item) => item.parentElement.open), true);
      }

      const specimens = page.getByText("Selected player font specimens", { exact: true });
      for (const summary of await specimens.all()) {
        await summary.evaluate((item) => {
          const comparison = item.parentElement.parentElement;
          comparison.open = true;
          item.parentElement.open = false;
        });
        await summary.focus();
        await page.keyboard.press("Space");
        assert.equal(await summary.evaluate((item) => item.parentElement.open), true);
      }
      const images = page.locator("img");
      const imageCount = await images.count();
      assert.ok(imageCount > 0, "The report must contain images");
      for (const item of await page.locator("details").filter({ has: images }).all()) {
        await item.evaluate((details) => { details.open = true; });
      }
      for (const image of await images.all()) {
        await image.scrollIntoViewIfNeeded({ timeout: 5000 });
        const element = await image.elementHandle();
        await page.waitForFunction((img) => img.complete && img.naturalWidth > 0, element, { timeout: 5000 });
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);

      const filters = page.getByRole("combobox");
      assert.equal(await filters.count(), 8);
      const visible = () => articles.filter({ visible: true }).count();
      for (const filter of await filters.all()) {
        const name = await filter.getAttribute("name");
        const values = await filter.locator("option").evaluateAll((options) =>
          options.map((option) => option.value).filter(Boolean));
        for (const value of values) {
          const expected = await articles.evaluateAll((cases, { name, value }) =>
            cases.filter((item) => JSON.parse(item.dataset[name]).includes(value)).length, { name, value });
          await filter.selectOption(value);
          assert.equal(await visible(), expected, `${name}: ${value}`);
          assert.equal(await page.getByRole("status").textContent(), expected === 1 ? "1 case" : `${expected} cases`);
        }
        await filter.selectOption("");
      }
      assert.equal(await visible(), count);
      assert.deepEqual(errors, []);
      console.log(`${browserType.name()} ${device} · ${count} cases · ${imageCount} decoded images · filters and keyboard passed`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
