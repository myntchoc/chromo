import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import {
  type AlbumTypographyProfile, type ReleaseReference, type RenderingFont,
  type TypographyDirection, type TypographyOverride, type TypographyRole,
  fontCovers, neutralDirection, preferredFontHash, profileResponse, renderingFont, typographyOverride, typographyRoles,
} from "../../shared/typography";
import { lineText, type Lyrics } from "../../shared/lyric-timeline";
import { readSessionToken } from "../session-token";
import { type AlbumFont, albumFonts } from "./album-fonts";
import type { CoverTypeface } from "./cover-typeface";
import type { CoverComposition } from "./cover-composition";
import { lyricLanguage } from "./lyric-layout";

const profilePayload = z.object({ profile: profileResponse.nullable() });
const fontPayload = z.object({ font: renderingFont });
const overridePayload = z.object({ version: z.int().min(0), value: typographyOverride.nullable() });
const faces = new Map<string, { promise: Promise<FontFace>; users: number }>();
// Seven refreshes at 12-second intervals cover the worker's 75-second recognition budget.
const maxProfileAttempts = 8;

export const typographyAsset = (hash: string) => `/api/typography/asset?hash=${hash}`;
export const typographyLabels = {
  "verified-original": "Verified original",
  "licensed-base-face": "Licensed base typeface",
  "same-family-variant": "Licensed variant of the original family",
  "knowledge-based-substitute": "Reviewed substitute",
  "visual-match": "Visual approximation",
  "visual-substitute": "Cover-inspired substitute",
  "authorized-lettering": "Custom lettering",
  procedural: "Artwork-inspired",
  "neutral-fallback": "Neutral fallback",
  manual: "Manually selected",
};

export async function typographyJson(path: string, signal: AbortSignal, options?: RequestInit) {
  const response = await fetch(`/api/typography/${path}`, { ...options, signal, redirect: "error", credentials: "same-origin" });
  if (!response.ok) throw new Error("Typography request unavailable");
  const data: unknown = await response.json();
  return data;
}

export async function hashBytes(data: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function useTypographyProfile(reference: ReleaseReference | undefined) {
  const key = reference ? new URLSearchParams(reference).toString() : undefined;
  const [loaded, setLoaded] = useState<{ key: string; value: AlbumTypographyProfile | null }>();
  useEffect(() => {
    if (!key) {
      setLoaded(undefined);
      return;
    }
    const controller = new AbortController();
    let latest: AlbumTypographyProfile | null | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;

    function scheduleRefresh(lookupKey: string) {
      if (attempts >= maxProfileAttempts || latest === null) return;
      if (latest === undefined || latest?.recognitionPending) {
        timer = setTimeout(() => { void update(lookupKey); }, latest === undefined ? 1_000 : 12_000);
      }
    }

    async function update(lookupKey: string) {
      attempts += 1;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]);
        const { profile } = profilePayload.parse(await typographyJson(`profile?${lookupKey}`, signal, { cache: "no-store" }));
        if (controller.signal.aborted) return;
        latest = profile;
        setLoaded({ key: lookupKey, value: profile });
      } catch {
        if (controller.signal.aborted) return;
        if (latest === undefined) setLoaded({ key: lookupKey, value: null });
      }
      scheduleRefresh(lookupKey);
    }
    setLoaded(undefined);
    void update(key);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [key]);
  return key && loaded?.key === key ? loaded.value : undefined;
}

function retainFont(font: RenderingFont, hash: string) {
  const cached = faces.get(hash);
  if (cached) {
    cached.users += 1;
    return cached;
  }
  const pending = {
    users: 1,
    promise: (async () => {
      const response = await fetch(typographyAsset(hash), { redirect: "error", signal: AbortSignal.timeout(7_000) });
      if (!response.ok || !["font/woff2", "font/ttf", "font/otf"].includes(response.headers.get("content-type") ?? "")) throw new Error("Font delivery unavailable");
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 8 * 1024 * 1024 || await hashBytes(bytes) !== hash) throw new Error("Font integrity mismatch");
      const axis = font.axes.find(({ tag }) => tag === "wght");
      const face = await new FontFace(`Chromo-${hash}`, bytes, {
        weight: axis ? `${axis.min} ${axis.max}` : String(font.weight),
        style: font.italic ? "italic" : "normal",
      }).load();
      document.fonts.add(face);
      return face;
    })(),
  };
  faces.set(hash, pending);
  void pending.promise.catch(() => {
    if (faces.get(hash) === pending) faces.delete(hash);
  });
  return pending;
}

