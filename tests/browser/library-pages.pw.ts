import { expect, test } from "@playwright/test";
import { origin, playlistFixture } from "./fixtures/playlist";

test("library pages preserve source positions across searches, sorts and duplicates", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const entries = Array.from({ length: 10_000 }, (_, row) => ({
    source: "apple", id: String(100 + row % 100), title: `Song ${row % 100}`,
    artist: row % 3 ? `Artist ${row % 13}` : undefined, album: `Album ${row % 7}`,
    availability: ["listed", "unavailable", "unsupported"][row % 3],
  }));
  await page.route(`${origin}/api/playlists/import?include=apple-artwork`, (route) => {
    const start = route.request().postDataJSON().continuation?.offset ?? 0;
    return route.fulfill({ json: {
      playlist: { title: "Generated playlist", origin: { provider: "apple", id: "pl.pages", storefront: "us" },
        entries: entries.slice(start, start + 5000) },
      completion: start ? "complete" : "partial",
      continuation: start ? undefined : { provider: "apple", offset: 5000 },
    } });
  });
  await page.goto(playlistFixture);
  const input = page.getByLabel("Playlist URL");
  const url = "https://music.apple.com/us/playlist/pl.pages";
  await input.pressSequentially(url);
  await expect(input).toHaveValue(url);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
  const positions = page.locator(".studio-playlist-row > span:first-child");
  await expect(positions).toHaveCount(20);
  if (process.env.CHROMO_TIME_PAGES) {
    const samples = await page.evaluate(async () => {
      const nav = document.querySelector('nav[aria-label="Playlist pages"]');
      if (!nav) throw Error("Missing navigation");
      const buttons = nav.querySelectorAll("button");
      const times = [];
      let start = 0;
      for (let step = 0; step < 550; step++) {
        if (step % 10 === 0) start = performance.now();
        buttons[step % 2 ? 0 : 1]?.click();
        await Promise.resolve();
        const first = document.querySelector(".studio-playlist-row > span")?.textContent;
        if (first !== (step % 2 ? "01" : "21")) throw Error("Page did not change");
        if (step % 10 === 9) times.push((performance.now() - start) / 10);
      }
      return times.slice(5).sort((a, b) => a - b);
    });
    console.log("click to DOM median / p95 ms", samples[24], samples[47]);
  }
  await expect(page.getByText("10000 entries, 3333 unavailable, 3333 unsupported")).toBeVisible();
  for (const sort of ["playlist", "title", "artist"] as const) {
    await page.getByRole("combobox", { name: "Sort" }).selectOption(sort);
    for (const query of ["", " ALBUM 2 ", "artist 10", "Song 99"]) {
      await page.getByLabel("Search tracks").fill(query);
      const matches = entries.map((entry, index) => ({ ...entry, index })).filter((entry) =>
        [entry.title, entry.artist, entry.album].some((text) => text?.toLowerCase().includes(query.trim().toLowerCase())));
      if (sort !== "playlist") matches.sort((a, b) => (a[sort] ?? "").localeCompare(b[sort] ?? ""));
      for (const offset of [0, 20]) {
        if (offset) await page.getByRole("button", { name: "Next tracks" }).click();
        await expect(positions).toHaveText(matches.slice(offset, offset + 20).map(({ index }) => String(index + 1).padStart(2, "0")));
      }
    }
  }
  await page.getByLabel("Search tracks").fill("no matching album");
  await expect(page.getByText("No matching tracks.")).toBeVisible();
  await expect(positions).toHaveCount(0);
});
