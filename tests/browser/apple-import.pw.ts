import { expect, test } from "@playwright/test";

test("a failed continuation keeps imported rows in their original positions", { tag: "@ci-smoke" }, async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const playlistUrl = "https://music.apple.com/us/playlist/pl.fixture";
  const playlist = { title: "Partial fixture playlist", origin: { provider: "apple", id: "pl.fixture", storefront: "us" } };
  const listed = { source: "apple", id: "123", title: "First recording", availability: "listed",
    appleArtwork: { url: "https://is3-ssl.mzstatic.com/image/thumb/Music/fixture/{w}x{h}bb.jpg", width: 1200, height: 1200 },
  };
  const unavailable = { source: "apple", id: "456", title: "Missing recording", availability: "unavailable" };
  const artworkRequests: string[] = [];
  await page.route("https://is3-ssl.mzstatic.com/**", (route) => {
    artworkRequests.push(route.request().url());
    return route.abort();
  });
  const continuations: unknown[] = [];
  let finishReading: (() => void) | undefined;
  const pageRead = new Promise<void>((resolve) => { finishReading = resolve; });
  await page.route(`${origin}/api/playlists/import?include=apple-artwork`, async (route) => {
    const request = route.request();
    expect(await request.headerValue("x-chromo-playlist-status")).toBe("extended");
    const payload = request.postDataJSON();
    expect(payload.url).toBe(playlistUrl);
    continuations.push(payload.continuation);
    if (payload.continuation) {
      await pageRead;
      return route.fulfill({ status: 429, json: { error: { code: "provider_rate_limited" } } });
    }
    return route.fulfill({ json: {
      playlist: { ...playlist, entries: [listed, unavailable, listed] }, completion: "partial", continuation: { provider: "apple", offset: 3 },
    } });
  });

  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(playlistUrl);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  try {
    await expect(page.getByRole("heading", { name: "Reading playlist" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "3 entries read" })).toBeVisible();
    const progress = page.getByRole("progressbar", { name: "Reading playlist entries" });
    await expect(progress).toBeVisible();
    await expect(progress).not.toHaveAttribute("value");
    await expect(page.getByRole("button", { name: "Use export file" })).toBeDisabled();
  } finally {
    finishReading?.();
  }
  await expect(page.getByRole("heading", { name: "Partial import" })).toBeFocused();
  await expect(page.getByText("3 entries from Apple Music")).toBeVisible();
  await expect(page.getByText("2 tracks listed")).toBeVisible();
  await expect(page.getByText("1 unavailable recording")).toBeVisible();
  await expect(page.getByText("1 duplicate kept in the original order")).toBeVisible();
  await expect(page.getByText("Apple Music temporarily limited playlist imports. Try again later.")).toBeVisible();
  await page.getByRole("link", { name: "Open library" }).click();
  expect(artworkRequests).toEqual([]);
  await expect(page.getByRole("heading", { name: playlist.title })).toBeVisible();
  await expect(page.getByText("Partial import. 3 entries retrieved. Apple Music temporarily limited playlist imports. Try again later.")).toBeVisible();
  await expect(page.getByText("3 entries, 1 unavailable")).toBeVisible();
  const rows = page.locator(".studio-playlist").getByRole("listitem");
  await expect(rows).toHaveText([/01.*First recording/, /02.*Missing recording.*Unavailable/, /03.*First recording/]);
  expect(continuations).toEqual([undefined, { provider: "apple", offset: 3 }]);
});

