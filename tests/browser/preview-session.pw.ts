import { expect, type Page, test } from "@playwright/test";
import { createLrclibLookup } from "../../server/lrclib";
import { defaultPreferences } from "../../shared/contracts";
import { lyricLookupRequest, unisonLookupRequest } from "../../shared/lyric-lookup";
import { demoAudio } from "../../src/visualizer/demo";
import { tagWave } from "./fixtures/tagged-wave";

const overlappingLyrics = `version: '1.0'
lines:
  - text: First phrase
    start_ms: 1000
    end_ms: 4800
    words:
      - text: 'First '
        start_ms: 1000
      - text: phrase
        start_ms: 2400
  - text: Counter melody
    start_ms: 1800
    words:
      - text: 'Counter '
        start_ms: 1800
      - text: melody
        start_ms: 2800
  - text: Closing phrase
    start_ms: 5000
    end_ms: 7500
`;

async function selectFixtureRecording(page: Page) {
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({
    name: "fixture.wav", mimeType: "audio/wav", buffer: Buffer.from(await demoAudio(50).arrayBuffer()),
  });
  await page.getByLabel("Recording title").fill("Fixture title");
  await page.getByLabel("Artist", { exact: true }).fill("Fixture artist");
  await page.getByLabel("Album", { exact: true }).fill("Fixture album");
  await page.getByLabel(/ISRC/).fill("USAAA2400001");
  await page.getByRole("button", { name: "Open player" }).click();
}

async function openFixtureRecording(page: Page) {
  await page.getByRole("link", { name: "Play local audio" }).click();
  await selectFixtureRecording(page);
}

