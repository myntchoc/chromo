export function matchesExportDuration(actualSeconds: number, expectedMs?: number): boolean {
  return Number.isFinite(actualSeconds) && actualSeconds > 0 &&
    (expectedMs === undefined || Math.abs(Math.round(actualSeconds * 1000) - expectedMs) <= 2000);
}

export async function localAudioDuration(file: File, signal: AbortSignal): Promise<number> {
  signal.throwIfAborted();
  const audio = document.createElement("audio");
  audio.preload = "metadata";
  const source = URL.createObjectURL(file);
  const listeners = new AbortController();
  try {
    return await new Promise<number>((resolve, reject) => {
      audio.addEventListener("loadedmetadata", () => resolve(audio.duration), { once: true, signal: listeners.signal });
      audio.addEventListener("error", () => reject(new Error("Choose a recording this browser can read.")), { once: true, signal: listeners.signal });
      signal.addEventListener("abort", () => reject(signal.reason), { once: true, signal: listeners.signal });
      audio.src = source;
    });
  } finally {
    listeners.abort();
    audio.removeAttribute("src");
    audio.load();
    URL.revokeObjectURL(source);
  }
}
