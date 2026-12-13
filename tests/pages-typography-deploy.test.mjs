import { describe, expect, it } from "vitest";
import { assertTavilySecret, expectedPreviousBindings, typographyQueues } from "../scripts/pages-typography-deploy.mjs";

describe("typography release configuration", () => {
  it("carries only the matching queue for the Pages environment", () => {
    const config = { queue_producers: { TYPOGRAPHY_RECOGNITION_QUEUE: { name: "chromo-typography-preview" } } };
    expect(typographyQueues({}, "preview")).toEqual([]);
    expect(typographyQueues(config, "preview")).toEqual([
      { binding: "TYPOGRAPHY_RECOGNITION_QUEUE", queue: "chromo-typography-preview" },
    ]);
    expect(() => typographyQueues(config, "production")).toThrow("Unexpected production Pages queue binding");
    expect(() => typographyQueues({ queue_producers: {
      ...config.queue_producers, UNEXPECTED: { name: "unrelated" },
    } }, "preview")).toThrow("Unexpected preview Pages queue binding");
  });

  it("permits encrypted Tavily binding additions and removals and rejects plaintext", () => {
    const configured = { TAVILY_API_KEY: { type: "secret_text" } };
    expect(expectedPreviousBindings(configured, {})).toEqual({});
    expect(expectedPreviousBindings(configured, configured)).toEqual(configured);
    expect(expectedPreviousBindings({}, configured)).toEqual(configured);
    expect(() => assertTavilySecret({ TAVILY_API_KEY: { type: "plain_text" } }))
      .toThrow("TAVILY_API_KEY must be an encrypted Pages binding");
    expect(() => expectedPreviousBindings({ TAVILY_API_KEY: { type: "plain_text" } }, {}))
      .toThrow("TAVILY_API_KEY must be an encrypted Pages binding");
  });

  it("allows approved initial feature settings without hiding existing binding changes", () => {
    const active = { TYPOGRAPHY_MUSICBRAINZ_ACCESS: { type: "plain_text", value: "commercial-approved" } };
    const configured = {
      ENABLE_SPOTIFY_PLAYLIST_IMPORT: { type: "plain_text", value: "true" },
      ENABLE_YOUTUBE_ALBUM_ARTWORK: { type: "plain_text", value: "true" },
      TYPOGRAPHY_MUSICBRAINZ_ACCESS: { type: "plain_text", value: "noncommercial" },
      TYPOGRAPHY_MUSICBRAINZ_CONTACT: { type: "plain_text", value: "https://chromo.live/" },
      UNRELATED: { type: "plain_text", value: "true" },
    };
    expect(expectedPreviousBindings(configured, active)).toEqual({
      TYPOGRAPHY_MUSICBRAINZ_ACCESS: configured.TYPOGRAPHY_MUSICBRAINZ_ACCESS,
      UNRELATED: configured.UNRELATED,
    });
    expect(expectedPreviousBindings({
      ENABLE_SPOTIFY_PLAYLIST_IMPORT: { type: "secret_text" },
      TYPOGRAPHY_MUSICBRAINZ_CONTACT: { type: "plain_text", value: "http://chromo.live/" },
    }, {})).toEqual({
      ENABLE_SPOTIFY_PLAYLIST_IMPORT: { type: "secret_text" },
      TYPOGRAPHY_MUSICBRAINZ_CONTACT: { type: "plain_text", value: "http://chromo.live/" },
    });
  });
});
