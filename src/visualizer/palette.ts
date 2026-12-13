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

export type ArtworkProfile = {
  recipe: ThemeRecipe;
  palette: Palette;
  dominant: string;
  accentLight?: string;
  backdrop?: readonly [main: string, accent: string];
};
const dark: Rgb = [16, 16, 16];
const light: Rgb = [248, 248, 248];
const lightPaletteThreshold = 0.39;

function mix(base: Rgb, tint: Rgb, amount: number): Rgb {
  return [
    Math.round(base[0] + (tint[0] - base[0]) * amount),
    Math.round(base[1] + (tint[1] - base[1]) * amount),
    Math.round(base[2] + (tint[2] - base[2]) * amount),
  ];
}

function linear(byte: number) {
  const component = byte / 255;
  return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: Rgb) {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function oklab([red, green, blue]: Rgb): Rgb {
  const r = linear(red);
  const g = linear(green);
  const b = linear(blue);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  return [
    .2104542553 * l + .7936177850 * m - .0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + .4505937099 * s,
    .0259040371 * l + .7827717662 * m - .8086757660 * s,
  ];
}

function fromOklab(lightness: number, a: number, b: number): Rgb {
  const l = (lightness + .3963377774 * a + .2158037573 * b) ** 3;
  const m = (lightness - .1055613458 * a - .0638541728 * b) ** 3;
  const s = (lightness - .0894841775 * a - 1.2914855480 * b) ** 3;
  const channel = (value: number) => {
    const bounded = Math.max(0, Math.min(1, value));
    return Math.round(255 * (bounded <= .0031308 ? 12.92 * bounded : 1.055 * bounded ** (1 / 2.4) - .055));
  };
  return [channel(4.0767416621 * l - 3.3077115913 * m + .2309699292 * s),
    channel(-1.2684380046 * l + 2.6097574011 * m - .3413193965 * s),
    channel(-.0041960863 * l - .7034186147 * m + 1.7076147010 * s)];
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
  const hueBuckets = Array.from({ length: 12 }, () => 0);
  const hues: { hue: number; color: Rgb }[] = [];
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
    const color: Rgb = [red, green, blue];
    lightness += luminance(color);
    const [, a, b] = oklab(color);
    if (Math.hypot(a, b) >= .025) {
      const hue = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
      const bucket = Math.floor(hue / 30);
      hueBuckets[bucket] = (hueBuckets[bucket] ?? 0) + 1;
      hues.push({ hue, color });
    }
  }
  if (!area) return;

  const swatches = [...bins.values()].map(({ count, red, green, blue }) => ({
    count, color: [Math.round(red / count), Math.round(green / count), Math.round(blue / count)] satisfies Rgb,
  }));
  swatches.sort((a, b) => b.count - a.count);
  const dominant = swatches[0];
  let base = dominant?.color ?? dark;
  if (dominant && luminance(base) < .12 && chroma(base) < 25) {
    const prominentColor = swatches.find(({ color, count }) =>
      count >= Math.max(area * .06, dominant.count * .5) && chroma(color) >= 70 && luminance(color) <= .20);
    if (prominentColor) base = prominentColor.color;
  }
  const [baseL, baseA, baseB] = oklab(base);
  const candidates = swatches.flatMap(({ color, count }) => {
    if (count < Math.max(1, area * .0008)) return [];
    const [l, a, b] = oklab(color);
    const distance = Math.hypot(l - baseL, a - baseA, b - baseB);
    const chroma = Math.hypot(a, b);
    if (distance < .13 || chroma < .075) return [];
    return [{ color, score: Math.sqrt(count) * chroma * distance }];
  });
  const distinct = candidates.sort((a, b) => b.score - a.score)[0]?.color;
  const profile = paletteProfile(base, distinct, lightness / area > lightPaletteThreshold);
  const chromaticArea = hues.length;
  if (chromaticArea < area * .08) {
    return { ...profile, backdrop: [profile.dominant, profile.dominant] };
  }
  const distance = (a: number, b: number) => Math.abs((a - b + 540) % 360 - 180);
  const families = hueBuckets.map((count, index) => ({ count, hue: index * 30 + 15 })).sort((a, b) => b.count - a.count);
  const lead = families[0];
  if (!lead) return profile;
  const second = families.find(({ hue, count }) => distance(hue, lead.hue) >= 60 && count >= chromaticArea * .11);
  const familyColor = (center: number) => {
    let red = 0, green = 0, blue = 0, total = 0;
    for (const { hue, color } of hues) {
      if (distance(hue, center) > 24) continue;
      red += color[0];
      green += color[1];
      blue += color[2];
      total += 1;
    }
    return total ? hex([Math.round(red / total), Math.round(green / total), Math.round(blue / total)]) : profile.dominant;
  };
  const main = familyColor(lead.hue);
  return { ...profile, backdrop: [main, second ? familyColor(second.hue) : main] };
}

export function generatedPalette(identity: readonly string[]) {
  let hash = 0x811c9dc5;
  for (const character of JSON.stringify(identity)) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 0x01000193);
  }
  const channel = (shift: number) => 32 + Math.round(((hash >>> shift) & 255) * 0.75);
  const swatch: Rgb = [channel(0), channel(8), channel(16)];
  const bright = luminance(swatch) > lightPaletteThreshold;
  const base = bright ? swatch : mix(swatch, dark, 0.2);
  const accent = mix([base[2], base[0], base[1]], [248, 218, 166], 0.38);
  return paletteProfile(base, accent, bright);
}

