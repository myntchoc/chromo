import { type RefObject, useEffect, useRef, useState } from "react";

type FullscreenMode = "off" | "native" | "viewport";
type FullscreenView = "player" | "lyrics";

export function usePlayerFullscreen(root: RefObject<HTMLElement | null>) {
  const [mode, setMode] = useState<FullscreenMode>("off");
  const [controls, setControls] = useState(true);
  const [view, setView] = useState<FullscreenView>("player");
  const pending = useRef(false);
  const returnTo = useRef<HTMLButtonElement>(null);
  const exit = useRef<HTMLButtonElement>(null);
  const reveal = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const active = mode !== "off";

  useEffect(() => {
    function sync() {
      setMode((previous) => document.fullscreenElement && root.current === document.fullscreenElement
        ? "native" : previous === "native" ? "off" : previous);
    }
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [root]);

  useEffect(() => {
    if (mode !== "viewport") return;
    function leaveOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || root.current?.querySelector("dialog[open]")) return;
      event.preventDefault();
      setMode("off");
    }
    document.addEventListener("keydown", leaveOnEscape);
    return () => document.removeEventListener("keydown", leaveOnEscape);
  }, [mode, root]);

  useEffect(() => {
    if (active) {
      restoreFocus.current = true;
      (controls ? exit : reveal).current?.focus({ preventScroll: true });
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      returnTo.current?.focus({ preventScroll: true });
    }
  }, [active, controls]);

  async function enter(next: FullscreenView, trigger: HTMLButtonElement) {
    const player = root.current;
    if (!player || pending.current) return;
    pending.current = true;
    returnTo.current = trigger;
    setView(next);
    setControls(true);
    try {
      if (document.fullscreenEnabled && player.requestFullscreen) {
        await player.requestFullscreen();
        if (document.fullscreenElement === player) setMode("native");
      } else {
        setMode("viewport");
      }
    } catch {
      if (player.isConnected) setMode("viewport");
    } finally {
      pending.current = false;
    }
  }

  async function leave() {
    if (document.fullscreenElement === root.current && document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch { return; }
    }
    setMode("off");
  }

  return { mode, active, lyrics: active && view === "lyrics", controls, setControls, exit, reveal, enter, leave };
}
