import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { readSessionToken } from "../session-token";
import type { LyricProviderId } from "../../shared/contracts";
import {
  type LyricCapabilities, lyricCapabilities, lyricLookupRequest, lrclibLookupResponse, unisonLookupRequest, unisonLookupResponse,
} from "../../shared/lyric-lookup";
import { lyricsTier } from "../../shared/lyric-timeline";
import { type OnlineLyricProvider, onlineLyricProviders } from "./lyric-providers";
import type { PlaybackTrack } from "./playback";
import type { LyricCandidate } from "./sources";
import { type UnisonCache, unisonCacheKey } from "./unison-cache";

type LookupFeedback = "missing" | "instrumental" | "error" | "pending" | "timeout" | "rate_limited" |
  "auth_required" | "forbidden" | "not_configured" | ReturnType<typeof lyricsTier>;
type LookupAvailability = "ready" | "disabled" | "settings_unavailable" | "auth_required" | "details_required" |
  "checking" | "unavailable";
export type LyricAccess = LyricCapabilities | "checking" | "unknown";
export type RemoteLyricLookup = {
  id: OnlineLyricProvider;
  label: string;
  search: () => void;
  busy: boolean;
  waiting: boolean;
  availability: LookupAvailability;
  enabled: boolean;
  message: string;
  disclosure: string;
  feedback?: LookupFeedback;
};
const retryAt: Record<OnlineLyricProvider, number> = { lrclib: 0, unison: 0 };
const lookupBudgetMs = 9_000;
const unconfiguredLookup = z.object({ error: z.object({ code: z.literal("provider_not_configured") }) });

export function useLyricAccess(getToken?: () => Promise<string | null>, source?: "youtube"): LyricAccess {
  const path = source === "youtube" ? "/api/lyrics/capabilities?source=youtube" : "/api/lyrics/capabilities";
  const [access, setAccess] = useState<LyricAccess>("checking");
  useEffect(() => {
    setAccess("checking");
    if (!getToken) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(lookupBudgetMs)]);
    async function check(readToken: () => Promise<string | null>) {
      const token = await readSessionToken(readToken, signal);
      signal.throwIfAborted();
      if (!token) return "unknown";
      const response = await fetch(path, {
        headers: { authorization: `Bearer ${token}` }, credentials: "same-origin", redirect: "error", signal,
      });
      return response.ok ? lyricCapabilities.parse(await response.json()) : "unknown";
    }
    check(getToken).then((result) => {
      if (!controller.signal.aborted) setAccess(signal.aborted ? "unknown" : result);
    }).catch(() => {
      if (!controller.signal.aborted) setAccess("unknown");
    });
    return () => controller.abort();
  }, [getToken, path]);
  return getToken ? access : "unknown";
}

