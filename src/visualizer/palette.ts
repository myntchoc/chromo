export type Rgb = readonly [number, number, number];
export type ThemeRecipe = "blue-hour" | "paper-sun" | "afterimage";
export type MascotPalette = { body: string; face: string; shade: string; accent: string; eye: string; outline: string };
export const mascotPalettes: Record<ThemeRecipe, MascotPalette> = {
  "blue-hour": { body: "#617FC8", face: "#AFC5FF", shade: "#334981", accent: "#91F1FA", eye: "#F3F7FF", outline: "#101932" },
  "paper-sun": { body: "#AD6446", face: "#E8A777", shade: "#794231", accent: "#FFE0A1", eye: "#FFF7EA", outline: "#442D27" },
  afterimage: { body: "#C65F9D", face: "#F29DCA", shade: "#48213B", accent: "#FFE48F", eye: "#FFF4FF", outline: "#321431" },
};

export function isThemeRecipe(value: string | null): value is ThemeRecipe {
  return value !== null && Object.hasOwn(mascotPalettes, value);
}

type Palette = {
  surface: string;
  primary: string;
  muted: string;
  accent: string;
  badge: string;
  badgeInk: string;
  border: string;
  mascot: MascotPalette;
};

export type ArtworkProfile = { recipe: ThemeRecipe; palette: Palette };
const dark: Rgb = [16, 20, 30];
const light: Rgb = [252, 247, 238];

function mix(base: Rgb, tint: Rgb, amount: number): Rgb {
  return [
    Math.round(base[0] + (tint[0] - base[0]) * amount),
    Math.round(base[1] + (tint[1] - base[1]) * amount),
    Math.round(base[2] + (tint[2] - base[2]) * amount),
  ];
}

