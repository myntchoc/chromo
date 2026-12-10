import { useEffect, useState } from "react";
import { readSessionToken } from "../session-token";
import {
  defaultPreferences, type Preferences, type PreferencesPatch, savedPreferencesResponse, storedPreferences,
} from "../../shared/contracts";

const storageKey = "chromo-demo-preferences";
type ReadToken = () => Promise<string | null>;

export function preferenceChanges(saved: Preferences, draft: Preferences): PreferencesPatch {
  const changed: PreferencesPatch = {};
  if (saved.preferWordSync !== draft.preferWordSync) changed.preferWordSync = draft.preferWordSync;
  if (saved.reducedMotion !== draft.reducedMotion) changed.reducedMotion = draft.reducedMotion;
  if (saved.themeIntensity !== draft.themeIntensity) changed.themeIntensity = draft.themeIntensity;
  if (saved.highContrast !== draft.highContrast) changed.highContrast = draft.highContrast;
  if (saved.preferReadingFont !== draft.preferReadingFont) changed.preferReadingFont = draft.preferReadingFont;
  if (saved.manualLyricOffsetMs !== draft.manualLyricOffsetMs) changed.manualLyricOffsetMs = draft.manualLyricOffsetMs;
  if (saved.providerPriority.length !== draft.providerPriority.length ||
    saved.providerPriority.some((provider, index) => provider !== draft.providerPriority[index])) {
    changed.providerPriority = draft.providerPriority;
  }
  if (saved.disabledLyricProviders.length !== draft.disabledLyricProviders.length ||
    saved.disabledLyricProviders.some((provider) => !draft.disabledLyricProviders.includes(provider))) {
    changed.disabledLyricProviders = draft.disabledLyricProviders;
  }
  return changed;
}

function browserPreferences(): Preferences {
  try {
    return storedPreferences.parse(JSON.parse(localStorage.getItem(storageKey) ?? "null"));
  } catch {
    return defaultPreferences;
  }
}

export async function accountPreferences(
  getToken: ReadToken, signal: AbortSignal, patch?: PreferencesPatch, transport = fetch,
): Promise<Preferences> {
  const token = await readSessionToken(getToken, signal);
  signal.throwIfAborted();
  if (!token) throw new Error("Your session expired. Sign in again to sync settings.");
  const response = await transport("/api/preferences?view=studio", {
    method: patch ? "PATCH" : "GET",
    headers: {
      authorization: `Bearer ${token}`,
      ...(patch ? { "content-type": "application/json" } : {}),
    },
    body: patch ? JSON.stringify(patch) : undefined,
    redirect: "error",
    credentials: "same-origin",
    signal,
  });
  if (response.status === 401) throw new Error("Your session expired. Sign in again to sync settings.");
  if (!response.ok) throw new Error("Account settings are temporarily unavailable.");
  const envelope = savedPreferencesResponse.safeParse(await response.json().catch(() => undefined));
  signal.throwIfAborted();
  if (!envelope.success) throw new Error("Account settings returned an invalid response.");
  const { preferencesVersion: _version, updatedAt: _updated, ...values } = envelope.data;
  return values;
}

export function useStudioPreferences(getToken?: ReadToken) {
  const [saved, setSaved] = useState(() => getToken ? defaultPreferences : browserPreferences());
  const [draft, setDraft] = useState(saved);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [ready, setReady] = useState(!getToken);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const changes = preferenceChanges(saved, draft);
  const changed = Object.keys(changes).length > 0;

  // biome-ignore lint/correctness/useExhaustiveDependencies: The retry button requests a fresh account read.
  useEffect(() => {
    if (!getToken) return;
    const controller = new AbortController();
    setReady(false);
    setMessage("");
    accountPreferences(getToken, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then((values) => {
      if (controller.signal.aborted) return;
      setSaved(values);
      setDraft(values);
      setReady(true);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setMessage(error instanceof DOMException && error.name === "TimeoutError" ? "Loading account settings timed out." :
          error instanceof Error ? error.message : "Account settings are temporarily unavailable.");
      }
    });
    return () => controller.abort();
  }, [getToken, loadAttempt]);

  function update(patch: PreferencesPatch) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setMessage("");
  }

  async function save() {
    if (!ready || saving || !changed) return;
    setSaving(true);
    setMessage("");
    try {
      let values = draft;
      if (getToken) values = await accountPreferences(getToken, AbortSignal.timeout(8000), changes);
      else localStorage.setItem(storageKey, JSON.stringify(draft));
      setSaved(values);
      setDraft(values);
      setMessage(getToken ? "Saved to your Chromo account." : "Saved in this browser.");
    } catch (error) {
      setMessage(error instanceof DOMException && error.name === "TimeoutError" ? "Saving settings timed out. Try again." :
        error instanceof Error ? error.message : "Settings could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return { draft, update, ready, saving, changed, message, save, retry: () => setLoadAttempt((attempt) => attempt + 1) };
}