function releaseFont(hash: string, entry: NonNullable<ReturnType<typeof faces.get>>) {
  entry.users -= 1;
  window.setTimeout(() => {
    if (entry.users || faces.get(hash) !== entry) return;
    faces.delete(hash);
    void entry.promise.then((face) => document.fonts.delete(face), () => {});
  }, 30_000);
}

export function loadPreferredFont(font: RenderingFont, hash: string, releases: (() => void)[], signal: AbortSignal) {
  function load(rendition: string) {
    signal.throwIfAborted();
    const entry = retainFont(font, rendition);
    releases.push(() => releaseFont(rendition, entry));
    return entry.promise;
  }
  const preferred = load(hash);
  return hash === font.hash ? preferred : preferred.catch(() => load(font.hash));
}

export function useTypographyFont(font: RenderingFont | undefined, text: string, letterCase?: TypographyDirection["letterCase"]) {
  const hash = useMemo(() => {
    if (!font) return;
    const sample = (letterCase === "uppercase" ? text.toUpperCase() : letterCase === "lowercase" ? text.toLowerCase() : text).normalize("NFC");
    if (fontCovers(font, sample)) return preferredFontHash(font, sample);
  }, [font, letterCase, text]);
  const eligible = hash === undefined ? undefined : font;
  const [loaded, setLoaded] = useState<{ hash: string; family?: string }>();
  useEffect(() => {
    if (!eligible || !hash) return;
    const controller = new AbortController();
    const releases: (() => void)[] = [];
    void loadPreferredFont(eligible, hash, releases, controller.signal).then((face) => {
      if (!controller.signal.aborted) setLoaded({ hash, family: face.family });
    }, () => {
      if (!controller.signal.aborted) setLoaded({ hash });
    });
    return () => {
      controller.abort();
      for (const release of releases) release();
    };
  }, [eligible, hash]);
  return {
    family: eligible && loaded?.hash === hash ? loaded?.family : undefined,
    failed: Boolean(font && (!eligible || (loaded?.hash === hash && loaded && !loaded.family))),
  };
}

export function useSelectedFont(id: string | undefined) {
  return useSelectedFontResult(id).font;
}

export function useSelectedFontResult(id: string | undefined) {
  const [loaded, setLoaded] = useState<{ id: string; font?: RenderingFont }>();
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]);
    void typographyJson(`font?id=${encodeURIComponent(id)}`, signal).then((data) => {
      const parsed = fontPayload.safeParse(data);
      if (!controller.signal.aborted) setLoaded({ id, font: parsed.success && parsed.data.font.id === id ? parsed.data.font : undefined });
    }).catch(() => {
      if (!controller.signal.aborted) setLoaded({ id });
    });
    return () => controller.abort();
  }, [id]);
  const current = id && loaded?.id === id ? loaded : undefined;
  return { font: current?.font, failed: Boolean(current && !current.font) };
}

export const typographyPreferenceScopes = ["track", "album", "artist", "global"] as const;
export type TypographyPreferenceScope = (typeof typographyPreferenceScopes)[number];
type ScopeIds = Partial<Record<TypographyPreferenceScope, string>>;
const scopeOverridePayload = z.object({ overrides: overridePayload.extend({ release: z.string() }).array().max(4) });
type StoredOverride = z.infer<typeof overridePayload>;

export function useLocalTypographyRecording(file: File | undefined) {
  const [loaded, setLoaded] = useState<{ file: File; id: string }>();
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    async function identify(recording: File) {
      const chunkBytes = 1024 * 1024;
      const hashes: string[] = [];
      for (let offset = 0; offset < recording.size; offset += chunkBytes) {
        if (controller.signal.aborted) return;
        hashes.push(await hashBytes(await recording.slice(offset, offset + chunkBytes).arrayBuffer()));
      }
      const fingerprint = await hashBytes(new TextEncoder().encode(hashes.join("")).buffer);
      if (!controller.signal.aborted) setLoaded({ file: recording, id: `local:${fingerprint}` });
    }
    void identify(file).catch(() => {});
    return () => controller.abort();
  }, [file]);
  return loaded?.file === file ? loaded?.id : undefined;
}