function luminance(rgb: Rgb) {
  const linear = (byte: number) => {
    const component = byte / 255;
    return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}

export function ratio(a: Rgb, b: Rgb): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function readable(color: Rgb, bg: Rgb, minimum = 4.5): Rgb {
  const white: Rgb = [255, 255, 255];
  const black: Rgb = [0, 0, 0];
  const rescue = ratio(white, bg) > ratio(black, bg) ? white : black;
  for (let step = 0; step < 10; step++) {
    const swatch = mix(color, rescue, step / 10);
    if (ratio(swatch, bg) >= minimum) return swatch;
  }
  return rescue;
}

const hex = (rgb: Rgb) => `#${rgb.map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
const chroma = (rgb: Rgb) => Math.max(...rgb) - Math.min(...rgb);

export function artworkProfile(pixels: Uint8ClampedArray): ArtworkProfile | undefined {
  const bins = new Map<number, { count: number; red: number; green: number; blue: number }>();
  let area = 0;
  let lightness = 0;
  for (let pixel = 0; pixel + 3 < pixels.length; pixel += 4) {
    const alpha = pixels[pixel + 3] ?? 0;
    if (alpha < 160) continue;
    const red = pixels[pixel] ?? 0;
    const green = pixels[pixel + 1] ?? 0;
    const blue = pixels[pixel + 2] ?? 0;
    const key = ((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5);
    const bucket = bins.get(key) ?? { count: 0, red: 0, green: 0, blue: 0 };
    bucket.count += 1;
    bucket.red += red;
    bucket.green += green;
    bucket.blue += blue;
    bins.set(key, bucket);
    area += 1;
    lightness += luminance([red, green, blue]);
  }
  if (!area) return;

  const swatches = [...bins.values()].map(({ count, red, green, blue }) => ({
    count, color: [Math.round(red / count), Math.round(green / count), Math.round(blue / count)] satisfies Rgb,
  }));
  swatches.sort((a, b) => b.count * (1 + chroma(b.color) / 125) - a.count * (1 + chroma(a.color) / 125));
  const base = swatches[0]?.color ?? dark;
  const accent = swatches.find(({ color, count }) => count >= Math.max(1, area / 40) &&
    Math.hypot(color[0] - base[0], color[1] - base[1], color[2] - base[2]) > 62)?.color ?? base;
  const bright = lightness / area > 0.39;
  const recipe = chroma(base) > 142 ? "afterimage" : bright ? "paper-sun" : "blue-hour";
  const surface = mix(bright ? light : dark, base, bright ? 0.14 : 0.2);
  const ink = readable(bright ? dark : light, surface, 7);
  const inkMuted = readable(mix(ink, base, 0.4), surface);
  const lyric = readable(mix(accent, ink, 0.25), surface);
  const badge = mix(accent, bright ? light : dark, 0.22);
  const body = readable(mix(base, accent, 0.28), surface, 3);
  const face = readable(mix(base, bright ? dark : light, 0.4), surface, 3);
  const eye = readable(bright ? light : dark, face, 3);
  const outline = readable(bright ? dark : light, eye, 4.5);

  return { recipe, palette: {
    surface: hex(surface), primary: hex(ink), muted: hex(inkMuted), accent: hex(lyric),
    badge: hex(badge), badgeInk: hex(readable(ink, badge)), border: hex(readable(base, surface, 3)),
    mascot: {
      body: hex(body), face: hex(face), shade: hex(mix(body, surface, 0.32)), accent: hex(readable(accent, body, 3)),
      eye: hex(eye), outline: hex(outline),
    },
  } };
}

type SleeveColors = Omit<Palette, "mascot" | "badge" | "badgeInk">;
const sleevePresets: Record<ThemeRecipe, SleeveColors> = {
  "blue-hour": { surface: "#12182b", primary: "#f4f0ff", muted: "#b3bfe4", accent: "#b7c8f9", border: "#455474" },
  "paper-sun": { surface: "#f4e6d1", primary: "#2c2219", muted: "#6f5142", accent: "#652d22", border: "#ac7862" },
  afterimage: { surface: "#30142d", primary: "#f9f0ff", muted: "#ddb9da", accent: "#ffe48f", border: "#9a6290" },
};

function colorChannels(color: string): Rgb {
  if (color.startsWith("#")) {
    return [
      Number.parseInt(color.slice(1, 3), 16),
      Number.parseInt(color.slice(3, 5), 16),
      Number.parseInt(color.slice(5, 7), 16),
    ];
  }
  const [red, green, blue] = color.match(/\d+/g) ?? [];
  return [Number(red), Number(green), Number(blue)];
}

export function listeningColors(recipe: ThemeRecipe, generated: Palette | undefined, lighting: string) {
  const sleeve = generated ?? sleevePresets[recipe];
  const surface = colorChannels(sleeve.surface);
  const primary = colorChannels(sleeve.primary);
  const accent = colorChannels(sleeve.accent);
  const tint = colorChannels(lighting);
  const lightScheme = luminance(surface) > .45;
  const vivid = chroma(tint) > 60;
  const page = mix(surface, tint, lightScheme ? (vivid ? .11 : .08) : .17);
  const header = mix(page, tint, lightScheme ? (vivid ? .14 : .09) : .13);
  const transport = mix(page, tint, lightScheme && !vivid ? .13 : .24);
  const menu = mix(page, primary, .065);
  const limitingSurface = [header, transport, menu].reduce((limit, next) => {
    const order = luminance(next) - luminance(limit);
    return (lightScheme ? order < 0 : order > 0) ? next : limit;
  }, page);
  const control = readable(mix(accent, tint, .64), limitingSurface, 6);
  return {
    scheme: lightScheme ? "light" : "dark",
    page: hex(page), header: hex(header), transport: hex(transport), menu: hex(menu),
    ink: hex(readable(primary, limitingSurface, 7)),
    muted: hex(readable(colorChannels(sleeve.muted), limitingSurface, 4.8)),
    accent: hex(control), "accent-ink": hex(readable(primary, control, 7)),
    border: hex(readable(colorChannels(sleeve.border), limitingSurface, 3.4)),
  };
}
