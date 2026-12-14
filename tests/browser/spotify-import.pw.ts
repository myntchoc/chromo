import { expect, test } from "@playwright/test";

const origin = "http://127.0.0.1:4188";

test("Spotify refresh returns to Library and preserves the import when browser storage is full", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const playlistId = "a".repeat(22);
  const recordingId = "b".repeat(22);
  const playlistUrl = `https://open.spotify.com/playlist/${playlistId}`;
  const state = "s".repeat(43);
  const verifier = "v".repeat(43);
  const callback = `${origin}/tests/browser/fixtures/playlist-import.html?code=fixture-code&state=${state}`;
  const playlist = {
    title: "Spotify fixture playlist",
    origin: { provider: "spotify", id: playlistId },
    entries: [{ source: "spotify", id: recordingId, title: "Spotify fixture recording", availability: "listed" }],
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
      url: playlistUrl, spotifyGrant: { code: "fixture-code", verifier },
    });
    return route.fulfill({ json: { playlist, completion: "complete" } });
  });

  await page.goto(callback);
  await page.getByRole("button", { name: "Finish playlist import" }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeFocused();
  await expect(page.getByText("1 entry from Spotify")).toBeVisible();
  const attribution = page.getByRole("complementary", { name: "Source attribution" });
  await expect(attribution.getByRole("img", { name: "Spotify" })).toBeVisible();
  await expect(attribution.getByRole("link", { name: "Open Spotify" })).toHaveAttribute("href", playlistUrl);
  await page.getByRole("link", { name: "Open library" }).click();
  await expect(page.getByRole("heading", { name: playlist.title })).toBeFocused();
  await expect(attribution.getByRole("img", { name: "Spotify" })).toBeVisible();
  await expect(attribution.getByRole("link", { name: "Open Spotify" })).toHaveAttribute("href", playlistUrl);
  await expect(page.getByText("Spotify imports bring track details into Chromo. Use Open on Spotify to listen.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Open on Spotify\. Spotify fixture recording/ }))
    .toHaveAttribute("href", `https://open.spotify.com/track/${recordingId}`);
  await expect(page.getByRole("button", { name: /Play/ })).toHaveCount(0);

  await page.goto(`${callback}&refresh=1`);
  await page.getByRole("button", { name: "Finish playlist refresh" }).click();
  await expect(page).toHaveURL(`${origin}/library`);
  await expect(page.getByRole("heading", { name: playlist.title })).toBeFocused();
  expect(await page.evaluate(() => sessionStorage.getItem("chromo-spotify-import"))).toBeNull();

  await page.route(`${origin}/api/playlists/spotify/authorize`, (route) => {
    const { state, challenge } = route.request().postDataJSON();
    const url = new URL("https://accounts.spotify.com/authorize");
    url.search = new URLSearchParams({ state, code_challenge: challenge, code_challenge_method: "S256" }).toString();
    return route.fulfill({ json: { url } });
  });
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === sessionStorage && key === "chromo-spotify-import") {
        throw new DOMException("Storage is full", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    };
  });
  const refresh = page.getByRole("button", { name: "Reauthorize Spotify" });
  await refresh.click();
  await expect(page.getByText(/Spotify needs temporary browser storage.*Your previous import is still in Library/)).toBeVisible();
  await expect(refresh).toBeEnabled();
  await expect(page.getByRole("heading", { name: playlist.title })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/library`);
  expect(await page.evaluate(() => sessionStorage.getItem("chromo-spotify-import"))).toBeNull();
});

test("Spotify return recovers when browser storage is blocked", { tag: "@ci-single-viewport" }, async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", {
      get() { throw new DOMException("Storage access blocked", "SecurityError"); },
    });
  });
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") requests.push(request.url());
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html?code=fixture-code&state=${"s".repeat(43)}`);
  await expect(page.getByText("Browser storage is blocked. Allow site storage and start the Spotify import again.")).toBeVisible();
  await expect(page).toHaveURL(`${origin}/import/spotify`);
  await expect(page.getByRole("button", { name: "Finish playlist import" })).toHaveCount(0);
  await page.getByRole("link", { name: "Back to import" }).click();
  await expect(page).toHaveURL(`${origin}/import`);
  expect(requests).toEqual([]);
});
