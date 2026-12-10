import type { AlbumFont } from "./album-fonts";

export type CoverComposition = ReturnType<typeof coverComposition>;

export function coverComposition(pixels: Uint8ClampedArray, width: number) {
  const height = pixels.length / 4 / width;
  const light = new Float32Array(width * height);
  let minimum = 1;
  let maximum = 0;
  let chromatic = 0;
  let red = 0;
  let green = 0;
  let blue = 0;
  for (let i = 0; i < light.length; i++) {
    const alpha = (pixels[i * 4 + 3] ?? 0) / 255;
    const r = pixels[i * 4] ?? 0;
    const g = pixels[i * 4 + 1] ?? 0;
    const b = pixels[i * 4 + 2] ?? 0;
    const value = ((r * .2126 + g * .7152 + b * .0722) / 255) * alpha;
    if (alpha > .65 && Math.max(r, g, b) - Math.min(r, g, b) > 88) {
      chromatic++;
      red += r;
      green += g;
      blue += b;
    }
    light[i] = value;
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  let edges = 0;
  let weight = 0;
  let focalX = 0;
  let focalY = 0;
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const index = y * width + x;
      const value = light[index] ?? 0;
      const difference = Math.max(Math.abs(value - (light[index + 1] ?? 0)), Math.abs(value - (light[index + width] ?? 0)));
      if (difference < .12) continue;
      edges++;
      weight += difference;
      focalX += difference * (x + .5);
      focalY += difference * (y + .5);
    }
  }
  const accentArea = chromatic / light.length;
  const accentLight = accentArea >= .004 && accentArea <= .22
    ? `rgb(${Math.round(red / chromatic)} ${Math.round(green / chromatic)} ${Math.round(blue / chromatic)})`
    : undefined;
  return {
    accentLight,
    contrast: maximum - minimum,
    density: edges / ((width - 1) * (height - 1)),
    focusX: weight ? focalX / weight / width : .5,
    focusY: weight ? focalY / weight / height : .5,
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function coverTreatment({ accentLight, contrast, density, focusX, focusY }: CoverComposition) {
  // Strong detail on an otherwise open cover can carry a larger artwork panel.
  const open = clamp(1 - density / .32, 0, 1) * clamp((contrast - .20) / .48, 0, 1);
  const stillness = clamp(density / .28, 0, 1);
  const alignment = open < .30 ? "start" : focusX < .45 ? "start" : focusX > .55 ? "end" : "center";
  const font: AlbumFont | undefined = density > .26 || (open > .55 && alignment !== "center")
    ? "sans" : open > .43 ? "serif" : undefined;
  return {
    font,
    coverWidth: Math.round(228 + 136 * open),
    railShare: Math.round(26 + 11 * open),
    portraitWidth: Math.round(64 + 88 * open),
    lightX: Math.round(clamp(focusX, .18, .82) * 100),
    lightY: Math.round(clamp(focusY, .18, .82) * 100),
    lightStrength: Math.round(9 + 19 * open + (accentLight ? 12 : 0)),
    accentLight,
    alignment,
    cueMotion: 1 - .65 * stillness,
  };
}

export function albumTitle(title: string) {
  return title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

// Normalized thumbnails retain both color and its placement. Comparing each 3×3
// block tolerates small resampling differences while rejecting alternate artwork.
export function coverSignature(pixels: Uint8ClampedArray, size: number) {
  const blocks = 12;
  const side = size / blocks;
  const signature = new Uint8Array(blocks * blocks * 4);
  for (let y = 0; y < blocks; y++) {
    for (let x = 0; x < blocks; x++) {
      for (let channel = 0; channel < 4; channel++) {
        let sum = 0;
        for (let row = 0; row < side; row++) {
          for (let col = 0; col < side; col++) {
            sum += pixels[((y * side + row) * size + x * side + col) * 4 + channel] ?? 0;
          }
        }
        signature[(y * blocks + x) * 4 + channel] = Math.round(sum / (side * side));
      }
    }
  }
  return signature;
}

export function sameCover(first: Uint8Array, second: Uint8Array) {
  if (first.length !== second.length || !first.length) return false;
  let total = 0;
  let outliers = 0;
  for (let i = 0; i < first.length; i++) {
    const difference = Math.abs((first[i] ?? 0) - (second[i] ?? 0));
    total += difference;
    if (difference > 24) outliers++;
  }
  return total / first.length <= 5 && outliers / first.length <= .025;
}
