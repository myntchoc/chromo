export function retryAfterSeconds(header: string | null, now: number): number | undefined {
  const value = header?.trim() ?? "";
  if (/^\d{1,9}$/.test(value)) return Math.max(1, Number(value));
  if (!/^[a-z]{3}[a-z]*[, ]/i.test(value)) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(1, Math.ceil((time - now) / 1000)) : undefined;
}

// Each provider instance owns its in-flight flag and cooldown.
export function lookupGate(now: () => number, spacingMs = 0) {
  let active = false;
  let retryAt = 0;
  const limited = (retryAfterSeconds: number) => ({ kind: "rate_limited", retryAfterSeconds } as const);
  return {
    start() {
      const remaining = retryAt - now();
      if (remaining > 0) return limited(Math.ceil(remaining / 1000));
      if (active) return limited(1);
      active = true;
    },
    defer(seconds: number) {
      retryAt = now() + seconds * 1000;
      return limited(seconds);
    },
    finish() {
      active = false;
      if (spacingMs) retryAt = Math.max(retryAt, now() + spacingMs);
    },
  };
}
