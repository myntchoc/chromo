export type MusicKitInstance = {
  authorize: () => Promise<string | undefined>;
};

type MusicKit = {
  configure: (config: { developerToken: string; app: { name: string } }) => Promise<MusicKitInstance>;
};

const sdkUrl = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";
const sdk = () => (window as Window & { MusicKit?: MusicKit }).MusicKit;
let loading: Promise<MusicKit> | undefined;

function loadMusicKit() {
  const musicKit = sdk();
  if (musicKit) return Promise.resolve(musicKit);
  if (loading) return loading;

  const script = document.createElement("script");
  script.src = sdkUrl;
  script.async = true;
  loading = new Promise<MusicKit>((resolve, reject) => {
    const listeners = new AbortController();
    const timeout = window.setTimeout(fail, 15_000);

    function finish() {
      window.clearTimeout(timeout);
      listeners.abort();
    }

    function fail() {
      finish();
      script.remove();
      reject(new Error("Apple Music could not load. Try again."));
    }

    document.addEventListener("musickitloaded", () => {
      const loaded = sdk();
      if (!loaded) return fail();
      finish();
      resolve(loaded);
    }, { signal: listeners.signal });
    script.addEventListener("error", fail, { signal: listeners.signal });
    document.head.appendChild(script);
  }).finally(() => { loading = undefined; });
  return loading;
}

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