export function useTypographyScopeIds(album: string | undefined, artist: string | undefined, recording: string | undefined) {
  const name = artist?.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase() || undefined;
  const identity = recording ? JSON.stringify([name, recording]) : undefined;
  const [resolved, setResolved] = useState<{ identity: string; ids: ScopeIds }>();
  useEffect(() => {
    if (!identity || !recording) return;
    let active = true;
    const id = (scope: TypographyPreferenceScope, value: string) =>
      hashBytes(new TextEncoder().encode(JSON.stringify(["chromo-typography-scope", scope, value])).buffer);
    void Promise.all([id("global", ""), id("track", recording), name ? id("artist", name) : undefined])
      .then(([global, track, artist]) => {
        if (active) setResolved({ identity, ids: { global, track, artist } });
      }).catch(() => {});
    return () => { active = false; };
  }, [identity, name, recording]);
  return useMemo<ScopeIds>(() => ({
    album, ...(identity && resolved?.identity === identity ? resolved.ids : undefined),
  }), [album, identity, resolved]);
}

export function useTypographyPreference(release: string | undefined, role: TypographyRole,
  getToken?: () => Promise<string | null>, scopes?: ScopeIds) {
  const ids = useMemo<ScopeIds>(() => scopes ?? { album: release }, [release, scopes]);
  const requested = useMemo(() => Array.from(new Set(typographyPreferenceScopes.flatMap((scope) =>
    ids[scope] ? [ids[scope]] : []))), [ids]);
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ account?: typeof getToken; requested: typeof requested; attempt: number }>();
  const account = useRef(getToken);
  account.current = getToken;
  const [saved, setSaved] = useState<{
    account?: typeof getToken; requested?: typeof requested; entries: Record<string, StoredOverride>;
  }>();
  useEffect(() => {
    if (!requested.length) return;
    const controller = new AbortController();
    function store(entries: Record<string, StoredOverride>) {
      if (controller.signal.aborted) return;
      setSaved((previous) => {
        const combined = previous && previous.account === getToken ? { ...previous.entries } : {};
        for (const [id, entry] of Object.entries(entries)) {
          if ((combined[id]?.version ?? 0) <= entry.version) combined[id] = entry;
        }
        return { account: getToken, entries: combined, requested };
      });
    }
    if (!getToken) {
      store(Object.fromEntries(requested.map((id) => {
        let value: TypographyOverride | null = null;
        try {
          const parsed = typographyOverride.nullable().safeParse(JSON.parse(localStorage.getItem(`chromo-typography-1:${id}:${role}`) ?? "null"));
          if (parsed.success) value = parsed.data;
        } catch {}
        return [id, { version: 0, value }];
      })));
    } else {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]);
      void readSessionToken(getToken, signal).then(async (token) => {
        if (!token) throw new Error("Typography preferences require a session");
        const query = new URLSearchParams({ role });
        for (const id of requested) query.append("release", id);
        const response = await typographyJson(`override?${query}`, signal, { headers: { authorization: `Bearer ${token}` } });
        const [id] = requested;
        store(requested.length === 1 && id ? { [id]: overridePayload.parse(response) } : Object.fromEntries(
          scopeOverridePayload.parse(response).overrides.filter((entry) => requested.includes(entry.release))
            .map(({ release, version, value }) => [release, { version, value }]),
        ));
      }).catch(() => {
        if (!controller.signal.aborted) setFailure({ account: getToken, requested, attempt });
      });
    }
    return () => controller.abort();
  }, [attempt, getToken, requested, role]);

  async function save(value: TypographyOverride | null, scope: TypographyPreferenceScope, target: string) {
    const id = ids[scope];
    if (!id || id !== target || !ready || !entryAt(scope)) return false;
    const parsed = typographyOverride.nullable().parse(value);
    try {
      let result: StoredOverride;
      if (getToken) {
        const signal = AbortSignal.timeout(6_000);
        const token = await readSessionToken(getToken, signal);
        if (!token) return false;
        result = overridePayload.parse(await typographyJson("override", signal, {
          method: "PATCH", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ release: id, role, value: parsed }),
        }));
      } else {
        const key = `chromo-typography-1:${id}:${role}`;
        if (parsed) localStorage.setItem(key, JSON.stringify(parsed));
        else localStorage.removeItem(key);
        result = { version: 0, value: parsed };
      }
      if (account.current !== getToken) return true;
      setSaved((previous) => {
        const entries = previous && previous.account === getToken ? previous.entries : {};
        return (entries[id]?.version ?? 0) > result.version ? previous : {
          account: getToken, requested: previous?.account === getToken ? previous?.requested : undefined,
          entries: { ...entries, [id]: result },
        };
      });
      return true;
    } catch { return false; }
  }

  const available = typographyPreferenceScopes.filter((scope) => ids[scope]);
  const defaultScope = ids.album ? "album" : available[0];
  const entryAt = (scope: TypographyPreferenceScope) => {
    const id = ids[scope];
    return id && saved?.account === getToken ? saved?.entries[id] : undefined;
  };
  const valueAt = (scope: TypographyPreferenceScope) => entryAt(scope)?.value ?? null;
  const scope = available.find((item) => {
    const value = valueAt(item);
    return value && Object.values(value).some((field) => field !== undefined);
  });
  const failed = failure?.requested === requested && failure.attempt === attempt && failure.account === getToken;
  const ready = !failed && saved?.requested === requested && available.length > 0 &&
    available.every((item) => Boolean(entryAt(item)));
  return { value: scope ? valueAt(scope) : null, valueAt, save, release, available, defaultScope, scope, ids, ready, failed,
    retry: () => setAttempt((previous) => previous + 1), account: getToken };
}

