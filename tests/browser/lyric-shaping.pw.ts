import { expect, test } from "@playwright/test";

test("word-timed lyrics keep graphemes and contextual runs intact", async ({ page }) => {
  await page.goto("/player");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("button", { name: "Import lyrics", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  const samples = [
    { language: "en", parts: ["Cafe", "\u0301 noir"], direction: "ltr" },
    { language: "en", parts: ["of", "fice lights"], direction: "ltr" },
    { language: "ar", parts: ["مر", "حبا Aurora"], direction: "rtl" },
    { language: "my", parts: ["မင်", "္ဂလာပါ"], direction: "ltr" },
    { language: "ko", parts: ["ᄒ", "ᅡᆫ글 아침"], direction: "ltr" },
    { language: "zh-Hans", parts: ["清", "晨", "的", "阳", "光"], direction: "ltr", highlight: true },
  ];
  const lines = samples.map(({ language, parts }, index) => {
    const startMs = 1000 + index * 2000;
    return { id: `shaping-${index}`, kind: "words", language, startMs, endMs: startMs + 1500,
      words: parts.map((text, part) => ({ text, startMs: startMs + 300 * part })) };
  });
  await importer.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "shaping.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ kind: "timed", lines })),
  });
  await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
  await importer.getByRole("button", { name: "Back to lyrics" }).click();
  const audio = page.locator("audio");
  const line = page.locator(".lyric-active");
  for (const [index, sample] of samples.entries()) {
    for (const [part, offset] of [0.2, 0.4].entries()) {
      await audio.evaluate(async (element, time) => {
        if (!(element instanceof HTMLAudioElement)) throw new Error("The audio player is missing");
        const seeked = new Promise<void>((resolve) => element.addEventListener("seeked", () => resolve(), { once: true }));
        element.currentTime = time;
        await seeked;
      }, 1 + index * 2 + offset);
      await expect(line).toHaveText(sample.parts.join(""));
      await expect(line).toHaveAttribute("lang", sample.language);
      await expect(line).toHaveCSS("direction", sample.direction);
      if (sample.highlight) await expect(line.locator('[data-active="true"]')).toHaveText(sample.parts[part] ?? "");
      else await expect(line.locator("[data-active]")).toHaveCount(0);
    }
  }
});

test("a regional Simplified Chinese lyric falls back when both font assets fail", async ({ page }) => {
  const subset = "a".repeat(64);
  const full = "b".repeat(64);
  const requestedAssets: string[] = [];
  await page.route("**/api/typography/font?*", async (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    if (id !== "notosanssc.regular") {
      await route.fulfill({ status: 404 });
      return;
    }
    const coverage = [[0x4e00, 0x9fff]];
    await route.fulfill({ json: { font: {
      id, family: "Noto Sans SC", variant: "Regular", hash: full, notice: "c".repeat(64),
      classification: "reading", weight: 400, italic: false, axes: [], scripts: ["Hani"], languages: ["zh-Hans"],
      coverage, subset: { sha256: subset, coverage },
    } } });
  });
  await page.route("**/api/typography/asset?*", async (route) => {
    const hash = new URL(route.request().url()).searchParams.get("hash");
    if (hash) requestedAssets.push(hash);
    await route.fulfill({ status: 503 });
  });
  await page.goto("/player");
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("button", { name: "Import lyrics", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "Import lyrics" });
  const text = "清晨的阳光";
  await importer.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "regional.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ kind: "timed",
      lines: [{ id: "regional", kind: "line", text, language: "zh-Hans-SG", startMs: 1000, endMs: 2300 }],
      untimedAnnotations: [{ id: "rare-han", text: "\u{31350}", language: "zh-Hans", lane: { id: "zh", kind: "translation" } }],
    })),
  });
  await expect(importer.getByText("Imported and selected for this track.")).toBeVisible();
  await importer.getByRole("button", { name: "Back to lyrics" }).click();
  await expect.poll(() => requestedAssets).toEqual([subset, full]);
  await page.locator("audio").evaluate((element) => {
    if (!(element instanceof HTMLAudioElement)) throw new Error("The audio player is missing");
    element.currentTime = 1.2;
  });
  const line = page.locator(".lyric-active");
  await expect(line).toHaveText(text);
  await expect(line).toHaveAttribute("lang", "zh-Hans-SG");
  await expect(line).toHaveCSS("font-family", /system-ui.*Noto Sans/);
  await expect(line).toBeVisible();
  expect(await line.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});
