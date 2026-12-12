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
  ["TYPOGRAPHY_MUSICBRAINZ_ACCESS", (value) => value === "noncommercial" || value === "commercial-approved"],
  ["TYPOGRAPHY_MUSICBRAINZ_CONTACT", (value) => {
    const url = URL.parse(value);
    return url?.protocol === "https:" && url.href.length <= 200 && !url.username && !url.password;
  }],
]);

export function expectedPreviousBindings(configured, active) {
  return Object.fromEntries(Object.entries(configured).filter(([name, binding]) =>
    Object.hasOwn(active, name) || binding.type !== "plain_text" ||
    !approvedAdditions.get(name)?.(binding.value)));
}