test("refresh replaces a capped playlist and preserves it when a later refresh fails", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const playlistUrl = "https://music.apple.com/us/playlist/pl.capped";
  const playlist = { title: "Capped fixture playlist", origin: { provider: "apple", id: "pl.capped", storefront: "us" } };
  const originalTitle = "Original recording";
  const refreshedTitle = "Refreshed recording";
  const titles = [originalTitle, refreshedTitle, "Recording from failed refresh", "Recording from unmarked refresh"];
  let read = -1;
  await page.route(`${origin}/api/playlists/import?include=apple-artwork`, (route) => {
    const { continuation } = route.request().postDataJSON();
    if (!continuation) read += 1;
    const entries = Array.from({ length: 5000 }, () => ({ source: "apple", id: "123", title: titles[read], availability: "listed" }));
    const next = continuation && read > 1 ? undefined : { provider: "apple", offset: continuation ? 10000 : 5000 };
    return route.fulfill({ json: {
      playlist: { ...playlist, entries }, completion: "partial",
      continuation: next, issue: read === 2 && continuation ? "provider_unavailable" : undefined,
    } });
  });

  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(playlistUrl);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Partial import" })).toBeVisible();
  await page.getByRole("link", { name: "Open library" }).click();
  const firstRow = page.locator(".studio-playlist").getByRole("listitem").first();
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const partial = page.getByText("Partial import. 10000 entries retrieved. The playlist reached Chromo’s import limit.");
  await expect(firstRow).toContainText(originalTitle);
  await expect(partial).toBeVisible();

  await refresh.click();
  await expect(firstRow).toContainText(refreshedTitle);
  await expect(partial).toBeVisible();

  await refresh.click();
  await expect(page.getByText("Playlist import is temporarily unavailable. Your previous import is still in Library.")).toBeVisible();
  await expect(firstRow).toContainText(refreshedTitle);
  await expect(partial).toBeVisible();

  await refresh.click();
  await expect(page.getByText("The service only returned part of the playlist. Your previous import is still in Library.")).toBeVisible();
  await expect(firstRow).toContainText(refreshedTitle);
  await expect(partial).toBeVisible();
  expect(read).toBe(3);
});

test("a stalled playlist request stays retryable and preserves rows from completed batches", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const importPath = `${origin}/api/playlists/import?include=apple-artwork`;
  const playlistUrl = "https://music.apple.com/us/playlist/pl.slow";
  const title = "Slow fixture playlist";
  let finishStalledRequests: (() => void) | undefined;
  const stalled = new Promise<void>((resolve) => { finishStalledRequests = resolve; });
  let requests = 0;
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout;
    AbortSignal.timeout = (ms) => {
      if (ms !== 12_000) return timeout.call(AbortSignal, ms);
      const deadline = new AbortController();
      window.addEventListener("expire-playlist-request",
        () => deadline.abort(new DOMException("Deadline reached", "TimeoutError")), { once: true });
      return deadline.signal;
    };
  });
  await page.route(importPath, async (route) => {
    requests += 1;
    if (requests === 2) return route.fulfill({ json: {
      playlist: {
        origin: { provider: "apple", id: "pl.slow", storefront: "us" }, title,
        entries: [{ source: "apple", id: "first", title: "Retrieved recording", availability: "listed" }],
      }, completion: "partial", continuation: { provider: "apple", offset: 1 },
    } });
    await stalled;
    await route.abort().catch(() => undefined);
  });
  const expireRequest = () => page.evaluate(() => window.dispatchEvent(new Event("expire-playlist-request")));
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  const input = page.getByLabel("Playlist URL");
  await input.pressSequentially(playlistUrl);
  const submit = page.getByRole("button", { name: "Import playlist", exact: true });
  const warning = "Playlist request timed out. Try again.";
  try {
    await submit.click();
    await expect.poll(() => requests).toBe(1);
    await expireRequest();
    await expect(page.getByText(warning)).toBeVisible();
    await expect(input).toHaveValue(playlistUrl);
    await expect(submit).toBeEnabled();

    await submit.click();
    await expect.poll(() => requests).toBe(3);
    await expireRequest();
    await expect(page.getByRole("heading", { name: "Partial import" })).toBeFocused();
    await expect(page.getByText(warning)).toBeVisible();
    await page.getByRole("link", { name: "Open library" }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByText("Retrieved recording", { exact: true })).toBeVisible();
    await expect(page.getByText(`Partial import. 1 entry retrieved. ${warning}`)).toBeVisible();
    expect(requests).toBe(3);
  } finally {
    finishStalledRequests?.();
  }
});

