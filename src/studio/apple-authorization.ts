import { providerSdk } from "./provider-sdk";

export type MusicKitInstance = {
  authorize: () => Promise<string | undefined>;
};

type MusicKit = {
  configure: (config: { developerToken: string; app: { name: string } }) => Promise<MusicKitInstance>;
};

const loadMusicKit = providerSdk(
  "https://js-cdn.music.apple.com/musickit/v3/musickit.js",
  () => (window as Window & { MusicKit?: MusicKit }).MusicKit,
  "musickitloaded", "Apple Music could not load. Try again.",
);

export async function prepareAppleMusic(developerToken: string, signal: AbortSignal) {
  try {
    const musicKit = await loadMusicKit();
    signal.throwIfAborted();
    return await musicKit.configure({ developerToken, app: { name: "Chromo" } });
  } catch {
    signal.throwIfAborted();
    throw new Error("Apple Music could not initialize. Try again.");
  }
}

export async function authorizeAppleMusic(music: MusicKitInstance, signal: AbortSignal) {
  let token: string | undefined;
  try {
    token = await music.authorize();
  } catch {
    throw new Error("Apple Music authorization failed. Try again.");
  }
  signal.throwIfAborted();
  if (typeof token !== "string" || !token) throw new Error("Apple Music authorization was canceled.");
  return token;
}