export function withReviewedTypography(reviewed: AlbumTypographyProfile, inferred: AlbumTypographyProfile | null | undefined) {
  if (!inferred) return reviewed;
  const roles = { ...inferred.roles };
  for (const role of typographyRoles) {
    const published = reviewed.roles[role];
    if (!published) continue;
    const runtime = roles[role];
    const identification = published.identification;
    if (!runtime || runtime.method === "neutral-fallback" || identification?.status === "verified" ||
        identification?.status === "custom" || published.method === "verified-original" ||
        published.method === "licensed-base-face" || published.method === "same-family-variant" ||
        published.method === "knowledge-based-substitute" || published.method === "authorized-lettering") {
      roles[role] = published;
    } else if (identification) {
      roles[role] = { ...runtime, identification };
    }
  }
  return { ...reviewed, roles };
}

export function artworkDirection(composition: CoverComposition): TypographyDirection {
  const { contrast, density, focusX, focusY, accentLight } = composition;
  const centered = Math.abs(focusX - .5) + Math.abs(focusY - .5) < .16;
  const angular = density > .23 && contrast > .65;
  const vivid = Boolean(accentLight) && contrast > .6;
  const textured = density > .14 && density < .45 && !vivid;
  return {
    material: angular ? (vivid ? "neon" : "metal") : vivid ? "iridescent" : textured ? "distressed" : contrast < .2 ? "flat" : "ink",
    texture: textured ? Math.min(.6, density) : 0,
    tracking: Math.max(-.02, Math.min(.04, (.21 - density) * .12)),
    width: angular ? .94 : 1,
    slant: angular && !centered ? -4 : 0,
    composition: centered ? "center" : focusX < .5 ? "start" : "end",
    motion: angular ? "mechanical" : vivid ? "fluid" : textured ? "rhythmic" : "restrained",
  };
}

