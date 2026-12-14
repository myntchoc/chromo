import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { defaultPreferences } from "../../shared/contracts";
import { youtubeReadScope } from "../../shared/playlists";
import { neutralDirection } from "../../shared/typography";
import { ratio, type Rgb } from "../../src/visualizer/palette";

for (const profileKind of ["missing", "neutral", "resolved"] as const) {
  test(`reports the displayed album typeface with a ${profileKind} profile`, { tag: "@ci-single-viewport" }, async ({ page }) => {
    const id = "OLAK5uy_m5n8aTO9Pq_okaD4q_Ww5I2pvg2B3cTOA";
    const release = "the-marias.submarine.2024.youtube-music";
    const entries = [
      "AG_Yk-aPoPc", "-4sgxcdqCpQ", "_dDh0ebqp14", "Kp9g2_SoRHU", "5Y3rAfAafcQ", "MXxdiltmWOM", "thB6wpwJYEk",
      "_T6a7T9HSp0", "rsmtdQNStrc", "RXA6FvsVgc8", "oodQMZLjoBU", "Abumq7iWeWE", "E9pLQF6-ViM", "ZUDBd-md0VE",
    ].map((videoId, index) => ({ id: videoId, source: "youtube", availability: "listed",
      title: ["Ride", "Hamptons", "Echo"][index] ?? `Recording ${index + 1}`, youtubeVideo: { embedAllowed: true } }));
    await page.route("https://coverartarchive.org/**", (route) => route.abort());
    await page.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({ body: "" }));
    await page.route("https://www.youtube-nocookie.com/**", (route) => route.fulfill({ body: "" }));
    await page.route("**/api/playlists/capabilities", (route) => route.fulfill({ json: {
      spotify: false, youtubePublic: true, youtubePrivate: false, appleCatalog: false, appleLibrary: false,
    } }));
    await page.route("**/api/playlists/import", (route) => route.fulfill({ json: {
      completion: "complete", playlist: { title: "Album - Submarine", origin: { provider: "youtube", id }, entries },
    } }));
    const fontBytes = await readFile("node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2");
    const hash = createHash("sha256").update(fontBytes).digest("hex");
    const catalogFace = { id: "fixture.regular", family: "DM Sans", variant: "Regular", classification: "sans", scripts: ["Latn"] };
    const face = { ...catalogFace, hash, notice: "a".repeat(64), weight: 400, italic: false, axes: [],
      coverage: [[32, 126]], languages: ["en"] };
    await page.route("**/api/typography/catalog?*", (route) => {
      const query = new URL(route.request().url()).searchParams.get("q");
      return route.fulfill({ json: { fonts: query === "DM Sans" ? [catalogFace] : [] } });
    });
    await page.route("**/api/typography/font?id=fixture.regular", (route) => route.fulfill({ json: { font: face } }));
    await page.route(`**/api/typography/asset?hash=${hash}`, (route) =>
      route.fulfill({ body: fontBytes, contentType: "font/woff2" }));
    await page.route("**/api/typography/profile?*", (route) => route.fulfill({ json: {
      profile: profileKind === "missing" ? null : {
        id: "submarine-fixture", schemaVersion: 1, status: "resolved", resolverVersion: "fixture",
        resolvedAt: "2026-12-11T00:00:00Z", catalogVersion: null, modelVersion: null,
        edition: { key: release, title: "Submarine", artist: "The Marías", edition: "Original", artworkHash: null,
          references: [{ provider: "youtube", id }], evidence: "Browser fixture." },
        direction: neutralDirection, recognition: null, roles: { "album-title": profileKind === "neutral"
          ? { method: "neutral-fallback", alternatives: [] }
          : { method: "verified-original", alternatives: [catalogFace], font: face },
        },
      },
    } }));
    let overrideVersion = 0;
    let releasePreferences = () => {};
    const preferencesReady = new Promise<void>((resolve) => { releasePreferences = resolve; });
    const overrideWrites: { release: string; role: string; value: unknown }[] = [];
    await page.route("**/api/typography/override*", async (route) => {
      if (route.request().method() !== "PATCH") {
        if (profileKind === "neutral") await preferencesReady;
        const releases = new URL(route.request().url()).searchParams.getAll("release");
        const empty = { version: overrideVersion, value: null };
        return route.fulfill({ json: releases.length === 1 ? empty : { overrides: releases.map((release) => ({ release, ...empty })) } });
      }
      expect(route.request().headers().authorization).toBe("Bearer fixture-clerk-session");
      const write = route.request().postDataJSON();
      overrideWrites.push(write);
      return route.fulfill({ json: { version: ++overrideVersion, value: write.value } });
    });

    await page.goto("http://127.0.0.1:4188/tests/browser/fixtures/playlist-import.html");
    await page.getByLabel("Playlist URL").pressSequentially(`https://music.youtube.com/playlist?list=${id}`);
    await page.getByRole("button", { name: "Import playlist", exact: true }).click();
    await page.getByRole("link", { name: "Open library" }).click();
    await page.getByRole("link", { name: "Play Ride, entry 1" }).click();
    await page.getByRole("button", { name: "Album typography", exact: true }).click();
    const inspector = page.getByRole("region", { name: "Album typography" });
    const title = page.locator(".demo-stage-heading").getByText("Submarine", { exact: true });
    const sample = inspector.locator(".album-typography-preview").getByText("Submarine", { exact: true });
    const website = inspector.getByRole("link", { name: "Artist’s album website heading" });

    if (profileKind === "resolved") {
      const serverFamily = new RegExp(`Chromo-${hash}`);
      await expect(title).toHaveCSS("font-family", serverFamily);
      await expect(page.getByRole("heading", { name: "Ride", exact: true }).locator("span")).toHaveCSS("font-family", serverFamily);
      await expect(sample).toHaveCSS("font-family", serverFamily);
      await expect(inspector.getByText("Verified original · DM Sans Regular", { exact: true })).toBeVisible();
      await expect(website).toHaveCount(0);
      await inspector.getByRole("button", { name: "Customize album typography" }).click();
      const recommendation = inspector.getByRole("button", { name: /DM Sans · Regular.*Recommended/ });
      await expect(recommendation.locator(".album-typography-title")).toHaveCSS("font-family", serverFamily);
      return;
    }

    await expect(title).toHaveCSS("font-family", /Oxanium/);
    await expect(sample).toHaveCSS("font-family", /Oxanium/);
    await expect(inspector.getByText("Reviewed display typeface · Oxanium", { exact: true })).toBeVisible();
    await expect(website).toHaveAttribute("href", "https://www.themarias.us/submarine-2");
    await expect(inspector.getByRole("link", { name: "Font license" })).toHaveAttribute("href", "/licenses/oxanium.txt");
    expect(await page.evaluate(async () => (await document.fonts.load("400 16px Oxanium", "Submarine")).length)).toBe(1);
    const customize = inspector.getByRole("button", { name: "Customize album typography" });
    if (profileKind === "missing") {
      await expect(customize).toBeVisible();
      return;
    }
    await expect(customize).toBeDisabled();
    releasePreferences();
    await customize.click();
    await inspector.getByLabel("Material").selectOption("chrome");
    await inspector.getByRole("button", { name: "Save typography", exact: true }).click();
    await expect(inspector.getByText("Manually selected · DM Sans", { exact: true })).toBeVisible();
    await expect(website).toHaveCount(0);
    await expect(title).not.toHaveCSS("font-family", /Oxanium/);
    await customize.click();
    await inspector.getByRole("button", { name: "Clear this preference" }).click();
    await expect(website).toBeVisible();
    await expect(title).toHaveCSS("font-family", /Oxanium/);
    await expect(inspector.getByText("Reviewed display typeface for the track title · Oxanium", { exact: true })).toBeVisible();
    await expect(inspector.locator(".album-typography-preview").getByText("Ride", { exact: true })).toHaveCSS("font-family", /Oxanium/);

    const trackCustomize = inspector.getByRole("button", { name: "Customize track typography" });
    await trackCustomize.click();
    const trackEditor = inspector.getByRole("group", { name: "Track title typography" });
    await trackEditor.getByRole("searchbox").fill("DM Sans");
    await trackEditor.getByRole("button", { name: /DM Sans · Regular/ }).click();
    await trackEditor.getByRole("button", { name: "Save typography", exact: true }).click();
    await expect(trackEditor).toBeHidden();
    const nowPlaying = page.locator(".demo-now-playing");
    const trackHeading = nowPlaying.getByRole("heading", { name: "Ride" }).locator(".album-typography-title");
    await expect(trackHeading).toHaveCSS("font-family", new RegExp(hash));
    await expect(title).toHaveCSS("font-family", /Oxanium/);

    await inspector.getByRole("button", { name: "Customize artist typography" }).click();
    const artistEditor = inspector.getByRole("group", { name: "Artist name typography" });
    await artistEditor.getByLabel("Material").selectOption("metal");
    await artistEditor.getByRole("button", { name: "Save typography", exact: true }).click();
    await expect(artistEditor).toBeHidden();
    await expect(nowPlaying.getByText("The Marías", { exact: true })).toHaveAttribute("data-material", "metal");
    await expect(trackHeading).toHaveCSS("font-family", new RegExp(hash));
    expect(overrideWrites.slice(-2)).toEqual([
      { release, role: "track-title", value: { fontId: "fixture.regular" } },
      { release, role: "artist-name", value: { material: "metal" } },
    ]);
  });
}

