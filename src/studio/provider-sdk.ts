export function providerSdk<T>(url: string, read: () => T | undefined, ready: "load" | "musickitloaded", error: string) {
  let loading: Promise<T> | undefined;
  return () => {
    const sdk = read();
    if (sdk) return Promise.resolve(sdk);
    if (loading) return loading;

    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    loading = new Promise<T>((resolve, reject) => {
      const listeners = new AbortController();
      const timeout = window.setTimeout(fail, 15_000);
      function finish() {
        window.clearTimeout(timeout);
        listeners.abort();
      }
      function fail() {
        finish();
        script.remove();
        reject(new Error(error));
      }
      const target = ready === "load" ? script : document;
      target.addEventListener(ready, () => {
        const loaded = read();
        if (!loaded) return fail();
        finish();
        resolve(loaded);
      }, { signal: listeners.signal });
      script.addEventListener("error", fail, { signal: listeners.signal });
      document.head.appendChild(script);
    }).finally(() => { loading = undefined; });
    return loading;
  };
}