export function typographyPresentation(
  profile: AlbumTypographyProfile | null | undefined, role: TypographyRole,
  provisional: TypographyDirection | undefined, preference: TypographyOverride | null | undefined, font: RenderingFont | undefined,
  observed?: CoverTypeface, text?: string,
) {
  const roleProfile = profile?.roles[role];
  const automatic = roleProfile?.method === "neutral-fallback" && provisional ? "procedural" :
    roleProfile?.method ?? (provisional ? "procedural" : "neutral-fallback");
  const personal = preference && (!preference.fontId || preference.fontId === font?.id) ? preference : undefined;
  const base = roleProfile?.direction ?? profile?.edition.direction ?? provisional ?? neutralDirection;
  const albumTitle = role === "track-title" && !preference && !roleProfile?.font && !roleProfile?.lettering &&
      (!roleProfile || roleProfile.method === "neutral-fallback") ? profile?.roles["album-title"] : undefined;
  // Use the album face for an otherwise unstyled track title without transferring the album attribution or lettering.
  const coverStyle = albumTitle?.font && albumTitle.method !== "procedural" ? albumTitle : undefined;
  const coverStyleLabel = coverStyle && (coverStyle.method === "visual-match" || coverStyle.method === "visual-substitute"
    ? typographyLabels["visual-substitute"] : "Album display typeface");
  const profileFont = roleProfile?.font ?? coverStyle?.font;
  const match = observed && !roleProfile?.lettering && !preference?.fontId &&
    (!profileFont || roleProfile?.method === "procedural") ? observed : undefined;
  const automaticFont = match?.kind === "catalog" ? match.font : match ? undefined : profileFont;
  const displayFont = personal && font ? font : automaticFont;
  const observedCase = (role === "track-title" ? undefined : match?.letterCase) ?? roleProfile?.observedLetterCase;
  const sample = text ?? (role === "album-title" ? profile?.edition.title : role === "artist-name" ? profile?.edition.artist : undefined);
  const transformed = observedCase === "uppercase" ? sample?.toUpperCase() : sample?.toLowerCase();
  const letterCase = observedCase && (!displayFont || (transformed && fontCovers(displayFont, transformed))) ? observedCase : base.letterCase;
  return {
    label: personal ? typographyLabels.manual : match ? "Cover lettering approximation"
      : coverStyleLabel ?? typographyLabels[automatic],
    bundledFont: match?.kind === "bundled" ? albumFonts[match.font] : undefined,
    direction: {
      ...base, material: personal?.material ?? base.material,
      texture: personal?.texture ?? base.texture,
      tracking: personal?.tracking ?? (personal?.fontId ? undefined : roleProfile?.observedTracking) ?? base.tracking,
      letterCase,
    },
    lettering: personal ? undefined : roleProfile?.lettering,
    substitute: personal ? undefined : roleProfile?.substitute,
    sameFamilyOriginal: personal ? undefined : roleProfile?.sameFamilyOriginal,
    font: displayFont,
    axes: personal || match ? undefined : coverStyle ? coverStyle.axes : roleProfile?.axes,
  };
}

export function typographyDisplayCaption(
  display: ReturnType<typeof typographyPresentation>,
  family: string | undefined,
  { fallback = "sans", accessible = false, suffix = "" }: { fallback?: AlbumFont; accessible?: boolean; suffix?: string } = {},
) {
  if (!accessible && display.lettering) return display.label + suffix;
  if (family && display.font) {
    const variant = display.label === typographyLabels.procedural && display.axes ? "" : ` ${display.font.variant}`;
    return `${display.label}${suffix} · ${display.font.family}${variant}`;
  }
  if (!accessible && display.bundledFont) return `${display.label}${suffix} · ${display.bundledFont.name}`;
  const label = display.font || display.bundledFont || display.lettering ? "Reading fallback"
    : fallback !== "sans" ? "Theme display typeface" : display.label;
  return `${label}${suffix} · ${albumFonts[fallback].name}`;
}

export function useLocalTypographyRelease(file: File | undefined, artist: string, album: string, title: string) {
  const [art, setArt] = useState<{ file: File; hash: string }>();
  const [release, setRelease] = useState<{ identity: string; key: string }>();
  useEffect(() => {
    if (!file || !crypto.subtle) return;
    let current = true;
    void file.arrayBuffer().then(hashBytes).then((hash) => {
      if (current) setArt({ file, hash });
    }).catch(() => {});
    return () => { current = false; };
  }, [file]);
  const hash = file && art?.file === file ? art.hash : undefined;
  const identity = JSON.stringify([artist, album || title, hash ?? "no-art"]);
  useEffect(() => {
    if ((file && !hash) || !crypto.subtle) return;
    let current = true;
    void hashBytes(new TextEncoder().encode(identity).buffer).then((key) => {
      if (current) setRelease({ identity, key });
    }).catch(() => {});
    return () => { current = false; };
  }, [file, hash, identity]);
  return { hash, key: release?.identity === identity ? release.key : undefined };
}

