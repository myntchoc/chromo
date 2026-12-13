import { describe, expect, it, vi } from "vitest";
import { createLrcRedLookup } from "../server/lrc-red";
import { lyricsTier } from "../shared/lyric-timeline";

const query = { title: "Fixture", artist: "Example", album: "Album", durationMs: 200_000 };
const email = "lyrics@example.test";
const track = { isrc: "USABC2412345", title: "Fixture", artist: "Example", duration: 200 };

describe("lrc.red lookup", () => {
  it("matches title, artist and duration before retrieving the word-timed file", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ hits: [{ ...track, duration: 180 }, track] }))
      .mockResolvedValueOnce(new Response(
        '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://itunes.apple.com/lyric-ttml-extensions"><body><div><p begin="1s" end="3s">' +
        '<span begin="1s" end="2s">Some</span> <span begin="2s" end="3s">words</span></p></div></body></tt>',
      ));
    const result = await createLrcRedLookup(fetcher)(query, email, new AbortController().signal);
    expect(result.kind).toBe("match");
    if (result.kind === "match") expect(lyricsTier(result.lyrics)).toBe("word");
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://lrc.red/search.json?q=Fixture+Example", "https://lrc.red/s/USABC2412345.ttml",
    ]);
    for (const [, options] of fetcher.mock.calls) {
      expect(new Headers(options?.headers).get("user-agent")).toContain(`https://chromo.live; ${email}`);
    }
  });

  it("skips an ambiguous recording and does not download a lyric file", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      hits: [track, { ...track, isrc: "USABC2412346" }],
    }));
    expect(await createLrcRedLookup(fetcher)(query, email, new AbortController().signal)).toEqual({ kind: "no_match" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
