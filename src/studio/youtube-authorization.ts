import { providerSdk } from "./provider-sdk";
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

const loadGoogleOAuth = providerSdk(
  "https://accounts.google.com/gsi/client",
  () => (window as Window & { google?: { accounts?: { oauth2?: GoogleOAuth } } }).google?.accounts?.oauth2,
  "load", "Google authorization could not load. Try again.",
);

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