const additionalScriptFonts = {
  "notosanshebrew.regular": /\p{Script=Hebrew}/u,
  "notosansdevanagari.regular": /\p{Script=Devanagari}/u,
  "notosansthai.regular": /\p{Script=Thai}/u,
  "notosanskr.regular": /\p{Script=Hangul}/u,
  "notosanssc.regular": /\p{Script=Han}/u,
  "notosanstc.regular": /\p{Script=Han}/u,
} as const;
type ScriptFont = keyof typeof additionalScriptFonts;

export function useReadingFonts(lyrics: Lyrics, title: string) {
  const samples = useMemo((): { text: string; language?: string }[] => {
    const lines = lyrics.kind === "none" ? [] : lyrics.lines;
    const annotations = lyrics.kind === "timed" ? [...(lyrics.untimedTranscript ?? []), ...(lyrics.untimedAnnotations ?? [])] : [];
    return [{ text: title }, ...[...lines, ...annotations].map((line) => ({
      text: "kind" in line ? lineText(line) : line.text, language: line.language,
    }))];
  }, [lyrics, title]);
  const [current, setLoaded] = useState<{ samples: typeof samples; fonts: { id: ScriptFont; name: string }[] }>();
  useEffect(() => {
    if (samples.some(({ text, language }) => /^ja(?:-|$)/i.test(lyricLanguage(text, language) ?? ""))) {
      void import("@fontsource/noto-sans-jp/400.css").catch(() => {});
    }
    const needed = new Map<ScriptFont, { script: Set<string>; adjacent: Set<string> }>();
    const add = (id: ScriptFont, text: string) => {
      const pattern = additionalScriptFonts[id];
      if (!pattern.test(text)) return;
      const requested = needed.get(id) ?? { script: new Set<string>(), adjacent: new Set<string>() };
      for (const char of text) {
        if (pattern.test(char)) requested.script.add(char);
        else if (id === "notosanssc.regular" || id === "notosanstc.regular") requested.adjacent.add(char);
      }
      needed.set(id, requested);
    };
    for (const { text, language } of samples) {
      add("notosanshebrew.regular", text);
      add("notosansdevanagari.regular", text);
      add("notosansthai.regular", text);
      add("notosanskr.regular", text);
      if (/^zh-(?:hant|tw|hk|mo)(?:-|$)/i.test(language ?? "")) add("notosanstc.regular", text);
      if (/^zh(?:-(?:hans|cn|sg)(?:-|$)|$)/i.test(language ?? "")) add("notosanssc.regular", text);
    }
    if (!needed.size) {
      setLoaded(undefined);
      return;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(9_000)]);
    const releases: (() => void)[] = [];
    for (const [id, { script, adjacent }] of needed) {
      async function load() {
        const asset = fontPayload.parse(await typographyJson(`font?id=${id}`, signal)).font;
        const coveredScript = [...script].filter((char) => fontCovers(asset, char));
        if (signal.aborted || !coveredScript.length) return;
        const covered = [...coveredScript, ...[...adjacent].filter((char) => fontCovers(asset, char))].join("");
        const face = await loadPreferredFont(asset, preferredFontHash(asset, covered), releases, controller.signal);
        if (!controller.signal.aborted) setLoaded((before) => ({
          samples, fonts: [...(before?.samples === samples ? before.fonts : []), { id, name: face.family }],
        }));
      }
      void load().catch(() => {});
    }
    return () => {
      controller.abort();
      for (const release of releases) release();
    };
  }, [samples]);
  const loaded = current?.samples === samples ? current.fonts : [];
  const readingStyle: Record<`--${string}`, string> = {};
  const general = loaded.filter(({ id }) => id !== "notosanssc.regular" && id !== "notosanstc.regular")
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(({ name }) => `"${name}"`);
  if (general.length) readingStyle["--additional-reading-fonts"] = general.join(", ");
  for (const { id, name } of loaded) {
    if (id === "notosanssc.regular") readingStyle["--reading-zh-hans"] = `"${name}"`;
    if (id === "notosanstc.regular") readingStyle["--reading-zh-hant"] = `"${name}"`;
  }
  return readingStyle;
}


const lyricFontLanes = {
  vocal: "primary-lyrics", background: "secondary-lyrics", translation: "translation", romanization: "romanization",
} as const;