function useProviderLookup({ provider, access, track, duration, enabled, settingsReady, getToken, cache }: {
  access: LyricAccess;
  provider: OnlineLyricProvider; track: PlaybackTrack; duration: number; enabled: boolean; settingsReady: boolean;
  getToken?: () => Promise<string | null>;
  cache?: UnisonCache;
}) {
  const active = useRef<AbortController | null>(null);
  const [candidate, setCandidate] = useState<LyricCandidate>();
  const [status, setStatus] = useState<{ message: string; feedback: LookupFeedback }>();
  const [busy, setBusy] = useState(false);
  const [retryDeadline, setRetryDeadline] = useState(() => retryAt[provider] > Date.now() ? retryAt[provider] : 0);
  useEffect(() => {
    if (!retryDeadline) return;
    let timer: ReturnType<typeof setTimeout>;
    function expire() {
      const remaining = retryDeadline - Date.now();
      if (remaining <= 0) setRetryDeadline(0);
      else timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
    }
    expire();
    return () => clearTimeout(timer);
  }, [retryDeadline]);
  useEffect(() => {
    if (!enabled) {
      setCandidate(undefined);
      setStatus(undefined);
      setBusy(false);
    }
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [enabled]);

  const lrclib = provider === "lrclib";
  const label = onlineLyricProviders[provider];
  const query = track.kind === "local" ? (() => {
    const recording = { title: track.title, artist: track.artist, durationMs: Math.round(duration * 1000) };
    return lrclib ? lyricLookupRequest.safeParse({ ...recording, album: track.album })
      : unisonLookupRequest.safeParse({ ...recording, isrc: track.isrc });
  })() : null;
  const inaccessible = (typeof access === "object" && !access[provider]) ||
    status?.feedback === "not_configured" || status?.feedback === "forbidden";
  const availability: LookupAvailability = !enabled ? "disabled" : !settingsReady ? "settings_unavailable"
    : !getToken ? "auth_required" : access === "checking" ? "checking" : inaccessible ? "unavailable"
      : query?.success ? "ready" : "details_required";

  async function search() {
    if (availability !== "ready" || !query?.success || !getToken || active.current) return;
    if (retryAt[provider] > Date.now()) {
      setRetryDeadline(retryAt[provider]);
      return;
    }
    const controller = new AbortController();
    const deadline = AbortSignal.timeout(lookupBudgetMs);
    const signal = AbortSignal.any([controller.signal, deadline]);
    const timeoutMessage = `${label} lookup timed out. Try again.`;
    active.current = controller;
    setBusy(true);
    const cacheKey = cache && "isrc" in query.data ? unisonCacheKey(track.id, query.data) : undefined;
    const requestedGeneration = cache?.generation ?? 0;
    const cached = cacheKey ? cache?.read(cacheKey) : undefined;
    try {
      const token = await readSessionToken(getToken, signal);
      signal.throwIfAborted();
      if (!token) {
        setStatus({ feedback: "auth_required", message: "Sign in to Chromo to look up lyrics." });
        return;
      }
      const response = await fetch(lrclib ? "/api/lyrics/lookup" : "/api/lyrics/unison?include=untimed-annotations", {
        method: "POST", body: JSON.stringify(cacheKey ? { ...query.data, cache: { etag: cached?.etag } } : query.data),
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        credentials: "same-origin", redirect: "error", signal,
      });
      signal.throwIfAborted();
      if (response.status === 504) {
        setStatus({ feedback: "timeout", message: timeoutMessage });
        return;
      }
      if (response.status === 401 || response.status === 403) {
        if (cacheKey) cache?.remove(cacheKey);
        setCandidate(undefined);
        setStatus(response.status === 401 ? { feedback: "auth_required", message: "Sign in to Chromo to look up lyrics." }
          : { feedback: "forbidden", message: "This Chromo account is not approved for online lookup." });
        return;
      }
      const body: unknown = await response.json();
      signal.throwIfAborted();
      const payload = (lrclib ? lrclibLookupResponse : unisonLookupResponse).safeParse(body);
      if (!payload.success) {
        if (response.status === 503 && unconfiguredLookup.safeParse(body).success) {
          setStatus({ feedback: "not_configured", message: `${label} lookup is unavailable in this environment.` });
          return;
        }
        throw new Error(`${label} is temporarily unavailable.`);
      }
      let match = payload.data;
      const unchanged = match.kind === "unchanged";
      if (unchanged) {
        const current = cacheKey ? cache?.read(cacheKey) : undefined;
        if (!current || current.etag !== cached?.etag || cache?.generation !== requestedGeneration) {
          throw new Error("The saved lyrics are no longer available. Look up Unison again.");
        }
        match = current;
      }
      if (match.kind === "match") {
        if (cache && cacheKey && cache.generation === requestedGeneration) {
          if ("etag" in match && match.etag) cache.write(cacheKey, { ...match, etag: match.etag }, requestedGeneration);
          else cache.remove(cacheKey);
        }
        setCandidate({ id: `${provider}-${match.id}`, provider, label,
          playbackAssetId: track.id, complete: true, lyrics: match.lyrics,
          evidence: match.evidence ?? (lrclib ? "metadata-duration" : "isrc"), format: match.format,
          credit: "credit" in match ? match.credit : undefined });
        setStatus({ message: unchanged ? "Unison confirmed the saved lyrics." : `Matching ${label} lyrics found.`,
          feedback: lyricsTier(match.lyrics) });
      } else if (match.kind === "no_match" || match.kind === "instrumental") {
        if (cacheKey) cache?.remove(cacheKey);
        setCandidate(undefined);
        setStatus({ feedback: match.kind === "no_match" ? "missing" : "instrumental", message: match.kind === "no_match"
          ? `${label} returned no match for this recording.` : `${label} marks this recording as instrumental.` });
      } else if (match.kind === "rate_limited" || match.kind === "pending") {
        retryAt[provider] = Date.now() + match.retryAfterSeconds * 1000;
        setRetryDeadline(retryAt[provider]);
        setStatus({ feedback: match.kind, message: `You can retry ${label} now.` });
      } else if (match.kind === "timeout") {
        setStatus({ message: timeoutMessage, feedback: "timeout" });
      } else {
        if (cacheKey) cache?.remove(cacheKey);
        setStatus({ message: `${label} is temporarily unavailable.`, feedback: "error" });
      }
    } catch (error) {
      if (!controller.signal.aborted) setStatus(deadline.aborted ? { feedback: "timeout", message: timeoutMessage }
        : { feedback: "error", message: error instanceof Error ? error.message : "Online lyrics are temporarily unavailable." });
    } finally {
      if (!controller.signal.aborted) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  const waiting = availability === "ready" && retryDeadline > 0;
  const waitFeedback = status?.feedback === "pending" ? "pending" : "rate_limited";
  const waitReason = waitFeedback === "pending" ? `${label} is still matching this recording.`
    : `${label} is limiting requests.`;
  const lookup: RemoteLyricLookup | undefined = track.kind === "local" ? {
    id: provider, label, search, enabled, busy: enabled && busy, availability, waiting,
    feedback: waiting ? waitFeedback : enabled ? status?.feedback : undefined,
    disclosure: lrclib ? "Lookup shares the recording title, artist, album, and duration with LRCLIB."
      : "Lookup shares the recording’s ISRC with Unison.",
    message: !enabled ? "Disabled in Settings." : !settingsReady ? "Account source settings are unavailable."
      : availability === "checking" ? "Checking lookup access…"
      : availability === "unavailable" ? status?.message ?? `${label} lookup is unavailable for this session.`
      : waiting ? `${waitReason} Retry will be available when the wait ends.`
      : status?.message ?? (!getToken ? "Sign in to look up lyrics."
      : query?.success ? access === "unknown" ? "Lookup access could not be checked. You can try a search." : "" : lrclib
        ? "LRCLIB needs the title, artist, album, and a recording between 1 second and 1 hour."
        : "Unison needs the title, artist, and ISRC for this exact recording."),
  } : undefined;
  return { candidate: enabled ? candidate : undefined, lookup };
}

export function useRemoteLyrics(track: PlaybackTrack, duration: number, access: LyricAccess, getToken?: () => Promise<string | null>,
  disabled: readonly LyricProviderId[] = [], settingsReady = true, cache?: UnisonCache) {
  const lrclib = useProviderLookup({ provider: "lrclib", access, track, duration, getToken, settingsReady, enabled: !disabled.includes("lrclib") });
  const unison = useProviderLookup({ provider: "unison", access, track, duration, getToken, settingsReady, cache, enabled: !disabled.includes("unison") });
  const candidates = useMemo(() => [lrclib.candidate, unison.candidate].filter((candidate) => candidate !== undefined),
    [lrclib.candidate, unison.candidate]);
  return {
    candidates,
    lookups: [lrclib.lookup, unison.lookup].filter((lookup) => lookup !== undefined),
  };
}
