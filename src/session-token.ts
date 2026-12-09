export async function readSessionToken(getToken: () => Promise<string | null>, signal: AbortSignal) {
  signal.throwIfAborted();
  const listener = new AbortController();
  try {
    return await new Promise<string | null>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true, signal: listener.signal });
      getToken().then(resolve, reject);
    });
  } finally {
    listener.abort();
  }
}
