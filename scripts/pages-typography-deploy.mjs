import assert from "node:assert/strict";

const bindingName = "TYPOGRAPHY_RECOGNITION_QUEUE";

export function typographyQueues(settings, environment) {
  const entries = Object.entries(settings.queue_producers ?? {});
  if (!entries.length) return [];
  const queue = `chromo-typography-${environment}`;
  assert.ok(entries.length === 1 && entries[0][0] === bindingName && entries[0][1]?.name === queue,
    `Unexpected ${environment} Pages queue binding`);
  return [{ binding: bindingName, queue }];
}

const approvedAdditions = new Map([
  ["ENABLE_SPOTIFY_PLAYLIST_IMPORT", (value) => value === "true"],
  ["ENABLE_YOUTUBE_ALBUM_ARTWORK", (value) => value === "true"],
  ["TYPOGRAPHY_MUSICBRAINZ_ACCESS", (value) => value === "noncommercial" || value === "commercial-approved"],
  ["TYPOGRAPHY_MUSICBRAINZ_CONTACT", (value) => {
    const url = URL.parse(value);
    return url?.protocol === "https:" && url.href.length <= 200 && !url.username && !url.password;
  }],
]);

export function assertTavilySecret(bindings) {
  assert.ok(!bindings?.TAVILY_API_KEY || bindings.TAVILY_API_KEY.type === "secret_text",
    "TAVILY_API_KEY must be an encrypted Pages binding");
}

export function expectedPreviousBindings(configured, active) {
  assertTavilySecret(configured);
  assertTavilySecret(active);
  const expected = Object.fromEntries(Object.entries(configured).filter(([name, binding]) => {
    if (Object.hasOwn(active, name)) return true;
    if (name === "TAVILY_API_KEY") return false;
    return binding.type !== "plain_text" || !approvedAdditions.get(name)?.(binding.value);
  }));
  // The previous deployment still has its own encrypted binding when the project removes it.
  if (!configured.TAVILY_API_KEY && active.TAVILY_API_KEY) expected.TAVILY_API_KEY = active.TAVILY_API_KEY;
  return expected;
}
