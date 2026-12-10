import { youtubeReadScope } from "../../shared/playlists";

type GoogleOAuth = {
  initCodeClient: (config: {
    client_id: string;
    include_granted_scopes: boolean;
    scope: string;
    ux_mode: "popup";
    callback: (result: { code?: string; error?: string }) => void;
    error_callback: (error: { type: string }) => void;
  }) => { requestCode: () => void };
};

export type RequestYoutubeCode = (signal: AbortSignal) => Promise<string>;

const sdk = () => (window as Window & { google?: { accounts?: { oauth2?: GoogleOAuth } } }).google?.accounts?.oauth2;
let loading: Promise<GoogleOAuth> | undefined;

function loadGoogleOAuth() {
  const auth = sdk();
  if (auth) return Promise.resolve(auth);
  if (loading) return loading;
  const script = document.createElement("script");
  script.src = "https://accounts.google.com/gsi/client";
  script.async = true;
  loading = new Promise<GoogleOAuth>((resolve, reject) => {
    const listeners = new AbortController();
    const timeout = window.setTimeout(fail, 15_000);
    function finish() {
      window.clearTimeout(timeout);
      listeners.abort();
    }
    function fail() {
      finish();
      script.remove();
      reject(new Error("Google authorization could not load. Try again."));
    }
    script.addEventListener("load", () => {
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

export async function prepareYoutubeAuthorization(clientId: string, signal: AbortSignal): Promise<RequestYoutubeCode> {
  const auth = await loadGoogleOAuth();
  signal.throwIfAborted();
  return (signal) => new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const listener = new AbortController();
    const fail = (message: string) => {
      listener.abort();
      reject(new Error(message));
    };
    signal.addEventListener("abort", () => {
      listener.abort();
      reject(signal.reason);
    }, { signal: listener.signal });
    try {
      auth.initCodeClient({
        client_id: clientId,
        include_granted_scopes: false,
        scope: youtubeReadScope,
        ux_mode: "popup",
        callback: ({ code, error }) => {
          if (signal.aborted) return;
          if (!code || error) return fail("YouTube authorization was not granted.");
          listener.abort();
          resolve(code);
        },
        error_callback: ({ type }) => fail(type === "popup_closed" ? "YouTube authorization was canceled."
          : "Google's authorization window could not open. Try again."),
      }).requestCode();
    } catch {
      fail("YouTube authorization could not start. Try again.");
    }
  });
}