for (const renewedSessionWorks of [true, false]) {
  test(`playlist import refreshes a rejected session once when renewal ${renewedSessionWorks ? "works" : "fails"}`, { tag: "@ci-single-viewport" }, async ({ page }) => {
    const origin = "http://127.0.0.1:4188";
    const id = "PL0123456789_abcdef";
    const url = `https://www.youtube.com/playlist?list=${id}`;
    const authorization: (string | null)[] = [];
    await page.route("**/api/playlists/capabilities", (route) => route.fulfill({ json: {
      spotify: false, youtubePublic: true, youtubePrivate: false, appleCatalog: false, appleLibrary: false,
    } }));
    await page.route("**/api/playlists/import", async (route) => {
      const token = await route.request().headerValue("authorization");
      authorization.push(token);
      expect(route.request().postDataJSON()).toEqual({ url });
      return token === "Bearer fixture-renewed-session" && renewedSessionWorks
        ? route.fulfill({ json: { completion: "complete", playlist: {
          title: "Official recordings", origin: { provider: "youtube", id }, entries: [],
        } } })
        : route.fulfill({ status: 401, json: { error: { code: "authentication_required" } } });
    });
    await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
    const playlistUrl = page.getByLabel("Playlist URL");
    await playlistUrl.pressSequentially(url);
    await expect(playlistUrl).toHaveValue(url);
    await page.getByRole("button", { name: "Import playlist", exact: true }).click();
    if (renewedSessionWorks) await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
    else await expect(page.getByText("Your Chromo session expired. Sign in again to import.")).toBeVisible();
    expect(authorization).toEqual(["Bearer fixture-clerk-session", "Bearer fixture-renewed-session"]);
  });
}

const albumPlaylistId = "OLAK5uy_m5n8aTO9Pq_okaD4q_Ww5I2pvg2B3cTOA";
const mixedPlaylistId = "PL-fixture-mixed-albums";

async function mockNativePlayer(context: BrowserContext, playlistId: string, sharedCover = false) {
  const origin = "http://127.0.0.1:4188";
  const secondVideo = "A1b2C3d4E5m";
  const eligible = { source: "youtube", id: "A1b2C3d4E5f", title: "Embeddable recording", channel: "Fixture artist - Topic",
    durationMs: 225_000, availability: "listed", youtubeVideo: { embedAllowed: true } };
  const embed = `https://www.youtube-nocookie.com/embed/${eligible.id}`;
  const requests = { embeds: 0, covers: 0 };
  const typographyLookups: string[] = [];
  const cover = await readFile(new URL("./fixtures/typography-wordmark.png", import.meta.url));
  const coverHash = createHash("sha256").update(cover).digest("hex");
  await context.route(/^https?:/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === "https://www.youtube.com/iframe_api") {
      return route.fulfill({ contentType: "application/javascript", body: `
        window.YT = { Player: class {
          constructor(frame, { events }) {
            this.frame = frame;
            this.position = 1;
            this.state = -1;
            this.setState = (state) => {
              this.state = state;
              events.onStateChange({ data: state });
            };
            this.end = () => this.setState(0);
            this.fail = () => {
              this.state = -1;
              events.onError({ data: 5 });
            };
            this.pauseVideo = () => this.setState(2);
            window.addEventListener("fixture-ended", this.end);
            window.addEventListener("fixture-failed", this.fail);
            this.playVideo = () => {
              document.documentElement.dataset.fixturePlaying = "true";
              this.setState(1);
            };
            window.addEventListener("fixture-playing", this.playVideo);
            queueMicrotask(events.onReady);
          }
          getCurrentTime() {
            document.documentElement.dataset.fixtureClock = this.frame.title;
            return this.position;
          }
          getDuration() { return 185 }
          seekTo(position) {
            this.position = position;
            document.documentElement.dataset.fixtureResumed = String(position);
          }
          getPlayerState() { return this.state }
          destroy() {
            window.removeEventListener("fixture-ended", this.end);
            window.removeEventListener("fixture-failed", this.fail);
            window.removeEventListener("fixture-playing", this.playVideo);
          }
        } };
        window.onYouTubeIframeAPIReady?.();
      ` });
    }
    if (url.origin === "https://www.youtube-nocookie.com") {
      requests.embeds += 1;
      expect(url.searchParams.get("enablejsapi")).toBe("1");
      expect(await request.headerValue("referer")).toBe(`${origin}/`);
      return route.fulfill({ contentType: "text/html", body: "<button>Play video</button>" });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/typography/profile") {
      const lookup = url.searchParams.get("id") ?? "";
      typographyLookups.push(lookup);
      return route.fulfill({ json: { profile: lookup === albumPlaylistId || lookup === secondVideo || (sharedCover && lookup === eligible.id) ? {
        id: "fixture-profile", schemaVersion: 1, status: "resolved", resolverVersion: "fixture",
        resolvedAt: "2026-12-11T00:00:00Z", catalogVersion: null, modelVersion: null,
        edition: { key: "fixture.youtube-release", title: lookup === secondVideo ? "Reviewed next album" : "Reviewed edition",
          artist: "Fixture artist", edition: "Original", artworkHash: null, references: [{ provider: "youtube", id: lookup }], evidence: "Browser fixture." },
        direction: neutralDirection, recognition: null, roles: {},
        cover: { hash: coverHash, source: "https://example.com/approved", rightsHolder: "Fixture creator", license: "Fixture license" },
      } : null } });
    }
    if (url.pathname === "/api/typography/asset" && url.searchParams.get("hash") === coverHash) {
      requests.covers += 1;
      return route.fulfill({ body: cover, contentType: "image/png" });
    }
    if (url.pathname === "/api/playlists/capabilities") {
      return route.fulfill({ json: { spotify: false, youtubePublic: true, youtubePrivate: false, appleCatalog: false, appleLibrary: false } });
    }
    if (url.pathname === "/api/playlists/import") return route.fulfill({ json: { completion: "complete", playlist: {
      title: "Album - Video test playlist", origin: { provider: "youtube", id: playlistId }, entries: [
        eligible,
        { ...eligible, id: secondVideo, title: "Second recording", channel: "Official channel" },
        { ...eligible, id: "A1b2C3d4E5g", title: "Blocked recording", youtubeVideo: { embedAllowed: false } },
        { ...eligible, id: "A1b2C3d4E5h", title: "Unknown recording", youtubeVideo: {} },
        { ...eligible, id: "A1b2C3d4E5i", title: "Future broadcast", youtubeVideo: { embedAllowed: true, broadcast: "upcoming" } },
        { ...eligible, id: "../bad", title: "Invalid video ID" },
        { ...eligible, id: "A1b2C3d4E5j", title: "Unavailable recording", availability: "unavailable" },
      ],
    } } });
    return route.continue();
  });
  return { origin, eligible, embed, secondVideo, requests, typographyLookups };
}

