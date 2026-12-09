import { expect, test } from "@playwright/test";
import { youtubeReadScope } from "../../shared/playlists";

test("only plays an eligible YouTube video in its visible native player", async ({ page, context }) => {
  const origin = "http://127.0.0.1:4188";
  const playlistId = "PLpublicFixture1234";
  const eligible = { source: "youtube", id: "A1b2C3d4E5f", title: "Embeddable recording", availability: "listed", youtubeVideo: { embedAllowed: true } };
  const embed = `https://www.youtube-nocookie.com/embed/${eligible.id}`;
  let embedRequests = 0;
  await context.route(/^https?:/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === embed) {
      embedRequests += 1;
      expect(await request.headerValue("referer")).toBe(`${origin}/`);
      return route.fulfill({ contentType: "text/html", body: "<button>Play video</button>" });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/playlists/capabilities") {
      return route.fulfill({ json: { spotify: false, youtubePublic: true, youtubePrivate: false, appleCatalog: false, appleLibrary: false } });
    }
    if (url.pathname === "/api/playlists/import") return route.fulfill({ json: { completion: "complete", playlist: {
      title: "Video test playlist", origin: { provider: "youtube", id: playlistId }, entries: [
        eligible,
        { ...eligible, id: "A1b2C3d4E5g", title: "Blocked recording", youtubeVideo: { embedAllowed: false } },
        { ...eligible, id: "A1b2C3d4E5h", title: "Unknown recording", youtubeVideo: {} },
        { ...eligible, id: "A1b2C3d4E5i", title: "Future broadcast", youtubeVideo: { embedAllowed: true, broadcast: "upcoming" } },
        { ...eligible, id: "../bad", title: "Invalid video ID" },
        { ...eligible, id: "A1b2C3d4E5j", title: "Unavailable recording", availability: "unavailable" },
      ],
    } } });
    return route.continue();
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(`https://music.youtube.com/playlist?list=${playlistId}`);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
  const open = page.getByRole("button", { name: "Open YouTube player" });
  await expect(open).toHaveCount(1);
  await expect(page.getByRole("link", { name: /Open on YouTube\. Blocked recording/ })).toBeVisible();
  expect(embedRequests).toBe(0);
  await open.click();
  const dialog = page.getByRole("dialog", { name: "YouTube player" });
  const iframe = page.locator(".studio-youtube-player iframe");
  await expect(iframe).toHaveAttribute("src", embed);
  await expect(iframe).toBeInViewport({ ratio: 1 });
  const box = await iframe.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(200);
  expect(box?.height).toBeGreaterThanOrEqual(200);
  await expect(iframe.contentFrame().getByRole("button", { name: "Play video" })).toBeVisible();
  await expect(dialog.getByText(/Lyric sync is unavailable/)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open on YouTube (new tab)" })).toHaveAttribute("href", `https://www.youtube.com/watch?v=${eligible.id}`);
  await expect(page.locator("audio")).toHaveCount(0);
  await open.evaluate((button) => {
    const player = document.querySelector(".studio-youtube-player");
    if (!(player instanceof HTMLDialogElement) || !(button instanceof HTMLButtonElement)) throw new Error("YouTube player is missing");
    player.close();
    button.click();
  });
  await page.waitForFunction(() => document.querySelector(".studio-youtube-player")?.matches(":modal"));
  await expect(iframe).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(iframe).toHaveCount(0);
  await expect(open).toBeFocused();
  await open.press("Enter");
  await expect(iframe).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(iframe).toHaveCount(0);
  await expect(open).toBeFocused();
});

test("private YouTube playlists use a fresh consent code and preserve metadata when refresh is denied", async ({ page, context }) => {
  const origin = "http://127.0.0.1:4188";
  const playlistId = "PLprivateFixture1234";
  const playlistUrl = `https://music.youtube.com/playlist?list=${playlistId}`;
  const code = "4/fixture-youtube-code";
  const saved = { title: "Private playlist fixture", origin: { provider: "youtube", id: playlistId } };
  const entry = { source: "youtube", id: "A1b2C3d4E5f", title: "Fixture recording", availability: "listed" };
  const next = { provider: "youtube", cursor: "a".repeat(43) };
  let calls = 0;
  let scriptLoads = 0;
  let finishRefresh: (() => void) | undefined;
  const pendingRefresh = new Promise<void>((resolve) => { finishRefresh = resolve; });
  await context.route(/^https?:/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === "https://accounts.google.com/gsi/client") {
      scriptLoads += 1;
      return route.fulfill({ contentType: "application/javascript", body: `
        let attempts = 0;
        window.google = { accounts: { oauth2: {
          initCodeClient({ scope, include_granted_scopes, ux_mode, callback, error_callback }) {
            if (scope !== ${JSON.stringify(youtubeReadScope)} || include_granted_scopes || ux_mode !== "popup") {
              throw new Error("Unexpected Google permission request");
            }
            return { requestCode() {
              if (navigator.userActivation && !navigator.userActivation.isActive) throw new Error("No user gesture");
              attempts += 1;
              if (attempts === 1) window.addEventListener("cancel-fixture-consent",
                () => error_callback({ type: "popup_closed" }), { once: true });
              else callback({ code: ${JSON.stringify(code)} });
            } };
          }
        } } };
      ` });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/playlists/capabilities") {
      return route.fulfill({ json: { spotify: false, youtubePublic: false, youtubePrivate: true, appleCatalog: false, appleLibrary: false } });
    }
    if (url.pathname === "/api/playlists/youtube/authorize") {
      return route.fulfill({ json: { clientId: "fixture-youtube.apps.googleusercontent.com" } });
    }
    if (url.pathname === "/api/playlists/import") {
      calls += 1;
      expect(await request.headerValue("x-requested-with")).toBe("XmlHttpRequest");
      expect(await request.headerValue("authorization")).toBe("Bearer fixture-clerk-session");
      expect(request.postDataJSON()).toEqual(calls === 2 ? { url: playlistUrl, continuation: next }
        : { url: playlistUrl, youtubeGrant: { code } });
      if (calls === 1) return route.fulfill({ json: { playlist: { ...saved, entries: [entry] }, completion: "partial", continuation: next } });
      if (calls === 3) {
        await pendingRefresh;
        return route.fulfill({ status: 403, json: { error: { code: "playlist_forbidden" } } });
      }
      return route.fulfill({ json: { playlist: { ...saved, entries: [entry] }, completion: "complete" } });
    }
    return route.continue();
  });

  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(playlistUrl);
  await expect(page.getByText("Public YouTube import is unavailable in this session.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Import playlist", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Import a private YouTube playlist" }).click();
  const authorize = page.getByRole("button", { name: "Authorize YouTube", exact: true });
  await authorize.press("Enter");
  await expect(page.getByText("Waiting for YouTube authorization…")).toBeVisible();
  await page.keyboard.press("Enter");
  await page.evaluate(() => window.dispatchEvent(new Event("cancel-fixture-consent")));
  await expect(page.getByText("YouTube authorization was canceled.")).toBeVisible();
  await expect(authorize).toBeFocused();
  expect(calls).toBe(0);
  await authorize.click();
  await page.getByRole("link", { name: "Open library" }).click();
  await expect(page.getByRole("heading", { name: saved.title })).toBeVisible();
  await expect(page.getByText(entry.title, { exact: true })).toHaveCount(2);
  expect(calls).toBe(2);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  try {
    await authorize.press("Enter");
    await expect(page.getByText("Refreshing playlist…", { exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(authorize).toBeDisabled();
  } finally {
    finishRefresh?.();
  }
  await expect(page.getByText(/Your previous import is still in Library/)).toBeVisible();
  await expect(authorize).toBeFocused();
  await expect(page.getByText(entry.title, { exact: true })).toHaveCount(2);
  expect(calls).toBe(3);
  expect(scriptLoads).toBe(1);
  expect(await page.evaluate(() => Object.values({ ...localStorage, ...sessionStorage }))).not.toContain(code);
});
