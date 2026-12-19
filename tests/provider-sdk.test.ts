import { afterEach, expect, test, vi } from "vitest";
import { prepareAppleMusic } from "../src/studio/apple-authorization";
import { prepareYoutubeAuthorization } from "../src/studio/youtube-authorization";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

for (const provider of ["apple", "youtube"]) {
  for (const failure of ["error", "timeout", "missing global"]) {
    test(`${provider} shares pending loads and retries after ${failure}`, async () => {
      vi.useFakeTimers();
      const scripts: Array<EventTarget & { remove: () => void }> = [];
      const document = Object.assign(new EventTarget(), {
        createElement: () => Object.assign(new EventTarget(), { remove: vi.fn() }),
        head: { appendChild: (script: typeof scripts[number]) => scripts.push(script) },
      });
      const window = { setTimeout, clearTimeout };
      vi.stubGlobal("document", document);
      vi.stubGlobal("window", window);
      const apple = provider === "apple";
      const prepare = apple ? prepareAppleMusic : prepareYoutubeAuthorization;
      const signal = new AbortController().signal;
      const load = () => prepare("fixture", signal);
      const ready = () => apple ? document.dispatchEvent(new Event("musickitloaded"))
        : scripts.at(-1)?.dispatchEvent(new Event("load"));
      const first = Promise.allSettled([load(), load()]);
      expect(scripts).toHaveLength(1);
      if (failure === "error") scripts[0]?.dispatchEvent(new Event("error"));
      else if (failure === "timeout") vi.advanceTimersByTime(15000);
      else ready();
      expect((await first).map((r) => r.status)).toEqual(["rejected", "rejected"]);
      expect(scripts[0]?.remove).toHaveBeenCalledOnce();
      const retry = load();
      expect(scripts).toHaveLength(2);
      Object.assign(window, apple ? { MusicKit: { configure: async () => ({ authorize: async () => "fixture" }) } }
        : { google: { accounts: { oauth2: {} } } });
      ready();
      await expect(retry).resolves.toBeDefined();
      await expect(load()).resolves.toBeDefined();
      expect(scripts).toHaveLength(2);
      expect(vi.getTimerCount()).toBe(0);
    });
  }
}
