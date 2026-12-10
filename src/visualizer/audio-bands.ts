export type AudioBands = readonly [number, number, number];
export const restingBands: AudioBands = [0, 0, 0];
export const stripeLimits = [
  { name: "Bass", rest: 16, peak: 26 },
  { name: "Mids", rest: 18, peak: 30 },
  { name: "Treble", rest: 15, peak: 26 },
] as const;

export function stripeHeight(rest: number, peak: number, level: number): number {
  const clamped = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
  return rest + (peak - rest) * clamped;
}

export function extractBands(data: Float32Array, sampleRate: number, fftSize: number): AudioBands {
  const peaks: [number, number, number] = [-75, -75, -75];
  for (const [index, value] of data.entries()) {
    const frequency = index * sampleRate / fftSize;
    if (frequency < 38) continue;
    if (frequency >= 10_000) break;
    const band = frequency < 190 ? 0 : frequency < 2200 ? 1 : 2;
    if (Number.isFinite(value)) peaks[band] = Math.max(peaks[band], value);
  }
  const level = (decibels: number) => Math.min(1, (decibels + 75) / 58);
  return [level(peaks[0]), level(peaks[1]), level(peaks[2])];
}

export function audioMeter() {
  let context: AudioContext | undefined;
  let analyser: AnalyserNode | undefined;
  let data: Float32Array<ArrayBuffer> | undefined;
  let source: MediaElementAudioSourceNode | undefined;
  let closed = false;

  return {
    async start(audio: HTMLAudioElement) {
      if (closed || typeof AudioContext === "undefined") return;
      try {
        context ??= new AudioContext();
        await context.resume();
        if (closed || source || context.state !== "running") return;
        const node = context.createAnalyser();
        node.fftSize = 4096;
        node.smoothingTimeConstant = 0.76;
        node.connect(context.destination);
        data = new Float32Array(node.frequencyBinCount);
        source = context.createMediaElementSource(audio);
        source.connect(node);
        analyser = node;
      } catch {
        if (source && context && !analyser) {
          try { source.connect(context.destination); } catch { /* The media graph is already unavailable. */ }
        }
      }
    },
    read(): AudioBands {
      if (context?.state !== "running" || !analyser || !data) return restingBands;
      analyser.getFloatFrequencyData(data);
      return extractBands(data, context.sampleRate, analyser.fftSize);
    },
    close() {
      closed = true;
      source?.disconnect();
      analyser?.disconnect();
      if (context && context.state !== "closed") void context.close().catch(() => undefined);
    },
  };
}