function paletteProfile(base: Rgb, distinct: Rgb | undefined, bright: boolean): ArtworkProfile {
  const accent = distinct ?? base;
  const recipe = chroma(base) > 142 ? "afterimage" : bright ? "paper-sun" : "blue-hour";
  const surface = mix(bright ? light : dark, base, bright ? 0.22 : 0.3);
  const ink = readable(bright ? dark : light, surface, 7);
  const inkMuted = readable(mix(ink, base, 0.4), surface);
  const lyric = readable(mix(base, ink, 0.65), surface);
  const badge = mix(accent, bright ? light : dark, 0.22);
  const body = readable(mix(base, accent, 0.28), surface, 3);
  const face = readable(mix(base, bright ? dark : light, 0.4), surface, 3);
  const eye = readable(bright ? light : dark, face, 3);
  const outline = readable(bright ? dark : light, eye, 4.5);

  return { recipe, dominant: hex(base), accentLight: distinct && hex(distinct), palette: {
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

export function sleeveColors(palette: Palette | undefined) {
  return palette ? {
    "--sleeve": palette.surface, "--ink": palette.primary, "--lyric-muted": palette.muted,
    "--lyric-accent": palette.accent, "--lyric-badge": palette.badge, "--badge-ink": palette.badgeInk,
    "--crease": palette.border, "--focus": palette.accent,
  } : undefined;
}

export function backdropTones(
  recipe: ThemeRecipe, profile: ArtworkProfile | undefined, main: string, accent: string,
  chrome?: Pick<ReturnType<typeof listeningColors>, "ink" | "muted">,
) {
  const { surface, primary, muted, accent: lyric } = profile?.palette ?? sleevePresets[recipe];
  const bright = luminance(colorChannels(surface)) > .45;
  const foreground = [primary, muted, lyric, ...(chrome ? [chrome.ink, chrome.muted] : [])]
    .map((color) => luminance(colorChannels(color)));
  const limit = bright
    ? (Math.max(...foreground) + .05) * 4.6 - .05
    : (Math.min(...foreground) + .05) / 4.6 - .05;
  // The channel-weighted sRGB bound also holds where complementary lights overlap.
  const safe = (color: Rgb) => bright
    ? linear(.2126 * color[0] + .7152 * color[1] + .0722 * color[2]) >= limit
    : luminance(color) <= limit;
  const neutral: Rgb = bright ? [255, 255, 255] : [8, 8, 8];
  const tone = (color: Rgb) => {
    if (safe(color)) return hex(color);
    const [l, a, b] = oklab(color);
    const [neutralL] = oklab(neutral);
    let low = 0;
    let high = 1;
    let result = neutral;
    for (let step = 0; step < 8; step++) {
      const weight = (low + high) / 2;
      const candidate = fromOklab(neutralL + (l - neutralL) * weight, a, b);
      if (safe(candidate)) {
        result = candidate;
        low = weight;
      } else {
        high = weight;
      }
    }
    return hex(result);
  };
  const [lead, edge] = profile?.backdrop ?? [main, accent];
  const base = mix(colorChannels(surface), colorChannels(lead), profile?.backdrop ? .2 : 0);
  return {
    colors: [tone(base), tone(colorChannels(lead)), tone(colorChannels(edge))] as const,
    readable: (color: string) => safe(colorChannels(color)),
  };
}

export function artworkLighting({ palette, dominant, accentLight }: ArtworkProfile) {
  const surface = colorChannels(palette.surface);
  const foregrounds = [palette.primary, palette.muted, palette.accent].map(colorChannels);
  const compatibleWash = (color: string) => {
    const swatch = colorChannels(color);
    let safe = surface;
    for (let strength = .05; strength <= .46; strength += .05) {
      const next = mix(surface, swatch, strength);
      if (foregrounds.some((foreground) => ratio(foreground, next) < 4.52)) break;
      safe = next;
    }
    return hex(safe);
  };
  return {
    "--cover-light-base": compatibleWash(dominant),
    "--cover-light-accent": compatibleWash(accentLight ?? dominant),
  };
}

export function listeningColors(recipe: ThemeRecipe, generated: Palette | undefined, lighting: string, dominant?: string) {
  const sleeve = generated ?? sleevePresets[recipe];
  const surface = colorChannels(sleeve.surface);
  const primary = colorChannels(sleeve.primary);
  const accent = colorChannels(sleeve.accent);
  const tint = colorChannels(lighting);
  const lightScheme = luminance(surface) > .45;
  const ambient = dominant ? colorChannels(dominant) : tint;
  const vivid = chroma(ambient) > 60;
  // Keep the chrome on the same side of the contrast boundary as the sleeve.
  const readableSurface = (tone: Rgb) => readable(tone, primary, 7);
  const page = readableSurface(mix(surface, ambient, lightScheme ? (vivid ? .11 : .08) : .17));
  const header = readableSurface(mix(page, ambient, lightScheme ? (vivid ? .14 : .09) : .13));
  const transport = readableSurface(mix(page, ambient, lightScheme && !vivid ? .13 : .24));
  const menu = readableSurface(mix(page, primary, .065));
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
