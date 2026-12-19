import type { Page } from "@playwright/test";

export const origin = "http://127.0.0.1:4188";
export const playlistFixture = `${origin}/tests/browser/fixtures/playlist-import.html`;

export async function openYouTubeLibrary(page: Page, url: string) {
  await page.goto(playlistFixture);
  await page.getByLabel("Playlist URL").pressSequentially(url);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
}
