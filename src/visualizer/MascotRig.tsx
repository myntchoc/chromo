import { useEffect, useState } from "react";
import { type AudioBands, stripeHeight, stripeLimits } from "./audio-bands";
import type { MascotPalette } from "./palette";

type Layer =
  | { kind: "shape"; id: string; path: string; role: keyof MascotPalette }
  | { kind: "stripe"; id: string; band: number; x: number; y: number; width: number; height: number; radius: number; angle: number };

const fillRoles = new Map<string, keyof MascotPalette>([
  ["#7840CC", "body"], ["#AF79EE", "face"], ["#4A298E", "shade"],
  ["#52DBEB", "accent"], ["#FFF7FF", "eye"], ["#181030", "outline"],
]);

function readLayers(source: string, width: number, height: number): Layer[] | undefined {
  const svg = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  if (svg.localName !== "svg" || svg.getAttribute("viewBox") !== `0 0 ${width} ${height}`) return;
  const layers: Layer[] = [];
  for (const layer of svg.querySelectorAll("path, rect[id]")) {
    if (layer.localName === "path") {
      const path = layer.getAttribute("d");
      const role = fillRoles.get(layer.getAttribute("fill")?.toUpperCase() ?? "");
      if (!path || !role) return;
      layers.push({ kind: "shape", id: layer.id, path, role });
      continue;
    }
    const band = stripeLimits.findIndex(({ name }) => layer.id === name);
    const numbers = ["x", "y", "width", "height", "rx"].map((name) => Number.parseFloat(layer.getAttribute(name) ?? ""));
    const [x = NaN, y = NaN, barWidth = NaN, barHeight = NaN, radius = NaN] = numbers;
    const rotation = /^rotate\((-?\d+(?:\.\d+)?) /.exec(layer.getAttribute("transform") ?? "");
    const angle = Number(rotation?.[1]);
    if (band < 0 || !numbers.every(Number.isFinite) || !Number.isFinite(angle)) return;
    const radians = angle * Math.PI / 180;
    layers.push({ kind: "stripe", id: layer.id, band,
      x: x + Math.cos(radians) * barWidth / 2, y: y + Math.sin(radians) * barWidth / 2,
      width: barWidth, height: barHeight, radius, angle,
    });
  }
  return layers.filter(({ kind }) => kind === "stripe").length === stripeLimits.length ? layers : undefined;
}

export function MascotRig({ source, fallback, width, height, palette, bands }: {
  source?: string;
  fallback?: string;
  width: number;
  height: number;
  palette: MascotPalette;
  bands: AudioBands;
}) {
  const [layers, setLayers] = useState<Layer[]>();
  useEffect(() => {
    if (!source) return;
    const abort = new AbortController();
    fetch(source, { signal: abort.signal }).then(async (response) => {
      if (!response.ok) return;
      const parsed = readLayers(await response.text(), width, height);
      if (!abort.signal.aborted) setLayers(parsed);
    }).catch(() => undefined);
    return () => abort.abort();
  }, [source, width, height]);

  if (!layers) return fallback ? <img src={fallback} width={width} height={height} alt="" /> : null;

  return <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
    {layers.map((layer) => {
      if (layer.kind === "shape") return <path key={layer.id} d={layer.path} fill={palette[layer.role]} />;
      const limits = stripeLimits[layer.band];
      if (!limits) return null;
      const height = layer.height * stripeHeight(limits.rest, limits.peak, bands[layer.band] ?? 0) / limits.rest;
      return <g key={layer.id} transform={`translate(${layer.x} ${layer.y}) rotate(${layer.angle})`}>
        <rect data-band={limits.name} x={-layer.width / 2} y={0} width={layer.width} height={height}
          rx={layer.radius} fill={palette.accent} opacity={0.68} />
      </g>;
    })}
  </svg>;
}