export type LyricFontRole = (typeof lyricFontLanes)[keyof typeof lyricFontLanes];

function useLyricFontSamples(lyrics: Lyrics) {
  return useMemo(() => {
    const groups: Record<LyricFontRole, { preview: string; coverage: string }> = {
      "primary-lyrics": { preview: "", coverage: "" },
      "secondary-lyrics": { preview: "", coverage: "" },
      translation: { preview: "", coverage: "" },
      romanization: { preview: "", coverage: "" },
    };
    if (lyrics.kind === "none") return groups;
    const transcript = lyrics.kind === "timed" ? [...(lyrics.untimedTranscript ?? []), ...(lyrics.untimedAnnotations ?? [])] : [];
    for (const line of [...lyrics.lines, ...transcript]) {
      const sample = groups[lyricFontLanes[line.lane?.kind ?? "vocal"]];
      const text = "kind" in line ? lineText(line) : line.text;
      if (!sample.preview) sample.preview = text;
      // Separate lines without introducing a glyph requirement or composing across lines.
      sample.coverage += `\u200B${text.normalize("NFC")}`;
    }
    return groups;
  }, [lyrics]);
}

export function useLyricTypographyPreferences(release: string | undefined, lyrics: Lyrics,
  getToken?: () => Promise<string | null>, scopes?: ScopeIds) {
  const samples = useLyricFontSamples(lyrics);
  const vocal = useTypographyPreference(samples["primary-lyrics"].preview ? release : undefined, "primary-lyrics", getToken, samples["primary-lyrics"].preview ? scopes : undefined);
  const background = useTypographyPreference(samples["secondary-lyrics"].preview ? release : undefined, "secondary-lyrics", getToken, samples["secondary-lyrics"].preview ? scopes : undefined);
  const translation = useTypographyPreference(samples.translation.preview ? release : undefined, "translation", getToken, samples.translation.preview ? scopes : undefined);
  const romanization = useTypographyPreference(samples.romanization.preview ? release : undefined, "romanization", getToken, samples.romanization.preview ? scopes : undefined);
  return { samples, preferences: { "primary-lyrics": vocal, "secondary-lyrics": background, translation, romanization } };
}

function useLyricFace(text: string, automatic: RenderingFont | undefined, forceReading: boolean, fontId: string | undefined) {
  const manual = useSelectedFont(forceReading ? undefined : fontId);
  const reading = automatic && ["reading", "sans", "serif"].includes(automatic.classification) ? automatic : undefined;
  const font = useMemo(() => forceReading ? undefined : manual && fontCovers(manual, text) ? manual : reading,
    [forceReading, manual, reading, text]);
  return useTypographyFont(text ? font : undefined, text).family;
}

export function useLyricRoleFonts(lyrics: Lyrics, profile: AlbumTypographyProfile | null | undefined,
  forceReading: boolean, preferences?: ReturnType<typeof useLyricTypographyPreferences>["preferences"]) {
  const samples = useLyricFontSamples(lyrics);
  const vocal = useLyricFace(samples["primary-lyrics"].coverage,
    profile?.roles["primary-lyrics"]?.font, forceReading, preferences?.["primary-lyrics"].value?.fontId);
  const background = useLyricFace(samples["secondary-lyrics"].coverage,
    profile?.roles["secondary-lyrics"]?.font, forceReading, preferences?.["secondary-lyrics"].value?.fontId);
  const translation = useLyricFace(samples.translation.coverage, profile?.roles.translation?.font,
    forceReading, preferences?.translation.value?.fontId);
  const romanization = useLyricFace(samples.romanization.coverage, profile?.roles.romanization?.font,
    forceReading, preferences?.romanization.value?.fontId);
  return useMemo(() => {
    const style: Record<`--${string}`, string> = {};
    if (vocal) style["--vocal-role-font"] = `"${vocal}", var(--lyric-reading-family)`;
    if (background) style["--background-role-font"] = `"${background}", var(--lyric-reading-family)`;
    if (translation) style["--translation-role-font"] = `"${translation}", var(--lyric-reading-family)`;
    if (romanization) style["--romanization-role-font"] = `"${romanization}", var(--lyric-reading-family)`;
    return style;
  }, [background, romanization, translation, vocal]);
}