test("only plays an eligible YouTube video in its visible native player", async ({ page, context }) => {
  const playlistId = albumPlaylistId;
  const { origin, eligible, embed, secondVideo, requests, typographyLookups } = await mockNativePlayer(context, playlistId);
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(`https://music.youtube.com/playlist?list=${playlistId}`);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
  const open = page.getByRole("link", { name: "Play Embeddable recording, entry 1" });
  await expect(page.getByRole("link", { name: /^Play .*entry / })).toHaveCount(2);
  await expect(page.getByRole("link", { name: /Open on YouTube\. Blocked recording/ })).toBeVisible();
  expect(requests.embeds).toBe(0);
  await open.click();
  const player = page.getByRole("region", { name: "Embeddable recording" });
  const iframe = player.locator(".studio-youtube-video iframe");
  await expect(page).toHaveURL(/\/player\?youtube=0/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(iframe).toHaveAttribute("src", new RegExp(embed));
  await expect(iframe).toBeInViewport({ ratio: 0.51 });
  const box = await iframe.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(200);
  expect(box?.height).toBeGreaterThanOrEqual(200);
  await expect(iframe.contentFrame().getByRole("button", { name: "Play video" })).toBeVisible();
  const frameAndDock = await iframe.evaluate((frame) => {
    const frameBox = frame.getBoundingClientRect();
    const controls = frame.closest(".chromo-stage")?.querySelector(".demo-controls")?.getBoundingClientRect();
    return { frameBottom: frameBox.bottom, dockTop: controls?.top };
  });
  expect(frameAndDock.dockTop).toBeGreaterThanOrEqual(frameAndDock.frameBottom);
  await expect(player.getByRole("heading", { name: "Lyrics unavailable", exact: true })).toBeVisible();
  await expect(player.locator(".demo-lyric-column")).toHaveCSS("background-image", "none");
  await expect(player.getByRole("button", { name: "Look up synced lyrics" })).toHaveCount(0);
  await expect(player.getByRole("link", { name: "Open on YouTube (new tab)" })).toHaveAttribute("href", `https://www.youtube.com/watch?v=${eligible.id}`);
  await expect(page.locator("audio")).toHaveCount(0);
  await expect(player.getByText("Reviewed edition", { exact: true })).toBeVisible();
  const albumCover = player.locator('.demo-sleeve[data-artwork-palette] .demo-cover img');
  await expect(albumCover).toBeVisible();
  const largeWindow = await page.evaluate(() => matchMedia("(min-width: 60.01rem) and (min-height: 45.01rem)").matches);
  const coverBox = await albumCover.boundingBox();
  expect(coverBox?.width).toBeGreaterThanOrEqual(largeWindow ? 200 : 48);
  await expect(player.getByRole("link", { name: "Cover art by Fixture creator" })).toBeVisible();
  await expect(iframe).toBeInViewport({ ratio: 0.51 });
  const timeline = player.getByRole("slider", { name: "Playback position" });
  await expect(timeline).toHaveAttribute("aria-valuetext", "0:01 of 3:05");
  await player.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(player.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
  await timeline.press("Home");
  await expect(timeline).toHaveAttribute("aria-valuetext", "0:00 of 3:05");
  await player.getByRole("button", { name: "Play", exact: true }).click();
  await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeEnabled();
  await player.getByRole("button", { name: "Enter fullscreen", exact: true }).click();
  await expect(page.locator(".studio-playback")).toHaveAttribute("data-stage-fullscreen", /native|viewport/);
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-ended")));
  await expect(page).toHaveURL(/\/player\?youtube=1/);
  await expect(page.getByRole("heading", { name: "Second recording" })).toBeVisible();
  await expect(page.locator(".studio-playback")).toHaveAttribute("data-stage-fullscreen", /native|viewport/);
  await expect(page.locator(".studio-youtube-video iframe")).toBeVisible();
  await page.getByRole("button", { name: "Exit fullscreen", exact: true }).click();
  await expect(page.locator(".demo-now-playing").getByText("Fixture artist", { exact: true })).toBeVisible();
  await expect(page.getByText("Reviewed edition", { exact: true })).toBeVisible();
  expect(typographyLookups).toEqual([playlistId]);
  expect(requests.covers).toBe(1);
  await expect(page.locator("html")).toHaveAttribute("data-fixture-clock", "Second recording");
  await expect(page.getByRole("button", { name: "Next playlist track" })).toHaveCount(0);
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page.locator(".studio-playback")).toHaveAttribute("data-mini", "true");
  const retainedIframe = page.locator(".studio-youtube-video iframe");
  await expect(retainedIframe).toBeInViewport();
  await expect(retainedIframe).toHaveAttribute("src", new RegExp(secondVideo));
  await expect(open).toBeVisible();
  const requestsBeforeReopen = requests.embeds;
  await page.getByRole("link", { name: "Open now playing" }).click();
  await expect(page.getByRole("heading", { name: "Second recording" })).toBeVisible();
  expect(requests.embeds).toBe(requestsBeforeReopen);
  await expect(page.locator('.demo-sleeve[data-artwork-palette] .demo-cover img')).toBeVisible();
});

test("retrying a failed YouTube player advances to the next album only after playback", async ({ page, context }) => {
  const playlistId = mixedPlaylistId;
  const { origin, secondVideo, requests, typographyLookups } = await mockNativePlayer(context, playlistId);
  const open = page.getByRole("link", { name: "Play Embeddable recording, entry 1" });
  const player = page.getByRole("region", { name: "Embeddable recording" });
  const albumCover = player.locator('.demo-sleeve[data-artwork-palette] .demo-cover img');
  const timeline = player.getByRole("slider", { name: "Playback position" });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(`https://www.youtube.com/playlist?list=${playlistId}`);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
  await open.click();
  await expect.poll(() => requests.covers).toBe(1);
  await expect(page.locator("html")).toHaveAttribute("data-fixture-clock", "Embeddable recording");
  await expect(albumCover).toHaveCount(0);
  await expect(page.getByText("Reviewed next album", { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-failed")));
  await expect(page.getByRole("button", { name: "Retry player connection" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-ended")));
  await expect(page.getByRole("heading", { name: "Embeddable recording" })).toBeVisible();
  await expect(page.getByText("Reviewed next album", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Retry player connection" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-playing")));
  await expect(timeline).toHaveAttribute("aria-valuetext", "0:01 of 3:05");
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-ended")));
  await expect(page.getByRole("heading", { name: "Second recording" })).toBeVisible();
  await expect(page.getByText("Reviewed next album", { exact: true })).toBeVisible();
  await expect(page.locator('.demo-sleeve[data-artwork-palette] .demo-cover img')).toBeVisible();
  expect(requests.covers).toBe(1);
  expect(typographyLookups.filter((id) => id === secondVideo)).toHaveLength(1);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Recording unavailable" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open library" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Import playlist again" })).toHaveAttribute("href", "/import");
});

test("YouTube recordings with a shared cover reuse the artwork and surface", async ({ page, context }) => {
  const playlistId = mixedPlaylistId;
  const { origin, requests } = await mockNativePlayer(context, playlistId, true);
  const open = page.getByRole("link", { name: "Play Embeddable recording, entry 1" });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(`https://music.youtube.com/playlist?list=${playlistId}`);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
  await open.click();
  const artworkSleeve = page.locator(".demo-sleeve[data-artwork-palette]");
  const activeCover = artworkSleeve.locator(".demo-cover img");
  await expect(activeCover).toBeVisible();
  const surface = await artworkSleeve.evaluate((sleeve) =>
    getComputedStyle(sleeve).backgroundColor);
  await page.getByRole("button", { name: "Next playlist track" }).click();
  await expect(page.getByRole("heading", { name: "Second recording" })).toBeVisible();
  await expect(activeCover).toBeVisible();
  await expect(artworkSleeve).toHaveCSS("background-color", surface);
  expect(requests.covers).toBe(1);
});


test("the shared lyric stage follows drop dead and keeps the native player visible", async ({ page, context }) => {
  const origin = "http://127.0.0.1:4188";
  const playlistId = "OLAK5uy_kR0kJaYefJVo2FW9_EEqdAexfYuwiWw4A";
  const album = "you seem pretty sad for a girl so in love";
  const videoId = "y_KdWNd7O88";
  const plainVideo = "A1b2C3d4E5m";
  const plainTitle = "Untimed recording";
  let lookups = 0;
  let plainLookups = 0;
  let allowed = false;
  let sdkRequests = 0;
  let embeds = 0;
  let releaseOldLookup = () => {};
  const delayedLookup = new Promise<void>((resolve) => { releaseOldLookup = resolve; });
  const requestedReadingFonts: string[] = [];
  const requestedProfiles: string[] = [];
  await page.clock.install();

  await context.route(/^https?:/, async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "https://www.youtube-nocookie.com" &&
        [videoId, plainVideo].some((id) => url.pathname === `/embed/${id}`)) {
      embeds += 1;
      expect(url.searchParams.get("enablejsapi")).toBe("1");
      expect(url.searchParams.get("origin")).toBe(origin);
      return route.fulfill({ contentType: "text/html", body: "<p>Fixture YouTube player</p>" });
    }
    if (url.href === "https://www.youtube.com/iframe_api") {
      if (++sdkRequests <= 2) return route.abort();
      return route.fulfill({
        contentType: "application/javascript", body: `
          let time = 0;
          let state = 1;
          let connections = 0;
          const updateTime = (event) => {
            time = typeof event.detail === "number" ? event.detail : event.detail.time;
            state = typeof event.detail === "number" ? 1 : event.detail.state;
          };
          window.YT = { Player: class {
            playVideo() {}
            pauseVideo() {}
            seekTo(seconds) {
              const fixture = document.documentElement.dataset;
              fixture.youtubeSeek = [fixture.youtubeSeek, seconds].filter((value) => value !== undefined).join(",");
            }
            constructor(frame, { events }) {
              if (!["drop dead", ${JSON.stringify(plainTitle)}].includes(frame.title)) throw new Error("Wrong recording");
              window.addEventListener("fixture-video-time", updateTime);
              this.frame = frame;
              this.fail = (event) => { state = -1; events.onError({ data: event.detail ?? 5 }); };
              window.addEventListener("fixture-clock-error", this.fail);
              if (++connections > 1) queueMicrotask(events.onReady);
              window.dispatchEvent(new Event("fixture-clock-created"));
            }
            getCurrentTime() { return time; }
            getDuration() { return 225; }
            getPlayerState() { return state; }
            destroy() {
              this.frame.remove();
              window.removeEventListener("fixture-video-time", updateTime);
              window.removeEventListener("fixture-clock-error", this.fail);
            }
          } };
          window.onYouTubeIframeAPIReady();
        `,
      });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/preferences") return route.fulfill({
      json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null },
    });
    if (url.pathname === "/api/playlists/capabilities") return route.fulfill({
      json: { spotify: false, youtubePublic: true, youtubePrivate: false, appleCatalog: false, appleLibrary: false },
    });
    if (url.pathname === "/api/playlists/import") return route.fulfill({ json: { completion: "complete", playlist: {
      title: album, origin: { provider: "youtube", id: playlistId }, entries: [{
        source: "youtube", id: videoId, title: "drop dead", channel: "Olivia Rodrigo - Topic", durationMs: 225_000,
        availability: "listed", youtubeVideo: { embedAllowed: true },
      }, {
        source: "youtube", id: plainVideo, title: plainTitle, channel: "Olivia Rodrigo - Topic", durationMs: 225_000,
        availability: "listed", youtubeVideo: { embedAllowed: true },
      }],
    } } });
    if (url.pathname === "/api/lyrics/capabilities") {
      expect(url.searchParams.get("source")).toBe("youtube");
      return route.fulfill({ json: { lrclib: allowed, unison: false } });
    }
    if (url.pathname === "/api/lyrics/lookup") {
      expect(url.searchParams.get("source")).toBe("youtube");
      expect(await route.request().headerValue("authorization")).toBe("Bearer fixture-clerk-session");
      const { title } = route.request().postDataJSON();
      expect(route.request().postDataJSON()).toEqual({ title, artist: "Olivia Rodrigo", album, durationMs: 225_000 });
      if (title === plainTitle) {
        if (++plainLookups === 1) return route.fulfill({ status: 429, headers: { "Retry-After": "1" },
          json: { kind: "rate_limited", retryAfterSeconds: 1 } });
        return route.fulfill({ json: { kind: "match", id: 2, lyrics: {
          kind: "plain", lines: [{ id: "plain-verse", text: "Untimed test verse" }],
        } } });
      }
      expect(title).toBe("drop dead");
      lookups += 1;
      if (lookups > 1) await delayedLookup;
      return route.fulfill({ json: { kind: "match", id: 1, lyrics: { kind: "timed", lines: [
        { kind: "line", id: "earlier", startMs: 1500, text: "Earlier test cue" },
        { kind: "words", id: "later", startMs: 7000, words: [
          { startMs: 7000, text: "Later " }, { startMs: 7800, text: "test cue" },
        ] },
      ], untimedTranscript: [
        { id: "verse-1", text: "Earlier test cue" },
        { id: "verse-2", text: "Untimed verse" },
        { id: "verse-3", text: "Later test cue" },
      ], untimedAnnotations: [{
        id: "translation-1", text: "清晨的陽光", language: "zh-Hant-TW", lane: { kind: "translation", id: "zh-translation" },
      }] } } });
    }
    if (url.pathname === "/api/typography/profile") {
      requestedProfiles.push(url.searchParams.get("id") ?? "");
      return route.fulfill({ json: { profile: null } });
    }
    if (url.pathname === "/api/typography/font") {
      const id = url.searchParams.get("id");
      if (id) requestedReadingFonts.push(id);
      return route.fulfill({ status: 404 });
    }
    return route.continue();
  });

  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(`https://music.youtube.com/playlist?list=${playlistId}`);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
  const open = page.getByRole("link", { name: /^Play .*entry 1$/ });
  const capability = page.waitForResponse((response) => response.url().includes("/api/lyrics/capabilities?source=youtube"));
  await open.click();
  await capability;
  await expect(page.getByRole("button", { name: "Look up synced lyrics" })).toHaveCount(0);
  await expect(page.frameLocator('iframe[title="drop dead"]').getByText("Fixture YouTube player")).toBeVisible();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(open).toBeVisible();
  allowed = true;
  const firstLookup = page.waitForResponse((response) => response.url().includes("/api/lyrics/lookup?source=youtube"));
  await open.click();
  await firstLookup;
  expect(lookups).toBe(1);

  const lyrics = page.getByRole("region", { name: "Synced lyrics" });
  const current = lyrics.locator(".lyric-active");
  const iframe = page.locator('iframe[title="drop dead"]');
  const transcript = page.getByText("Read lyrics", { exact: true });
  const offset = page.getByRole("slider", { name: "Track timing offset" });
  const movePlayer = (seconds: number) => page.evaluate((time) => {
    window.dispatchEvent(new CustomEvent("fixture-video-time", { detail: time }));
  }, seconds);
  const retry = page.getByRole("button", { name: "Retry player connection" });
  await expect(retry).toBeVisible();
  const created = page.evaluate(() => new Promise<void>((resolve) => {
    window.addEventListener("fixture-clock-created", () => resolve(), { once: true });
  }));
  await retry.click();
  await created;
  await page.clock.fastForward(12_000);
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(lyrics).toBeVisible();
  const recoveredEmbeds = embeds;
  await expect(current).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "drop dead", exact: true })).toBeVisible();
  await iframe.scrollIntoViewIfNeeded();
  await expect(iframe).toBeInViewport({ ratio: 0.51 });
  await movePlayer(2);
  await expect(current).toHaveText("Earlier test cue");
  await expect(current).toBeVisible();
  await expect(lyrics.locator(".lyric-flow-strip").getByText("Later test cue", { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-video-time", { detail: { time: 2, state: 2 } })));
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  const timeline = page.getByRole("slider", { name: "Playback position" });
  await timeline.press("Home");
  await page.clock.runFor(120);
  await expect(timeline).toHaveValue("0");
  await expect(page.locator("html")).toHaveAttribute("data-youtube-seek", "0");
  await expect(current).toHaveText("Earlier test cue");
  for (const pendingState of [2, 3]) {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-video-time", { detail: { time: 2, state: 2 } })));
    await expect(timeline).toBeEnabled();
    await timeline.press("Home");
    await expect(timeline).toHaveValue("0");
    await page.evaluate((state) => window.dispatchEvent(new CustomEvent("fixture-video-time", { detail: { time: 2, state } })), pendingState);
    await page.clock.fastForward(4100);
    await expect(timeline).toHaveValue("2");
    await expect(page.getByRole("status").filter({ hasText: "YouTube did not confirm the seek." })).toBeVisible();
    await expect(current).toHaveText("Earlier test cue");
  }
  const unconfirmed = page.getByRole("status").filter({ hasText: "YouTube did not confirm the seek." });
  const pauseAt = (time: number) => page.evaluate((position) => {
    window.dispatchEvent(new CustomEvent("fixture-video-time", { detail: { time: position, state: 2 } }));
  }, time);
  await pauseAt(2);
  await expect(timeline).toBeEnabled();
  await timeline.press("ArrowRight");
  await page.clock.runFor(120);
  await expect(timeline).toHaveValue("2.05");
  await pauseAt(2.05);
  await page.clock.runFor(120);
  await pauseAt(2.1);
  await expect(timeline).toHaveValue("2.1");
  await page.clock.fastForward(4100);
  await expect(unconfirmed).toBeHidden();

  for (const [sample, confirmed] of [[2.75, "2.75"], [Number.NaN, "2"]] as const) {
    await pauseAt(2);
    await expect(timeline).toHaveValue("2");
    await timeline.press("Home");
    await pauseAt(sample);
    await page.clock.runFor(120);
    await expect(timeline).toHaveValue("0");
    await page.clock.fastForward(4100);
    await expect(timeline).toHaveValue(confirmed);
    await expect(unconfirmed).toBeVisible();
  }
  await pauseAt(2);
  await expect(timeline).toHaveValue("2");
  await timeline.fill("8");
  await page.clock.fastForward(2200);
  await expect(timeline).toHaveValue("8");
  await timeline.press("End");
  await expect(timeline).toHaveValue("225");
  // The first seek arrives while the latest one is still pending.
  await pauseAt(8);
  await page.clock.fastForward(2700);
  await expect(timeline).toHaveValue("225");
  await expect(unconfirmed).toBeHidden();
  await page.clock.fastForward(1500);
  await expect(timeline).toHaveValue("8");
  await expect(unconfirmed).toBeVisible();

  // The two nearby targets straddle a lyric cue. An older result must keep its own meaning.
  for (const earlierTargets of [[6.8], [6.8, 8]]) {
    await pauseAt(2);
    await expect(timeline).toHaveValue("2");
    for (const target of earlierTargets) await timeline.fill(String(target));
    await timeline.fill("7.2");
    await pauseAt(6.8);
    await page.clock.runFor(120);
    await expect(timeline).toHaveValue("7.2");
    await expect(unconfirmed).toBeHidden();
    await page.clock.fastForward(4100);
    await expect(timeline).toHaveValue("6.8");
    await expect(unconfirmed).toBeVisible();
  }

  await pauseAt(2);
  await expect(timeline).toHaveValue("2");
  await timeline.fill("6.8");
  await timeline.fill("7.2");
  await pauseAt(7.2);
  await page.clock.runFor(120);
  await pauseAt(7.25);
  await expect(timeline).toHaveValue("7.25");
  await page.clock.fastForward(4100);
  await expect(unconfirmed).toBeHidden();

  await movePlayer(0);
  await expect(current).toHaveCount(0);
  await movePlayer(6);
  await expect(current).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "drop dead", exact: true })).toBeVisible();
  await movePlayer(8);
  await expect(current).toHaveText("Later test cue");
  await expect(current.locator("[data-active=true]")).toHaveText("test cue");
  await movePlayer(2);
  await expect(current).toHaveText("Earlier test cue");
  await offset.focus();
  await offset.press("End");
  await expect(offset).toHaveAttribute("aria-valuetext", "30000 milliseconds");
  await expect(current).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "drop dead", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reset offset" }).click();
  await expect(current).toHaveText("Earlier test cue");
  await transcript.click();
  await expect(page.locator(".demo-transcript").getByText("Later test cue")).toBeVisible();
  const translation = page.locator('.demo-transcript p[lang="zh-Hant-TW"]');
  await expect(translation).toHaveText("Translation清晨的陽光");
  await expect.poll(() => requestedReadingFonts).toEqual(["notosanstc.regular"]);
  await expect(translation).toHaveCSS("font-family", /system-ui.*Noto Sans/);
  await expect(iframe).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-clock-error")));
  await expect(retry).toBeVisible();
  await expect(lyrics).toHaveCount(0);
  await expect(page.locator(".demo-transcript").getByText("Later test cue")).toBeVisible();
  await retry.click();
  await movePlayer(8);
  await expect(current).toHaveText("Later test cue");
  expect(lookups).toBe(1);
  expect(requestedProfiles).toContain(playlistId);
  expect(requestedProfiles).toContain(videoId);
  expect(sdkRequests).toBe(3);
  expect(embeds).toBe(recoveredEmbeds);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-clock-error", { detail: 150 })));
  await expect(page.getByText(/YouTube does not allow this recording to play here/)).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(iframe).toHaveCount(0);
  await expect(page.locator(".studio-youtube-video")).toBeHidden();
  await expect(page.getByRole("link", { name: "Open on YouTube (new tab)" })).toBeVisible();
  await page.getByRole("button", { name: "Next playlist track" }).click();
  await expect(page.getByRole("heading", { name: plainTitle })).toBeVisible();
  await expect(page.getByText("Plain text", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Untimed lyrics" })).toHaveText("Untimed test verse");
  expect(plainLookups).toBe(2);
  await expect(offset).toHaveCount(0);
  await expect(transcript).toHaveCount(0);
  await expect(page.getByText("Later test cue", { exact: true })).toHaveCount(0);
  const oldLookup = (request: import("@playwright/test").Request) =>
    new URL(request.url()).pathname === "/api/lyrics/lookup" && request.postDataJSON()?.title === "drop dead";
  const started = page.waitForEvent("request", oldLookup);
  const aborted = page.waitForEvent("requestfailed", oldLookup);
  try {
    await page.getByRole("button", { name: "Previous playlist track" }).click();
    await started;
    await page.getByRole("button", { name: "Next playlist track" }).click();
    await aborted;
  } finally {
    releaseOldLookup();
  }
  await expect(page.getByRole("region", { name: "Untimed lyrics" })).toHaveText("Untimed test verse");
  await expect(page.getByText("Later test cue", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(lyrics).toHaveCount(0);
});

test("public YouTube lookup automatically upgrades line lyrics to word timing", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const fixture = "http://127.0.0.1:4188/tests/browser/fixtures/playlist-import.html";
  const playlistId = "OLAK5uy_kR0kJaYefJVo2FW9_EEqdAexfYuwiWw4A";
  await page.route("**/api/preferences?*", (route) => route.fulfill({
    json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null },
  }));
  await page.route("**/api/playlists/capabilities", (route) => route.fulfill({ json: {
    youtubePublic: true, youtubePrivate: false, spotify: false, appleCatalog: false, appleLibrary: false,
  } }));
  await page.route("**/api/playlists/import", (route) => route.fulfill({ json: { completion: "complete", playlist: {
    title: "Album - Fixture album", origin: { provider: "youtube", id: playlistId }, entries: [{
      source: "youtube", id: "A1b2C3d4E5f", title: "Fixture recording", channel: "Fixture artist - Topic",
      durationMs: 200_000, availability: "listed", youtubeVideo: { embedAllowed: true },
    }],
  } } }));
  await page.route("**/api/lyrics/capabilities?source=youtube", (route) => route.fulfill({
    json: { lrclib: true, unison: false, "lrc-red": true },
  }));
  await page.route("**/api/lyrics/lookup?source=youtube", (route) => route.fulfill({
    json: { kind: "match", id: 1, lyrics: {
      kind: "timed", lines: [{ kind: "line", id: "line", startMs: 1000, text: "Line only" }],
    } },
  }));
  let releaseWords = () => {};
  const wordResponse = new Promise<void>((resolve) => { releaseWords = resolve; });
  await page.route("**/api/lyrics/lookup?source=youtube&provider=lrc-red", async (route) => {
    await wordResponse;
    return route.fulfill({ json: { kind: "match", lyrics: { kind: "timed", lines: [
      { kind: "words", id: "words", startMs: 1000, words: [{ text: "Word ", startMs: 1000 }, { text: "timing", startMs: 1500 }] },
    ] } } });
  });
  await page.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({ body: "" }));
  await page.route("https://www.youtube-nocookie.com/**", (route) => route.fulfill({
    body: "<button>Play video</button>", contentType: "text/html",
  }));
  try {
    await page.goto(fixture);
    await page.getByLabel("Playlist URL").pressSequentially(`https://music.youtube.com/playlist?list=${playlistId}`);
    await page.getByRole("button", { name: "Import playlist", exact: true }).click();
    await page.getByRole("link", { name: "Open library" }).click();
    await page.getByRole("link", { name: /^Play .*entry 1$/ }).click();
    await expect(page.getByRole("link", { name: "Lyrics from LRCLIB" })).toBeVisible();
  } finally {
    releaseWords();
  }
  await expect(page.getByRole("link", { name: "Lyrics from lrc.red" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Lyrics from LRCLIB" })).toHaveCount(0);
});

test("public YouTube lookup waits for an account's saved LRCLIB opt-out", { tag: "@ci-single-viewport" }, async ({ page, context }) => {
  const origin = "http://127.0.0.1:4188";
  const playlistId = "OLAK5uy_lRMI-ecNLxZFTEbLvAGi3nYBOnR_RXP18";
  const videoId = "A1b2C3d4E5f";
  let lookups = 0;
  let releaseSettings = () => {};
  const pendingSettings = new Promise<void>((resolve) => { releaseSettings = resolve; });
  await context.route(/^https?:/, async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "https://www.youtube-nocookie.com") return route.fulfill({
      contentType: "text/html", body: "<button>Play video</button>",
    });
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/preferences") {
      await pendingSettings;
      return route.fulfill({
        json: { ...defaultPreferences, disabledLyricProviders: ["lrclib"], preferencesVersion: 1, updatedAt: null },
      });
    }
    if (url.pathname === "/api/playlists/capabilities") return route.fulfill({
      json: { spotify: false, youtubePublic: true, youtubePrivate: false, appleCatalog: false, appleLibrary: false },
    });
    if (url.pathname === "/api/playlists/import") return route.fulfill({ json: { completion: "complete", playlist: {
      title: "Album - Thing a Week Three", origin: { provider: "youtube", id: playlistId }, entries: [{
        source: "youtube", id: videoId, title: "Fixture recording", channel: "Fixture artist - Topic", durationMs: 225_000,
        availability: "listed", youtubeVideo: { embedAllowed: true },
      }],
    } } });
    if (url.pathname === "/api/lyrics/capabilities") return route.fulfill({ json: { lrclib: true, unison: false } });
    if (url.pathname === "/api/lyrics/lookup") {
      lookups += 1;
      return route.fulfill({ status: 503 });
    }
    return route.continue();
  });

  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(`https://music.youtube.com/playlist?list=${playlistId}`);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
  const capability = page.waitForResponse((response) => response.url().includes("/api/lyrics/capabilities?source=youtube"));
  await page.getByRole("link", { name: /^Play .*entry 1$/ }).click();
  await capability;
  await expect(page.frameLocator('iframe[title="Fixture recording"]').getByRole("button", { name: "Play video" })).toBeVisible();
  const retry = page.getByRole("button", { name: "Retry synced lyric lookup" });
  try {
    expect(lookups).toBe(0);
  } finally {
    const settings = page.waitForResponse((response) => response.url().includes("/api/preferences?view=studio"));
    releaseSettings();
    await settings;
  }
  await expect(retry).toHaveCount(0);
  expect(lookups).toBe(0);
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

test("starts Static with a generated theme and keeps it across Gemini Rights tracks", async ({ page }) => {
  const fixture = "http://127.0.0.1:4188/tests/browser/fixtures/playlist-import.html";
  const playlistId = "PL0123456789_abcdef";
  const albumPlaylistId = "OLAK5uy_k_FKSK_ztWrxLAieS2Q9m7Mkbw5UhclWw";
  const coverUrl = "https://yt3.googleusercontent.com/fixture-cover=w544-h544";
  const cover = await readFile(new URL("./fixtures/typography-wordmark.png", import.meta.url));
  let matchedCover = false;
  let mixedCover = false;
  const entries = [
    { id: "A1b2C3d4E50", title: "Static", artist: "Steve Lacy", album: "Gemini Rights" },
    { id: "A1b2C3d4E51", title: "Helmet", artist: "steve lacy", album: "gemini rights" },
    { id: "A1b2C3d4E52", title: "N Side", artist: "Steve Lacy", album: "Apollo XXI" },
    { id: "A1b2C3d4E53", title: "Unknown recording" },
  ].map((entry) => ({ ...entry, source: "youtube", availability: "listed", durationMs: 180_000, youtubeVideo: { embedAllowed: true } }));
  const officialEntries = entries.slice(0, 2).map(({ id, title, source, availability, durationMs, youtubeVideo }, index) => ({
    id, title, source, availability, durationMs, youtubeVideo,
    channel: index === 0 ? "Steve Lacy - Topic" : "Official channel",
  }));
  await page.route("**/api/playlists/capabilities", (route) => route.fulfill({ json: {
    spotify: false, youtubePublic: true, youtubePrivate: false, appleCatalog: false, appleLibrary: false,
  } }));
  await page.route("**/api/playlists/import", (route) => {
    const id = new URL(route.request().postDataJSON().url).searchParams.get("list");
    const official = id === albumPlaylistId;
    return route.fulfill({ json: { completion: "complete", playlist: {
      title: official ? "Album - Gemini Rights" : "Cold-start queue",
      origin: { provider: "youtube", id }, entries: official ? officialEntries : entries,
    } } });
  });
  await page.route("**/api/typography/profile?*", (route) => route.fulfill({ json: { profile: null } }));
  await page.route("**/api/playlists/open-artwork", (route) => {
    const input = route.request().postDataJSON();
    const copied = matchedCover && input === playlistId;
    const mixed = mixedCover && input?.playlistId === playlistId && input?.videoId === entries[2]?.id;
    return route.fulfill({ json: {
      artwork: copied || mixed ? {
        reference: { provider: "youtube", id: mixed ? "OLAK5uy_apolloFixture" : albumPlaylistId },
        title: mixed ? "Apollo XXI" : "Gemini Rights", artist: "Steve Lacy",
        source: `https://music.youtube.com/browse/${mixed ? "MPREapolloFixture" : "MPREfixture01"}`, url: coverUrl, license: null,
        sha1: createHash("sha1").update(cover).digest("hex"),
      } : null,
      videoIds: (mixed ? entries.slice(2, 3) : entries.slice(0, 2)).map(({ id }) => id),
      ...(copied && { artworkOnlyVideoIds: entries.slice(3).map(({ id }) => id) }),
    } });
  });
  await page.route(coverUrl, (route) => route.fulfill({
    body: cover, contentType: "image/png", headers: { "access-control-allow-origin": "*" },
  }));
  await page.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({ body: "" }));
  await page.route("https://www.youtube-nocookie.com/**", (route) => route.fulfill({ body: "<button>Play video</button>", contentType: "text/html" }));

  async function openStatic(id = playlistId) {
    await page.goto(fixture);
    await page.getByLabel("Playlist URL").pressSequentially(`https://music.youtube.com/playlist?list=${id}`);
    await page.getByRole("button", { name: "Import playlist", exact: true }).click();
    await page.getByRole("link", { name: "Open library" }).click();
    await page.getByRole("link", { name: "Play Static, entry 1" }).click();
    await expect(page.getByRole("heading", { name: "Static", exact: true })).toBeVisible();
  }
  const theme = () => page.getByRole("heading", { level: 1 }).evaluate((heading) => {
    const sleeve = heading.closest(".demo-sleeve");
    const shell = heading.closest(".chromo-demo");
    const controls = shell?.querySelector(".demo-controls");
    if (!sleeve || !shell || !controls) throw new Error("Incomplete listening view");
    const title = getComputedStyle(heading);
    return {
      background: getComputedStyle(shell).backgroundColor,
      sleeve: getComputedStyle(sleeve).backgroundColor,
      controls: getComputedStyle(controls).backgroundColor,
      text: title.color,
      font: title.fontFamily,
    };
  });
  await openStatic();
  await expect(page.getByText("Generated album theme", { exact: true })).toBeVisible();
  await expect(page.frameLocator('iframe[title="Static"]').getByRole("button", { name: "Play video" })).toBeVisible();
  await page.getByRole("button", { name: "Album typography" }).click();
  await expect(page.getByText("Palette generated from album metadata.", { exact: true })).toBeVisible();
  await expect(page.getByText("Neutral fallback for the track title · DM Sans", { exact: true })).toBeVisible();
  const gemini = await theme();
  expect(gemini.font).toContain("DM Sans");
  const rgb = (color: string): Rgb => {
    const [red = NaN, green = NaN, blue = NaN] = color.match(/\d+/g)?.map(Number) ?? [];
    return [red, green, blue];
  };
  expect(ratio(rgb(gemini.text), rgb(gemini.sleeve))).toBeGreaterThanOrEqual(4.5);

  const next = page.getByRole("button", { name: "Next playlist track" });
  await next.click();
  await expect(page.getByRole("heading", { name: "Helmet", exact: true })).toBeVisible();
  expect(await theme()).toEqual(gemini);
  await next.click();
  await expect(page.getByRole("heading", { name: "N Side", exact: true })).toBeVisible();
  expect((await theme()).sleeve).not.toBe(gemini.sleeve);
  expect((await theme()).font).toBe(gemini.font);
  await next.click();
  await expect(page.getByRole("heading", { name: "Unknown recording", exact: true })).toBeVisible();
  await expect(page.getByText("Generated recording theme", { exact: true })).toBeVisible();
  expect((await theme()).sleeve).not.toBe(gemini.sleeve);
  expect((await theme()).font).toBe(gemini.font);

  await openStatic();
  expect(await theme()).toEqual(gemini);

  await openStatic(albumPlaylistId);
  await expect(page.getByText("Gemini Rights", { exact: true })).toBeVisible();
  await expect(page.getByText("Generated album theme", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Album typography" }).click();
  await expect(page.getByText("Palette generated from the YouTube album link.", { exact: true })).toBeVisible();
  const officialGemini = await theme();
  await next.click();
  await expect(page.getByRole("heading", { name: "Helmet", exact: true })).toBeVisible();
  await expect(page.getByText("Generated album theme", { exact: true })).toBeVisible();
  expect(await theme()).toEqual(officialGemini);

  matchedCover = true;
  await openStatic();
  await expect(page.getByRole("link", { name: "Cover from YouTube Music" })).toBeVisible();
  await expect(page.locator(".demo-sleeve")).toHaveAttribute("data-artwork-palette", "true");
  const artworkTheme = await theme();
  expect(artworkTheme.sleeve).not.toBe(gemini.sleeve);
  expect(ratio(rgb(artworkTheme.text), rgb(artworkTheme.sleeve))).toBeGreaterThanOrEqual(4.5);
  await next.click();
  await expect(page.getByRole("heading", { name: "Helmet", exact: true })).toBeVisible();
  expect(await theme()).toEqual(artworkTheme);
  mixedCover = true;
  await next.click();
  await expect(page.getByRole("heading", { name: "N Side", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Cover from YouTube Music" })).toHaveAttribute("href",
    "https://music.youtube.com/browse/MPREapolloFixture");
  await next.click();
  await expect(page.getByRole("heading", { name: "Unknown recording", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Cover from YouTube Music" })).toHaveAttribute("href",
    "https://music.youtube.com/browse/MPREfixture01");
  expect(await theme()).toMatchObject({
    background: artworkTheme.background, sleeve: artworkTheme.sleeve, controls: artworkTheme.controls,
  });
});

async function mockRemoteArtwork(page: Page, includeRelated: boolean) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const origin = "http://127.0.0.1:4188";
  const playlistId = "PL0123456789_abcdef";
  const publisher = "https://example.bandcamp.com/album/remote-art";
  const coverUrl = "https://archive.org/download/remote-art/cover.png";
  const attributedCoverUrl = "https://upload.wikimedia.org/wikipedia/commons/f/f0/Remote-art.png";
  const cover = await readFile(new URL("./fixtures/typography-wordmark.png", import.meta.url));
  const sha1 = createHash("sha1").update(cover).digest("hex");
  const sha256 = createHash("sha256").update(cover).digest("hex");
  const unreadable = cover.subarray(0, 8);
  const unreadableSha1 = createHash("sha1").update(unreadable).digest("hex");
  const unreadableSha256 = createHash("sha256").update(unreadable).digest("hex");
  const fontBytes = await readFile("node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2");
  const fontHash = createHash("sha256").update(fontBytes).digest("hex");
  const inferredTitleFont = {
    id: "fixture.regular", family: "DM Sans", variant: "Regular", hash: fontHash, notice: "a".repeat(64),
    classification: "sans", weight: 400, italic: false, axes: [], coverage: [[32, 126]], scripts: ["Latn"], languages: ["en"],
  };
  const exactRelease = { provider: "musicbrainz-release", id: "d4743d77-47b2-4c85-b294-f44977d6aa6d" };
  const exactCover = { provider: "open-album-artwork", id: "1".repeat(64) };
  const state = {
    lookups: 0, exactProfileRequests: 0, pixelsReadable: true, withAttribution: includeRelated,
    sameCuratedEdition: false, recognitionPending: false,
    remoteFailure: undefined as "unreachable" | "corrupt" | "image" | undefined,
    allowRuntimeCover: undefined as Promise<void> | undefined,
    delayedUnavailable: undefined as Promise<void> | undefined,
  };
  await page.route((url) => [coverUrl, attributedCoverUrl].includes(url.href), (route) => {
    if (state.remoteFailure === "unreachable" || (state.remoteFailure === "image" && route.request().resourceType() === "image")) {
      return route.abort();
    }
    return route.fulfill({
      contentType: "image/png", body: state.remoteFailure === "corrupt" ? unreadable : cover, headers: {
        "cache-control": "no-store", "access-control-allow-origin": state.pixelsReadable ? "*" : "https://unrelated.example",
      },
    });
  });
  await page.route(`**/api/typography/asset?hash=${fontHash}`, (route) =>
    route.fulfill({ body: fontBytes, contentType: "font/woff2" }));
  await page.route(`**/api/typography/asset?hash=${sha256}`, (route) =>
    route.fulfill({ body: cover, contentType: "image/png" }));
  await page.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({ body: "" }));
  await page.route("https://www.youtube-nocookie.com/**", (route) => route.fulfill({ body: "" }));
  await page.route("**/api/typography/override?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const releases = params.getAll("release");
    const entries = releases.map((release) => ({
      release, version: 1, value: params.get("role") === "album-title" && state.sameCuratedEdition && release === "fixture.reviewed-cover" ? { material: "chrome" } : null,
    }));
    return route.fulfill({ json: entries.length === 1 ? entries[0] : { overrides: entries } });
  });
  await page.route("**/api/typography/profile?*", (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    const exact = id === exactCover.id;
    if (includeRelated && id === "A1b2C3d4E50") return route.fulfill({ json: { profile: {
      id: "reviewed-cover-profile", schemaVersion: 1, status: "resolved", resolverVersion: "fixture",
      resolvedAt: "2026-12-11T00:00:00Z", catalogVersion: null, modelVersion: null,
      edition: { key: "fixture.reviewed-cover", title: "Reviewed cover", artist: "Fixture artist",
        edition: "Original", artworkHash: state.sameCuratedEdition ? sha256 : null,
        references: [{ provider: "youtube", id }, exactRelease], evidence: "Browser fixture." },
      cover: { hash: sha256, source: "https://example.com/approved", rightsHolder: "Fixture creator", license: "Fixture license" },
      direction: neutralDirection, recognition: null, roles: state.sameCuratedEdition ? {
        "track-title": { method: "verified-original", alternatives: [], font: inferredTitleFont },
      } : {},
    } } });
    if (exact && ++state.exactProfileRequests === 1 && !includeRelated) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { profile: exact ? {
      id: "verified-cover-profile", schemaVersion: 1, status: state.recognitionPending ? "provisional" : "resolved", resolverVersion: "fixture",
      resolvedAt: "2026-12-11T00:00:00Z", catalogVersion: null, modelVersion: state.recognitionPending ? null : "worker",
      ...(state.recognitionPending && { recognitionPending: true }),
      edition: { key: "fixture.exact-cover", title: "Exact remote edition", artist: "Fixture artist",
        edition: "Original", artworkHash: state.remoteFailure === "corrupt" ? unreadableSha256 : sha256,
        references: [exactCover, exactRelease], evidence: "Browser fixture." },
      direction: neutralDirection, recognition: null, roles: {
        "album-title": state.sameCuratedEdition ? { method: "neutral-fallback", alternatives: [] }
          : { method: "visual-match", alternatives: [], font: inferredTitleFont },
        "track-title": { method: "neutral-fallback", alternatives: [] },
      },
    } : null } });
  });
  await page.route("**/api/playlists/capabilities", (route) => route.fulfill({ json: {
    spotify: false, youtubePublic: true, youtubePrivate: false, appleCatalog: false, appleLibrary: false,
  } }));
  const entries = ["First movement", "Second movement", "Unavailable", "Next album"].map((title, index) => ({
    source: "youtube", id: `A1b2C3d4E5${index}`, title, availability: "listed", durationMs: 180000 + index * 30000,
    ...(index === 3 && { album: "Different fixture album" }),
    youtubeVideo: { embedAllowed: index !== 2, ...(index < 2 ? { publisherAlbumUrl: publisher } : {}) },
  }));
  const related = [
    { id: "rFR8YOEE0C8", title: "Arizona Bach Festival performance", durationMs: 1249000 },
    { id: "FHipuHxYfjU", title: "Player-piano demonstration", durationMs: 180000 },
  ].map((video) => ({ ...video, source: "youtube", availability: "listed",
    youtubeVideo: { embedAllowed: true, publisherAlbumUrl: publisher },
  }));
  await page.route("**/api/playlists/import", (route) => route.fulfill({ json: {
    completion: "complete", playlist: {
      title: "Remote artwork", origin: { provider: "youtube", id: playlistId },
      entries: includeRelated ? [entries[0], ...related, ...entries.slice(1)] : entries,
    },
  } }));
  await page.route("**/api/playlists/open-artwork", async (route) => {
    if (route.request().postDataJSON() !== publisher) return route.fulfill({ json: { artwork: null } });
    state.lookups += 1;
    await state.allowRuntimeCover;
    if (state.delayedUnavailable) {
      const release = state.delayedUnavailable;
      state.delayedUnavailable = undefined;
      await release;
      return route.fulfill({ status: 503 });
    }
    return route.fulfill({ json: {
      artwork: {
        title: "Exact remote edition", artist: "Fixture artist", url: coverUrl,
        sha1: state.remoteFailure === "corrupt" ? unreadableSha1 : sha1,
        ...(state.withAttribution ? { source: "https://commons.wikimedia.org/wiki/File:Remote-art.png",
          license: "CC-BY-4.0", attribution: "Fixture cover artist", url: attributedCoverUrl }
          : { source: "https://archive.org/details/remote-art", license: "CC0-1.0" }),
        reference: exactRelease,
      },
      program: [{ title: "First movement", durationMs: 180000 }, { title: "Second movement", durationMs: 210000 }],
      typography: { reference: exactCover, sha256: state.remoteFailure === "corrupt" ? unreadableSha256 : sha256 },
    } });
  });

  return { origin, playlistId, coverUrl, attributedCoverUrl, fontHash, state };
}

test("applies eligible remote art across a release and clears it on the next release", async ({ page }) => {
  const { origin, playlistId, coverUrl, attributedCoverUrl, fontHash, state } = await mockRemoteArtwork(page, false);
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(`https://www.youtube.com/playlist?list=${playlistId}`);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
  await page.getByRole("link", { name: "Play Next album, entry 4" }).click();
  await page.evaluate(() => { Math.random = () => 0.999999; });
  const shuffle = page.getByRole("button", { name: "Shuffle" });
  const preloadedCover = page.waitForResponse((response) => response.url() === coverUrl &&
    response.request().resourceType() === "fetch" && response.ok(), { timeout: 5000 });
  await shuffle.click();
  await preloadedCover;
  await expect(page.locator(".studio-youtube-layout .demo-cover img")).toHaveCount(0);
  await page.getByRole("button", { name: "Next playlist track" }).click();
  await expect(page.getByRole("heading", { name: "First movement", exact: true })).toBeVisible();
  await shuffle.click();
  const sleeve = page.locator(".demo-sleeve[data-artwork-palette]");
  await expect(sleeve.locator(".demo-cover img")).toHaveAttribute("src", coverUrl);
  await expect(sleeve).toHaveCSS("background-image", /radial-gradient.*radial-gradient/);
  await expect(sleeve).toHaveAttribute("data-theme", /paper-sun|blue-hour|afterimage/);
  await expect(page.getByText("Exact remote edition")).toBeVisible();
  const player = page.locator(".studio-youtube-layout");
  await expect(player).toHaveAttribute("data-album-recognition", "processed");
  await expect(page.getByRole("link", { name: "Cover from Internet Archive (CC0)" })).toBeVisible();
  const inferredFamily = new RegExp(`Chromo-${fontHash}`);
  await expect(player.locator(".demo-stage-heading .album-typography-title")).toHaveCSS("font-family", inferredFamily);
  await expect(player.locator("#track-title .album-typography-title")).toHaveCSS("font-family", inferredFamily);
  await expect(player.locator(".demo-transport-track .album-typography-title")).toHaveCSS("font-family", inferredFamily);
  const surfaceStyles = () => player.evaluate((node) => {
    const shell = node.closest(".chromo-demo");
    const nav = shell?.querySelector(".studio-header");
    const stage = node.querySelector(".demo-sleeve");
    const title = node.querySelector(".demo-now-playing h1");
    const lyric = node.querySelector(".lyric-stage[data-lyric-status] h2");
    const controls = node.querySelector(".demo-controls");
    if (!shell || !nav || !stage || !title || !lyric || !controls) throw new Error("Incomplete listening view");
    return {
      background: getComputedStyle(shell).backgroundColor, header: getComputedStyle(nav).backgroundColor,
      sleeve: getComputedStyle(stage).backgroundColor, title: getComputedStyle(title).color,
      titleFamily: getComputedStyle(title.querySelector(".album-typography-title") ?? title).fontFamily,
      lyric: getComputedStyle(lyric).color,
      transport: getComputedStyle(controls).backgroundColor, transportInk: getComputedStyle(controls).color,
      motif: getComputedStyle(stage, "::before").borderColor,
    };
  });
  const rgb = (color: string): Rgb => {
    const [red = NaN, green = NaN, blue = NaN] = color.match(/\d+/g)?.map(Number) ?? [];
    return [red, green, blue];
  };
  const adapted = await surfaceStyles();
  expect(ratio(rgb(adapted.title), rgb(adapted.sleeve))).toBeGreaterThanOrEqual(4.5);
  expect(ratio(rgb(adapted.lyric), rgb(adapted.sleeve))).toBeGreaterThanOrEqual(4.5);
  expect(ratio(rgb(adapted.transportInk), rgb(adapted.transport))).toBeGreaterThanOrEqual(4.5);
  const levels = player.locator(".demo-audio-levels");
  await expect(levels).toBeVisible();
  await expect(levels.locator("[data-band]")).toHaveCount(3);
  const levelColor = await levels.locator("[data-band]").first().evaluate((band) => getComputedStyle(band).backgroundColor);
  expect(ratio(rgb(levelColor), rgb(adapted.sleeve))).toBeGreaterThanOrEqual(3);
  await page.getByRole("button", { name: "Next playlist track" }).click();
  await expect(page.getByRole("heading", { name: "Second movement" })).toBeVisible();
  await expect(player.locator("#track-title .album-typography-title")).toHaveCSS("font-family", inferredFamily);
  await expect(sleeve.locator(".demo-cover img")).toHaveAttribute("src", coverUrl);
  expect(await surfaceStyles()).toEqual(adapted);
  await expect(levels.locator("[data-band]").first()).toHaveCSS("background-color", levelColor);
  await expect(player).toHaveAttribute("data-album-recognition", "processed");
  expect(state.lookups).toBe(1);
  await page.getByRole("button", { name: "Next playlist track" }).click();
  await expect(page.getByRole("heading", { name: "Next album" })).toBeVisible();
  const nextTitle = player.getByRole("heading", { name: "Next album" });
  await expect(nextTitle).toHaveCSS("font-family", /DM Sans/);
  await expect(nextTitle).not.toHaveCSS("font-family", inferredFamily);
  await expect(sleeve).toHaveCount(0);
  await expect(page.getByText("Generated recording theme", { exact: true })).toBeVisible();
  await expect(page.locator("[data-album-recognition]")).toHaveCount(0);
  await expect(page.getByText("Exact remote edition")).toHaveCount(0);
  await expect(levels).toHaveCount(0);
  const fallback = await surfaceStyles();
  for (const surface of ["background", "header", "sleeve", "titleFamily", "lyric", "transport", "motif"] as const) {
    expect(fallback[surface], surface).not.toBe(adapted[surface]);
  }

  await expect(shuffle).toHaveAttribute("aria-pressed", "false");
  await shuffle.click();
  await expect(shuffle).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Next playlist track" }).click();
  const movement = await page.getByRole("heading", { name: /^(First|Second) movement$/ }).textContent();
  await expect(player).toHaveAttribute("data-album-recognition", "processed");
  await page.getByRole("button", { name: "Next playlist track" }).click();
  await expect(page.getByRole("heading", { name: movement === "First movement" ? "Second movement" : "First movement" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next playlist track" })).toHaveCount(0);
  await expect(sleeve.locator(".demo-cover img")).toHaveAttribute("src", coverUrl);
  await shuffle.click();
  await expect(shuffle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Next playlist track" })).toBeVisible();

  await page.getByRole("link", { name: "Library", exact: true }).click();
  state.pixelsReadable = false;
  const blockedPixels = page.waitForEvent("requestfailed", (request) =>
    request.url() === coverUrl && request.resourceType() === "fetch");
  await page.getByRole("link", { name: "Play First movement, entry 1" }).click();
  await blockedPixels;
  const displayCover = player.locator(".demo-cover img");
  await expect(displayCover).toHaveAttribute("src", coverUrl);
  await displayCover.evaluate((image) => (image as HTMLImageElement).decode());
  await expect(player).toHaveAttribute("data-album-theme", "generated-album");
  await expect(player).toHaveAttribute("data-album-recognition", "processed");
  await expect(page.getByRole("link", { name: "Cover from Internet Archive (CC0)" })).toBeVisible();

  await page.getByRole("link", { name: "Library", exact: true }).click();
  state.pixelsReadable = true;
  state.withAttribution = true;
  let releaseLookup = () => {};
  state.delayedUnavailable = new Promise<void>((resolve) => { releaseLookup = resolve; });
  const previousLookups = state.lookups;
  await page.getByRole("link", { name: "Play Next album, entry 4" }).click();
  const startedLookup = page.waitForRequest((request) => request.url().endsWith("/api/playlists/open-artwork"));
  try {
    await shuffle.click();
    await startedLookup;
    await page.getByRole("button", { name: "Next playlist track" }).click();
    await expect(page.getByRole("heading", { name: "First movement", exact: true })).toBeVisible();
  } finally {
    releaseLookup();
  }
  await expect(player).toHaveAttribute("data-album-theme", "artwork");
  expect(state.lookups - previousLookups).toBe(2);
  await expect(player.locator(".demo-cover img")).toHaveAttribute("src", attributedCoverUrl);
  await expect(page.getByRole("link", { name: "Cover by Fixture cover artist" }))
    .toHaveAttribute("href", "https://commons.wikimedia.org/wiki/File:Remote-art.png");
  await expect(page.getByRole("link", { name: "CC BY 4.0", exact: true }))
    .toHaveAttribute("href", "https://creativecommons.org/licenses/by/4.0/");
});

test("remote art respects related recordings and falls back to curated covers on failure", async ({ page }) => {
  const { origin, playlistId, attributedCoverUrl, fontHash, state } = await mockRemoteArtwork(page, true);
  const player = page.locator(".studio-youtube-layout");
  const inferredFamily = new RegExp(`Chromo-${fontHash}`);
  let releaseRuntime = () => {};
  state.allowRuntimeCover = new Promise<void>((resolve) => { releaseRuntime = resolve; });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByLabel("Playlist URL").pressSequentially(`https://www.youtube.com/playlist?list=${playlistId}`);
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await page.getByRole("link", { name: "Open library" }).click();
  const lastLookup = state.lookups;
  const beforeFallback = state.exactProfileRequests;
  try {
    await page.getByRole("link", { name: "Play First movement, entry 1" }).click();
    await expect(player.locator(".demo-cover img")).toHaveAttribute("src", /^data:image\/png/);
    expect(state.exactProfileRequests).toBe(beforeFallback);
  } finally {
    releaseRuntime();
  }
  await expect(player.locator(".demo-cover img")).toHaveAttribute("src", attributedCoverUrl);
  await expect(player).toHaveAttribute("data-album-recognition", "processed");
  expect(state.exactProfileRequests).toBeGreaterThan(beforeFallback);

  const beforeRejected = state.exactProfileRequests;
  for (const id of ["rFR8YOEE0C8", "FHipuHxYfjU"]) {
    await page.getByRole("button", { name: "Next playlist track" }).click();
    await expect(player.locator("iframe")).toHaveAttribute("src", new RegExp(id));
    await expect(player.locator(".demo-cover img")).toHaveCount(0);
    await expect(player).toHaveAttribute("data-album-theme", "generated-recording");
    await expect(player).not.toHaveAttribute("data-album-recognition", /.+/);
  }
  expect(state.exactProfileRequests).toBe(beforeRejected);

  await page.getByRole("button", { name: "Next playlist track" }).click();
  await expect(page.getByRole("heading", { name: "Second movement" })).toBeVisible();
  await expect(player.locator(".demo-cover img")).toHaveAttribute("src", attributedCoverUrl);
  await expect(player).toHaveAttribute("data-album-recognition", "processed");
  expect(state.lookups - lastLookup).toBe(1);

  state.sameCuratedEdition = true;
  state.remoteFailure = "unreachable";
  state.recognitionPending = true;
  await page.clock.install();
  const failedDisplay = page.waitForEvent("requestfailed", (request) =>
    request.url() === attributedCoverUrl && request.resourceType() === "image");
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByRole("link", { name: "Play First movement, entry 1" }).click();
  await failedDisplay;
  await expect(player.locator(".demo-cover img")).toHaveAttribute("src", /^data:image\/png/);
  await expect(player).toHaveAttribute("data-album-theme", "artwork");
  await expect(player).toHaveAttribute("data-album-recognition", "pending");
  await page.getByRole("button", { name: "Album typography", exact: true }).click();
  await expect(page.getByText("Cover lettering analysis in progress")).toBeVisible();
  const title = player.locator("#track-title .album-typography-title");
  await expect(title).toHaveCSS("font-family", inferredFamily);
  await expect(page.locator(".album-typography-preview [data-material=chrome]")).toBeVisible();

  state.recognitionPending = false;
  await page.clock.fastForward(12_000);
  await expect(player).toHaveAttribute("data-album-recognition", "processed");
  await expect(page.getByText("Cover lettering analyzed", { exact: true })).toBeVisible();
  await expect(player.locator(".demo-cover img")).toHaveAttribute("src", /^data:image\/png/);
  await expect(title).toHaveCSS("font-family", inferredFamily);
  await expect(page.locator(".album-typography-preview [data-material=chrome]")).toBeVisible();

  state.remoteFailure = "corrupt";
  state.recognitionPending = true;
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByRole("link", { name: "Play First movement, entry 1" }).click();
  await expect(player).toHaveAttribute("data-album-recognition", "pending");
  await expect(player.locator(".demo-cover img")).toHaveAttribute("src", /^data:image\/png/);
  await expect(player).toHaveAttribute("data-album-theme", "artwork");

  state.remoteFailure = "image";
  state.recognitionPending = false;
  const failedDirectImage = page.waitForEvent("requestfailed", (request) =>
    request.url() === attributedCoverUrl && request.resourceType() === "image");
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByRole("link", { name: "Play First movement, entry 1" }).click();
  await failedDirectImage;
  await expect(player.locator(".demo-cover img")).toHaveAttribute("src", /^data:image\/png/);
  await expect(player).toHaveAttribute("data-album-theme", "artwork");
  await expect(player).toHaveAttribute("data-album-recognition", "processed");
});
