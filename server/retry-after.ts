export function retryAfterSeconds(header: string | null, now: number): number | undefined {
  const value = header?.trim() ?? "";
  if (/^\d{1,9}$/.test(value)) return Math.max(1, Number(value));
  if (!/^[a-z]{3}[a-z]*[, ]/i.test(value)) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(1, Math.ceil((time - now) / 1000)) : undefined;
}