test("uses a reviewed embedded ISRC for an explicit Unison lookup", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const lookups: string[] = [];
  await page.route(`${origin}/api/**`, (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/preferences") return route.fulfill({ json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null } });
    if (pathname === "/api/song-overrides") return route.fulfill({ json: { initialized: true, overrides: {} } });
    if (pathname === "/api/lyrics/capabilities") return route.fulfill({ json: { lrclib: false, unison: true } });
    if (pathname === "/api/lyrics/unison") {
      lookups.push(unisonLookupRequest.parse(request.postDataJSON()).isrc);
      return route.fulfill({ json: { kind: "no_match" } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByRole("link", { name: "Play local audio" }).click();
  const input = page.getByLabel("Audio file", { exact: true });
  const isrc = page.getByLabel("ISRC (optional)", { exact: true });
  const audio = Buffer.from(await demoAudio(50).arrayBuffer());
  const tag = (code: string): [string, Buffer] => ["TSRC", Buffer.from(`\0${code}`)];
  await input.setInputFiles({ name: "ambiguous.wav", mimeType: "audio/wav",
    buffer: tagWave(audio, tag("us-aaa-24-00001"), tag("us-aaa-24-00002")) });
  await expect(isrc).toHaveAccessibleDescription(/multiple codes/);
  await expect(isrc).toHaveValue("");
  await isrc.fill("USAAA2400002");
  await input.setInputFiles({ name: "recording.wav", mimeType: "audio/wav", buffer: tagWave(audio, tag("us-aaa-24-00001")) });
  await expect(isrc).toHaveValue("USAAA2400001");
  await expect(isrc).toHaveAccessibleDescription(/came from the audio file/);
  await isrc.clear();
  await expect(isrc).toHaveValue("");
  await input.setInputFiles({ name: "reviewed.wav", mimeType: "audio/wav", buffer: tagWave(audio, tag("us-aaa-24-00001")) });
  await expect(isrc).toHaveValue("USAAA2400001");
  await page.getByLabel("Recording title").fill("Fixture title");
  await page.getByLabel("Artist", { exact: true }).fill("Fixture artist");
  await page.getByRole("button", { name: "Open player" }).click();
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  expect(lookups).toEqual([]);
  await page.getByRole("button", { name: "Look up lyrics on Unison" }).click();
  await expect.poll(() => lookups).toEqual(["USAAA2400001"]);
});

test("Unison revalidates a cache hit and stops sending its validator after Clear cache", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const etag = '"original-fixture"';
  const validators: (string | undefined)[] = [];
  let releaseLookup: (() => void) | undefined;
  const pendingLookup = new Promise<void>((resolve) => { releaseLookup = resolve; });
  await page.route(`${origin}/api/**`, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/preferences") return route.fulfill({ json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null } });
    if (pathname === "/api/song-overrides") return route.fulfill({ json: { initialized: true, overrides: {} } });
    if (pathname === "/api/lyrics/capabilities") return route.fulfill({ json: { lrclib: false, unison: true } });
    if (pathname === "/api/lyrics/unison") {
      expect(new URL(request.url()).searchParams.get("include")).toBe("untimed-annotations");
      validators.push(unisonLookupRequest.parse(request.postDataJSON()).cache?.etag);
      if (validators.length === 2) return route.fulfill({ json: { kind: "unchanged" } });
      const match = { kind: "match", id: 17, etag, format: "ttml", evidence: "isrc",
        lyrics: {
          kind: "timed", lines: [{ kind: "line", id: "first", text: "A new light across the bay", startMs: 1000, endMs: 3000 }],
          untimedAnnotations: [{ id: "note", text: "Une lumière sur la baie", language: "fr",
            lane: { id: "fr", kind: "translation" } }],
        },
        credit: { videoId: "abcdefghijk", displayName: "Fixture contributor", keyId: "fixture" },
      };
      if (validators.length === 3) {
        await pendingLookup;
        await route.fulfill({ json: match }).catch(() => undefined);
        return;
      }
      return route.fulfill({ json: match });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await openFixtureRecording(page);
  const sources = page.getByRole("button", { name: "Lyrics source", exact: true });
  const lookup = page.getByRole("button", { name: "Look up lyrics on Unison" });
  const found = page.getByText("Matching Unison lyrics found.");
  await sources.click();
  await lookup.click();
  await expect(found).toBeVisible();
  await lookup.click();
  await expect(page.getByText("Unison confirmed the saved lyrics.")).toBeVisible();

  await lookup.click();
  try {
    await expect.poll(() => validators).toEqual([undefined, etag, etag]);
    await page.getByRole("button", { name: "Back to lyrics" }).click();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Clear cache", exact: true }).click();
    await expect(page.getByText("Lyric cache cleared.")).toBeVisible();
  } finally {
    releaseLookup?.();
  }

  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByRole("link", { name: "Fixture title", exact: true }).click();
  await sources.click();
  await lookup.click();
  await expect(found).toBeVisible();
  expect(validators).toEqual([undefined, etag, etag, undefined]);
  await expect(page.getByRole("radio", { name: "Unison" })).toHaveAccessibleDescription(/Line synced/);
  await page.getByRole("button", { name: "Back to lyrics" }).click();
  await page.getByText("Read lyrics", { exact: true }).click();
  await expect(page.getByText("Une lumière sur la baie", { exact: false })).toBeVisible();
});

test("Settings waits for session restoration before accepting edits", { tag: "@ci-smoke" }, async ({ page }) => {
  await page.goto("http://127.0.0.1:4188/tests/browser/fixtures/playlist-import.html?pendingAccount");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByText("Checking your Chromo account…", { exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /Prefer word-by-word timing/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save settings" })).toBeDisabled();
  await expect(page.getByText("Save changes in this browser or sign in to sync settings.")).toHaveCount(0);
});

test("Settings keeps keyboard focus while a save fails and after retry succeeds", async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const changes: unknown[] = [];
  let failSave = () => {};
  const pendingFailure = new Promise<void>((resolve) => { failSave = resolve; });
  await page.route(`${origin}/api/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/song-overrides") return route.fulfill({ json: { initialized: true, overrides: {} } });
    if (path !== "/api/preferences") return route.fulfill({ status: 404 });
    if (request.method() === "GET") return route.fulfill({ json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null } });

    changes.push(request.postDataJSON());
    if (changes.length === 1) {
      await pendingFailure;
      return route.fulfill({ status: 503 });
    }
    return route.fulfill({ json: { ...defaultPreferences, highContrast: true, preferencesVersion: 1, updatedAt: null } });
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const contrast = page.getByRole("checkbox", { name: /High contrast/ });
  await contrast.check();
  const save = page.getByRole("button", { name: /^(Save settings|Saving…)$/ });
  await save.focus();
  await page.keyboard.press("Enter");
  try {
    await expect.poll(() => changes.length).toBe(1);
    await expect(save).toBeDisabled();
    await expect(save).toBeFocused();
    await page.keyboard.press("Enter");
  } finally {
    failSave();
  }
  await expect(page.getByText("Account settings are temporarily unavailable.")).toBeVisible();
  await expect(save).toBeFocused();
  await expect(save).toBeEnabled();
  await expect(contrast).toBeChecked();

  await page.keyboard.press("Enter");
  await expect(page.getByText("Saved to your Chromo account.")).toBeVisible();
  await expect(save).toBeFocused();
  await expect(save).toBeDisabled();
  expect(changes).toEqual([{ highContrast: true }, { highContrast: true }]);
});

test("Settings can retry after its session token times out", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  let reads = 0;
  await page.route(`${origin}/api/**`, (route) => {
    if (new URL(route.request().url()).pathname === "/api/preferences") {
      reads += 1;
      return route.fulfill({ json: { ...defaultPreferences, highContrast: true, preferencesVersion: 0, updatedAt: null } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => ms === 8000 ? timeout(100) : timeout(ms);
    window.addEventListener("fixture-token-ready", () => { AbortSignal.timeout = timeout; }, { once: true });
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html?slowAccountToken`);
  await expect(page.getByText("Loading account settings timed out.")).toBeVisible();
  const contrast = page.getByRole("checkbox", { name: /High contrast/ });
  await expect(contrast).toBeDisabled();
  expect(reads).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-token-ready")));
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(contrast).toBeEnabled();
  await expect(contrast).toBeChecked();
  expect(reads).toBe(1);
});

test("local audio waits for session restoration before accepting a file", { tag: "@ci-single-viewport" }, async ({ page }) => {
  test.setTimeout(45_000);
  await page.goto("http://127.0.0.1:4188/tests/browser/fixtures/playlist-import.html?pendingLocalAudio");
  await expect(page.getByRole("heading", { name: "Play local audio" })).toBeVisible();
  await expect(page.getByLabel("Audio file", { exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Open player" })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "Restoring your Chromo session…" })).toBeVisible();
  await page.getByRole("button", { name: "Resolve test session" }).click();
  await expect(page.getByLabel("Audio file", { exact: true })).toBeEnabled();
  await selectFixtureRecording(page);
  await expect(page.getByRole("heading", { name: "Fixture title" })).toBeVisible();
});

test("sign-in restores the canonical playlist link once and waits for an explicit import", async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const fixture = `${origin}/tests/browser/fixtures/playlist-import.html`;
  const canonical = "https://music.apple.com/us/playlist/pl.fixture";
  const requestPaths: string[] = [];
  await page.route(`${origin}/account?from=playlist-import`, (route) => route.fulfill({
    contentType: "text/html",
    body: `<a href="${fixture}?resumeDraft">Continue playlist import</a>`,
  }));
  await page.route(`${origin}/api/playlists/import?include=apple-artwork`, (route) => {
    requestPaths.push(route.request().postDataJSON().url);
    return route.fulfill({ status: 403, json: { error: { code: "playlist_forbidden" } } });
  });

  await page.goto(`${fixture}?signInDraft`);
  const link = page.getByRole("textbox", { name: "Playlist URL" });
  await link.pressSequentially(`${canonical}?tracking=example`);
  await link.press("Enter");
  const signIn = page.getByRole("link", { name: "Sign in to Chromo" });
  await expect(signIn).toBeFocused();
  await signIn.press("Enter");
  await page.getByRole("link", { name: "Continue playlist import" }).click();
  await expect(page).toHaveURL(`${origin}/import`);
  await expect(link).toHaveValue(canonical);
  await expect(page.getByText("Signed in to Chromo. Continue to import this playlist.")).toBeVisible();
  expect(requestPaths).toHaveLength(0);
  expect(await page.evaluate(() => sessionStorage.getItem("chromo-playlist-sign-in"))).toBeNull();
  await page.getByRole("button", { name: "Import playlist", exact: true }).click();
  await expect(page.getByText("Apple Music did not grant access to this playlist in the US storefront.")).toBeVisible();
  expect(requestPaths).toEqual([canonical]);

  await page.evaluate((url) => sessionStorage.setItem("chromo-playlist-sign-in", JSON.stringify({ url, issuedAt: Date.now() - 600_001 })), canonical);
  await page.goto(`${fixture}?resumeDraft`);
  await expect(page).toHaveURL(`${origin}/import`);
  await expect(link).toBeEmpty();
  expect(await page.evaluate(() => sessionStorage.getItem("chromo-playlist-sign-in"))).toBeNull();
});

test("the export stays available when a signed-in account cannot import a service playlist", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const playlistCalls: string[] = [];
  await page.route(`${origin}/api/playlists/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    playlistCalls.push(path);
    return path === "/api/playlists/capabilities"
      ? route.fulfill({ json: { spotify: false, youtubePublic: false, youtubePrivate: false, appleCatalog: true, appleLibrary: false } })
      : route.fulfill({ status: 403 });
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  const url = page.getByRole("textbox", { name: "Playlist URL" });
  const submit = page.getByRole("button", { name: "Import playlist", exact: true });
  await url.fill("https://music.apple.com/us/playlist/pl.fixture");
  await expect(submit).toBeEnabled();
  await url.fill("https://music.apple.com/us/playlist/p.personal");
  await expect(url).toHaveAccessibleDescription("Apple Music library import is unavailable in this session.");
  await expect(submit).toBeDisabled();
  await url.press("Enter");
  await page.getByRole("button", { name: "Use export file" }).click();
  await expect(page.getByLabel("Chromo JSON playlist export")).toBeEnabled();
  expect(playlistCalls.filter((path) => path !== "/api/playlists/saved")).toEqual(["/api/playlists/capabilities"]);
});

test("a signed-in session sees unavailable lyrics providers before sending recording details", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const lookupPaths: string[] = [];
  await page.route(`${origin}/api/**`, (route) => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname === "/api/preferences") return route.fulfill({ json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null } });
    if (pathname === "/api/song-overrides") return route.fulfill({ json: { initialized: true, overrides: {} } });
    if (pathname === "/api/lyrics/capabilities") {
      expect(route.request().method()).toBe("GET");
      expect(route.request().postData()).toBeNull();
      expect(search).toBe("");
      return route.fulfill({ json: { lrclib: true, unison: false } });
    }
    if (pathname.startsWith("/api/lyrics/")) lookupPaths.push(pathname);
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "LRCLIB" })).toHaveAccessibleDescription("Lookup available for your account.");
  const preference = page.getByRole("checkbox", { name: "Unison", exact: true });
  await expect(preference).toHaveAccessibleDescription("Lookup unavailable for this session.");
  await expect(preference).toBeChecked();
  await page.goBack();
  await openFixtureRecording(page);
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await expect(page.getByRole("button", { name: "Look up lyrics on LRCLIB" })).toBeEnabled();
  const unison = page.getByRole("button", { name: "Look up lyrics on Unison" });
  await expect(unison).toBeDisabled();
  await expect(unison).toHaveAccessibleDescription("Unison lookup is unavailable for this session.");
  await expect(page.getByRole("button", { name: "Look up both sources" })).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Import lyrics", exact: true }).click();
  await page.getByLabel("Import lyrics for this recording").setInputFiles({
    name: "offline.lrc", mimeType: "text/plain", buffer: Buffer.from("[00:00.00]Lyrics from this device"),
  });
  await expect(page.getByText("Imported and selected for this track.")).toBeVisible();
  expect(lookupPaths).toEqual([]);
});

test("protected preview loads settings and plays overlapping LRCLIB lyrics", async ({ page, context, browserName }) => {
  const origin = "http://127.0.0.1:4188";
  let lrclibCalls = 0;
  let unisonCalls = 0;
  let lookupTime = 0;
  const lookup = createLrclibLookup(async () => Response.json({
    id: 100, trackName: "Fixture title", artistName: "Fixture artist", albumName: "Fixture album",
    duration: 16, instrumental: false, lyricsfile: overlappingLyrics,
  }), () => lookupTime);
  await context.addCookies([{ name: "preview-fixture", value: "passed", url: origin, httpOnly: true }]);
  await page.route(`${origin}/api/**`, async (route) => {
    const request = route.request();
    expect(await request.headerValue("authorization")).toBe("Bearer fixture-clerk-session");
    if (browserName === "chromium") expect(await request.headerValue("cookie")).toContain("preview-fixture=passed");
    const { pathname } = new URL(request.url());
    if (pathname === "/api/preferences") {
      return route.fulfill({ json: { ...defaultPreferences, highContrast: true, preferencesVersion: 1, updatedAt: null } });
    }
    if (pathname === "/api/song-overrides") return route.fulfill({ json: { initialized: true, overrides: {} } });
    if (pathname === "/api/lyrics/capabilities") return route.fulfill({ json: { lrclib: true, unison: true } });
    if (pathname === "/api/lyrics/lookup") {
      const recording = lyricLookupRequest.parse(request.postDataJSON());
      if (++lrclibCalls === 2) {
        return route.fulfill({ status: 429, json: { kind: "rate_limited", retryAfterSeconds: 20 } });
      }
      return route.fulfill({ json: await lookup(recording, AbortSignal.timeout(2000)) });
    }
    if (pathname === "/api/lyrics/unison") {
      unisonCalls += 1;
      return route.fulfill({ status: 503, json: { kind: "pending", retryAfterSeconds: 60 } });
    }
    return route.fulfill({ status: 404 });
  });
  const syncedOverrides = page.waitForResponse((response) => response.url() === `${origin}/api/song-overrides` && response.ok());
  await page.clock.install();
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await syncedOverrides;
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: /High contrast/ })).toBeChecked();
  await page.goBack();
  await openFixtureRecording(page);
  const sourceButton = page.getByRole("button", { name: "Lyrics source", exact: true });
  const sources = page.getByRole("dialog", { name: "Lyrics source", exact: true });
  const openSources = async () => {
    await sourceButton.press("Enter");
    await expect(sources).toBeVisible();
  };
  await openSources();
  const lrclib = sources.getByRole("button", { name: "Look up lyrics on LRCLIB" });
  const unison = sources.getByRole("button", { name: "Look up lyrics on Unison" });
  const both = sources.getByRole("button", { name: "Look up both sources" });
  const retry = sources.getByRole("button", { name: "Search again" });
  await expect(unison).toBeEnabled();
  await unison.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Unison is still matching this recording/)).toBeVisible();
  await expect(unison).toBeDisabled();
  await expect(unison).toBeFocused();
  await expect(both).toBeDisabled();
  await expect(retry).toBeDisabled();
  await lrclib.click();
  await expect(page.getByRole("radio", { name: "LRCLIB", exact: true })).toHaveAccessibleDescription(/Mixed timing/);
  await page.getByText("Source details", { exact: true }).click();
  await expect(page.getByText("Chromo estimates display end times when the source leaves them open.")).toBeVisible();
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/LRCLIB is limiting requests/)).toBeVisible();
  await expect(lrclib).toBeDisabled();
  await expect(retry).toBeDisabled();
  await expect(retry).toBeFocused();
  await expect(page.getByRole("radio", { name: "LRCLIB", exact: true })).toHaveAccessibleDescription(/Mixed timing/);
  await page.getByRole("button", { name: "Back to lyrics" }).click();

  const seek = (seconds: number) => page.locator("audio").evaluate((audio, time) => {
    if (!(audio instanceof HTMLAudioElement)) throw new Error("The audio player is missing");
    audio.currentTime = time;
  }, seconds);
  await seek(3.1);
  await expect(page.locator('.lyric-active [data-active="true"]')).toHaveText("phrase");
  await expect(page.locator('.lyric-parallel [data-active="true"]')).toHaveText("melody");
  const retryElapsedMs = 20_001;
  lookupTime += retryElapsedMs;
  await page.clock.fastForward(retryElapsedMs);
  await openSources();
  await expect(page.getByText("You can retry LRCLIB now.")).toBeVisible();
  await expect(lrclib).toBeEnabled();
  await expect(unison).toBeDisabled();
  await expect(both).toBeDisabled();
  expect([lrclibCalls, unisonCalls]).toEqual([2, 1]);
  await retry.click();
  await expect(page.getByText("Matching LRCLIB lyrics found.")).toBeVisible();
  expect([lrclibCalls, unisonCalls]).toEqual([3, 1]);
  await page.getByRole("button", { name: "Back to lyrics" }).click();
  await seek(5.2);
  await expect(page.locator(".lyric-active")).toHaveText("Closing phrase");
  await expect(page.locator(".lyric-parallel")).toHaveCount(0);
  await seek(8);
  await expect(page.locator(".lyric-active")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Fixture title", exact: true })).toBeVisible();
  await expect(page.locator(".lyric-nearby")).toHaveText(["Closing phrase", /^\s*$/]);
  await seek(3.1);
  await expect(page.locator('.lyric-parallel [data-active="true"]')).toHaveText("melody");
  await page.getByText("Read lyrics", { exact: true }).click();
  await expect(page.locator(".demo-transcript p").filter({ hasText: "Counter melody" })).toContainText("Part 2");
});

test("lyric lookup keeps keyboard focus while pending and at the end of a request", async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const calls: string[] = [];
  let releaseLookup: (() => void) | undefined;
  const pendingLookup = new Promise<void>((resolve) => { releaseLookup = resolve; });
  await page.route(`${origin}/api/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/preferences") return route.fulfill({ json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null } });
    if (pathname === "/api/song-overrides") return route.fulfill({ json: { initialized: true, overrides: {} } });
    if (pathname === "/api/lyrics/capabilities") return route.fulfill({ json: { lrclib: true, unison: true } });
    if (pathname === "/api/lyrics/lookup" || pathname === "/api/lyrics/unison") {
      calls.push(pathname);
      await pendingLookup;
      return route.fulfill({ json: { kind: "no_match" } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await openFixtureRecording(page);
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();

  const lookup = page.getByRole("button", { name: /^(Look up lyrics|Looking up lyrics) on LRCLIB/ });
  await expect(lookup).toBeEnabled();
  await lookup.focus();
  await page.keyboard.press("Enter");
  try {
    await expect.poll(() => calls).toEqual(["/api/lyrics/lookup"]);
    await expect(lookup).toBeDisabled();
    await expect(lookup).toBeFocused();
    await page.keyboard.press("Enter");
  } finally {
    releaseLookup?.();
  }
  await expect(page.getByText("LRCLIB returned no match for this recording.")).toBeVisible();
  await expect(lookup).toBeFocused();
  expect(calls).toEqual(["/api/lyrics/lookup"]);

  const both = page.getByRole("button", { name: "Look up both sources" });
  await both.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Unison returned no match for this recording.")).toBeVisible();
  await expect(both).toBeFocused();
  await expect.poll(() => calls.slice(1).sort()).toEqual(["/api/lyrics/lookup", "/api/lyrics/unison"]);
});

test("the player reports no match only after all available lyric lookups miss", { tag: "@ci-single-viewport" }, async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  let unisonTimesOut = true;
  await page.route(`${origin}/api/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/preferences") return route.fulfill({ json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null } });
    if (pathname === "/api/song-overrides") return route.fulfill({ json: { initialized: true, overrides: {} } });
    if (pathname === "/api/lyrics/capabilities") return route.fulfill({ json: { lrclib: true, unison: true } });
    if (pathname === "/api/lyrics/lookup") return route.fulfill({ json: { kind: "no_match" } });
    if (pathname === "/api/lyrics/unison") return unisonTimesOut
      ? route.fulfill({ status: 504, json: { kind: "timeout" } }) : route.fulfill({ json: { kind: "no_match" } });
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await openFixtureRecording(page);

  const sources = page.getByRole("button", { name: "Lyrics source", exact: true });
  const close = page.getByRole("button", { name: "Back to lyrics" });
  const unison = page.getByRole("button", { name: "Look up lyrics on Unison" });
  const stageStatus = page.locator(".lyric-stage").getByRole("status");
  await sources.click();
  await page.getByRole("button", { name: "Look up lyrics on LRCLIB" }).click();
  await expect(page.getByText("LRCLIB returned no match for this recording.")).toBeVisible();
  await close.click();
  await expect(stageStatus).toHaveText("Search online or import lyrics for this recording.");

  await sources.click();
  await unison.click();
  await expect(page.getByText("Unison lookup timed out. Try again.")).toBeVisible();
  await close.click();
  await expect(stageStatus).toHaveText("Search online or import lyrics for this recording.");

  unisonTimesOut = false;
  await sources.click();
  await unison.click();
  await expect(page.getByText("Unison returned no match for this recording.")).toBeVisible();
  await close.click();
  await expect(stageStatus).toHaveText("No matching lyrics found. Search again or import lyrics for this recording.");
});

for (const action of ["boundary", "pause", "seek"] as const) {
  test(`a better lyric source honors both offsets and upgrades at ${action}`, { tag: "@ci-single-viewport" }, async ({ page }) => {
    const origin = "http://127.0.0.1:4188";
    await page.route(`${origin}/api/**`, (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/api/preferences") return route.fulfill({ json: {
        ...defaultPreferences, manualLyricOffsetMs: -200, preferencesVersion: 0, updatedAt: null,
      } });
      if (pathname === "/api/song-overrides") return route.fulfill({ json: { initialized: true, overrides: {} } });
      if (pathname === "/api/lyrics/capabilities") return route.fulfill({ json: { lrclib: true, unison: true } });
      if (pathname === "/api/lyrics/lookup") return route.fulfill({ json: { kind: "match", id: 21, format: "lrc", lyrics: {
        kind: "timed", lines: [
          { kind: "line", id: "begin", text: "Leave the light on", startMs: 1000, endMs: 4000 },
          { kind: "line", id: "finish", text: "Morning returns", startMs: 4000, endMs: 5600 },
        ],
      } } });
      if (pathname === "/api/lyrics/unison") return route.fulfill({ json: {
        kind: "match", id: 22, format: "ttml", credit: { videoId: "abcdefghijk", displayName: "Fixture contributor", keyId: "fixture" },
        lyrics: { kind: "timed", lines: [{ kind: "words", id: "begin", startMs: 2000, endMs: 5000, words: [
          { text: "Leave ", startMs: 2000 }, { text: "the ", startMs: 2500 },
          { text: "light ", startMs: 3400, endMs: 4980 }, { text: "on", startMs: 4980 },
        ] }, { kind: "words", id: "finish", startMs: 5100, endMs: 9000, words: [
          { text: "Morning ", startMs: 5100 }, { text: "returns", startMs: 6000 },
        ] }] },
      } });
      return route.fulfill({ status: 404 });
    });
    await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
    await openFixtureRecording(page);
    const sources = page.getByRole("button", { name: "Lyrics source", exact: true });
    await sources.click();
    await page.getByRole("button", { name: "Look up lyrics on LRCLIB" }).click();
    await expect(page.getByRole("radio", { name: "LRCLIB", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Timing offset", exact: true }).click();
    const offset = page.getByRole("slider", { name: "Timing offset" });
    await expect(offset).toHaveValue("-200");
    await offset.fill("300");
    await expect(offset).toHaveValue("300");
    await page.getByRole("button", { name: "Back to lyrics" }).click();

    const audio = page.locator("audio");
    const play = page.getByRole("button", { name: "Play", exact: true });
    await expect(play).toBeEnabled();
    await audio.evaluate((element) => {
      if (!(element instanceof HTMLAudioElement)) throw new Error("Expected an audio element");
      let time = 3.55;
      let paused = true;
      Object.defineProperties(element, {
        currentTime: { get: () => time, set: (seconds: number) => { time = seconds; } },
        paused: { get: () => paused },
      });
      element.play = async () => {
        paused = false;
        element.dispatchEvent(new Event("playing"));
      };
      element.pause = () => {
        paused = true;
        element.dispatchEvent(new Event("pause"));
      };
    });
    const advance = (seconds: number, seeking = false) => audio.evaluate((element, { time, seeking }) => {
      if (!(element instanceof HTMLAudioElement)) throw new Error("Expected an audio element");
      element.currentTime = time;
      element.dispatchEvent(new Event(seeking ? "seeking" : "timeupdate"));
    }, { time: seconds, seeking });
    await play.click();
    const active = page.locator(".lyric-active");
    const stage = page.locator(".demo-lyric-column");
    await expect(active).toHaveText("Leave the light on");
    await sources.click();
    await page.getByRole("button", { name: "Look up lyrics on Unison" }).click();
    await expect(page.getByRole("radio", { name: "Unison", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Back to lyrics" }).click();

    await advance(3.75);
    await expect(active).toHaveText("Morning returns");
    await expect(stage).toHaveAttribute("data-lyrics", "line");
    await advance(5.15);
    await expect(stage).toHaveAttribute("data-lyrics", "line");
    if (action === "boundary") await advance(5.32);
    else if (action === "pause") await page.getByRole("button", { name: "Pause", exact: true }).click();
    else await advance(5.15, true);
    await expect(stage).toHaveAttribute("data-lyrics", "word");
    await expect(active.locator('[data-active="true"]')).toHaveText(action === "boundary" ? "Morning" : "light");
    await expect(page.getByRole("button", { name: action === "pause" ? "Play" : "Pause", exact: true })).toBeVisible();
    expect(await audio.evaluate((element) => element instanceof HTMLAudioElement && element.currentTime)).toBe(action === "boundary" ? 5.32 : 5.15);
  });
}

test("partial LRCLIB timing plays the supplied cues and keeps the complete transcript readable", async ({ page }) => {
  const origin = "http://127.0.0.1:4188";
  const verse = "A missing verse that still belongs in the full transcript.";
  const lookup = createLrclibLookup(async () => Response.json({
    id: 101, trackName: "Fixture title", artistName: "Fixture artist", albumName: "Fixture album",
    duration: 16, instrumental: false,
    syncedLyrics: "[00:01]First phrase\n[00:11]Closing phrase",
    plainLyrics: `First phrase\n${verse}\nClosing phrase`,
  }));
  await page.route(`${origin}/api/**`, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/preferences") return route.fulfill({ json: { ...defaultPreferences, preferencesVersion: 0, updatedAt: null } });
    if (pathname === "/api/song-overrides") return route.fulfill({ json: { initialized: true, overrides: {} } });
    if (pathname === "/api/lyrics/capabilities") return route.fulfill({ json: { lrclib: true, unison: false } });
    if (pathname === "/api/lyrics/lookup") {
      const recording = lyricLookupRequest.parse(request.postDataJSON());
      return route.fulfill({ json: await lookup(recording, AbortSignal.timeout(2000)) });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${origin}/tests/browser/fixtures/playlist-import.html`);
  await openFixtureRecording(page);
  await page.getByRole("button", { name: "Lyrics source", exact: true }).click();
  await page.getByRole("button", { name: "Look up lyrics on LRCLIB" }).click();
  await expect(page.getByRole("radio", { name: "LRCLIB", exact: true })).toHaveAccessibleDescription(/Partial timing/);
  await page.getByRole("button", { name: "Back to lyrics" }).click();
  const active = page.locator(".lyric-active");
  for (const [seconds, text] of [[1.4, "First phrase"], [8, null], [11.5, "Closing phrase"]] as const) {
    await page.locator("audio").evaluate((audio, time) => {
      if (!(audio instanceof HTMLAudioElement)) throw new Error("The audio player is missing");
      audio.currentTime = time;
    }, seconds);
    if (text === null) {
      await expect(active).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Fixture title", exact: true })).toBeVisible();
    } else await expect(active).toHaveText(text);
  }
  await page.getByText("Read lyrics", { exact: true }).click();
  await expect(page.locator(".demo-transcript p")).toHaveText(["First phrase", verse, "Closing phrase"]);
});