test("personal Apple Music import and refresh require consent and preserve prior metadata on denial", async ({ page, context, browserName }) => {
  const origin = "http://127.0.0.1:4188";
  const sdkUrl = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";
  const playlistUrl = "https://music.apple.com/us/playlist/p.fixture";
  const userToken = "fixture-apple-user-token";
  const first = { source: "apple", id: "a.one", title: "Library fixture recording", availability: "listed" };
  let available = false;
  let sdkLoads = 0;
  const batches: unknown[] = [];
  const fixturePlaylist = { title: "Personal fixture playlist", origin: { provider: "apple", id: "p.fixture", storefront: "us" } };
  await context.addCookies([{ name: "preview-fixture", value: "passed", url: origin, httpOnly: true }]);
  await context.route(/^https?:/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === sdkUrl) {
      sdkLoads += 1;
      return route.fulfill({ contentType: "application/javascript", body: `
        let attempts = 0;
        window.MusicKit = { async configure({ developerToken }) {
          if (developerToken !== "fixture-web-developer-token") throw new Error("Unexpected token");
          return { async authorize() {
            if (navigator.userActivation && !navigator.userActivation.isActive) throw new Error("No user gesture");
            attempts += 1;
            if (attempts === 1) return new Promise(resolve => {
              window.addEventListener("cancel-fixture-consent", () => resolve(undefined), { once: true });
            });
            return ${JSON.stringify(userToken)};
          } };
        } };
        document.dispatchEvent(new Event("musickitloaded"));
      ` });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/playlists/")) {
      expect(await request.headerValue("authorization")).toBe("Bearer fixture-clerk-session");
      if (browserName === "chromium") expect(await request.headerValue("cookie")).toContain("preview-fixture=passed");
    }
    if (url.pathname === "/api/playlists/apple/authorize") {
      expect(await request.headerValue("music-user-token")).toBeNull();
      return available
        ? route.fulfill({ json: { developerToken: "fixture-web-developer-token" } })
        : route.fulfill({ status: 503, json: { error: { code: "provider_not_configured" } } });
    }
    if (url.pathname === "/api/playlists/import") {
      expect(url.searchParams.get("include")).toBe("apple-artwork");
      expect(await request.headerValue("music-user-token")).toBe(userToken);
      const body = request.postDataJSON();
      expect(body.url).toBe(playlistUrl);
      expect(request.postData()).not.toContain(userToken);
      batches.push(body.continuation);
      if (batches.length === 1) {
        return route.fulfill({ json: {
          playlist: { ...fixturePlaylist, entries: [first] }, completion: "partial", continuation: { provider: "apple", offset: 1 },
        } });
      }
      if (batches.length === 3) return route.fulfill({ status: 403, json: { error: { code: "playlist_forbidden" } } });
      const entries = batches.length === 2 ? [first, { ...first, id: "a.missing", title: "Unavailable track", availability: "unavailable" }]
        : [{ ...first, title: "Refreshed recording" }];
      return route.fulfill({ json: { playlist: { ...fixturePlaylist, entries }, completion: "complete" } });
    }
    return route.continue();
  });

  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  const urlInput = page.getByLabel("Playlist URL");
  await urlInput.pressSequentially(playlistUrl);
  await expect(urlInput).toHaveValue(playlistUrl);
  const importPlaylist = page.getByRole("button", { name: "Import playlist", exact: true });
  await importPlaylist.click();
  await expect(page.getByText(/Personal Apple Music import requires/)).toBeVisible();
  expect(sdkLoads).toBe(0);

  available = true;
  await importPlaylist.click();
  const authorize = page.getByRole("button", { name: "Authorize Apple Music", exact: true });
  await expect(authorize).toBeEnabled();
  expect(batches).toEqual([]);
  await authorize.press("Enter");
  await expect(page.getByText("Waiting for Apple Music authorization…")).toBeVisible();
  await page.keyboard.press("Enter");
  await page.evaluate(() => window.dispatchEvent(new Event("cancel-fixture-consent")));
  await expect(page.getByText("Apple Music authorization was canceled.")).toBeVisible();
  await expect(authorize).toBeFocused();
  expect(batches).toEqual([]);
  await authorize.click();
  await page.getByRole("link", { name: "Open library" }).click();
  await expect(page.getByRole("heading", { name: fixturePlaylist.title })).toBeVisible();
  await expect(page.getByText(first.title, { exact: true })).toHaveCount(2);
  await expect(page.getByText("3 entries, 1 unavailable")).toBeVisible();
  expect(batches).toEqual([undefined, { provider: "apple", offset: 1 }]);

  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await authorize.click();
  await expect(page.getByText(/Your previous import is still in Library/)).toBeVisible();
  await expect(page.getByText(first.title, { exact: true })).toHaveCount(2);
  await authorize.click();
  await expect(page.getByText("Playlist refreshed.")).toBeVisible();
  await expect(page.getByText("Refreshed recording", { exact: true })).toBeVisible();
  expect(sdkLoads).toBe(1);
  expect(await page.evaluate(() => Object.values({ ...localStorage, ...sessionStorage }))).not.toContain(userToken);
});
