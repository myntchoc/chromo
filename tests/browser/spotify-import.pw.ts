import { expect, test } from "@playwright/test";

test("Spotify import opens its summary and successful refresh returns to Library", async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const playlistId = "a".repeat(22);
  const state = "s".repeat(43);
  const verifier = "v".repeat(43);
  const callback = `${origin}/tests/browser/fixtures/playlist-import.html?code=fixture-code&state=${state}`;
  const playlist = {
    title: "Spotify fixture playlist",
    origin: { provider: "spotify", id: playlistId },
    entries: [{ source: "spotify", id: "b".repeat(22), title: "Spotify fixture recording", availability: "listed" }],
  };
  await page.addInitScript(({ playlistId, state, verifier, playlist }) => {
    const refresh = new URLSearchParams(window.location.search).has("refresh");
    sessionStorage.setItem("chromo-spotify-import", JSON.stringify({
      playlistId, sessionId: "fixture-session", state, verifier, issuedAt: Date.now(),
      refresh: refresh ? { playlist, completion: "complete" } : undefined,
    }));
  }, { playlistId, state, verifier, playlist });
  await page.route(`${origin}/api/playlists/import`, async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      url: `https://open.spotify.com/playlist/${playlistId}`, spotifyGrant: { code: "fixture-code", verifier },
    });
    return route.fulfill({ json: { playlist, completion: "complete" } });
  });

  await page.goto(callback);
  await page.getByRole("button", { name: "Finish playlist import" }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeFocused();
  await expect(page.getByText("1 entry from Spotify")).toBeVisible();
  await page.getByRole("link", { name: "Open library" }).click();
  await expect(page.getByRole("heading", { name: playlist.title })).toBeFocused();

  await page.goto(`${callback}&refresh=1`);
  await page.getByRole("button", { name: "Finish playlist refresh" }).click();
  await expect(page).toHaveURL(`${origin}/library`);
  await expect(page.getByRole("heading", { name: playlist.title })).toBeFocused();
  expect(await page.evaluate(() => sessionStorage.getItem("chromo-spotify-import"))).toBeNull();
});
