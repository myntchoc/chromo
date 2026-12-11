import { z } from "zod";
import { hasConflictingTypefaceClaims, importedKnowledgeClaim, type KnowledgeClaim, type ReleaseEdition } from "../shared/typography";
import {
  allowsAutomaticDiscovery, knowledgeProviderDefinition,
  type KnowledgeProviderAccess,
  type KnowledgeProviderCapability,
} from "../shared/typography-providers";

export const providerHealth = z.object({
  state: z.enum(["available", "degraded", "unavailable", "disabled", "not-configured"]),
  checkedAt: z.iso.datetime(), detail: z.string().max(240).optional(),
}).strict();

const providerDiscoveryResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("none") }).strict(),
  z.object({ status: z.literal("matches"), claims: z.array(importedKnowledgeClaim).min(1).max(20) }).strict(),
  z.object({ status: z.literal("conflicting"), claims: z.array(importedKnowledgeClaim).min(2).max(20) }).strict(),
]);

export type ProviderHealth = z.infer<typeof providerHealth>;
export type ProviderDiscoveryResult = z.infer<typeof providerDiscoveryResult>;

export type DiscoveryContext = { signal: AbortSignal };
export type TypographyKnowledgeProvider = {
  id: string;
  capabilities: KnowledgeProviderCapability[];
  access: KnowledgeProviderAccess;
  health(): Promise<ProviderHealth>;
  discover?(release: ReleaseEdition, context: DiscoveryContext): Promise<ProviderDiscoveryResult>;
};

export type DiscoveryOutcome =
  | { status: "blocked"; reason: "access-policy" | "unsupported-capability" | "rate-limiter-unavailable" | "provider-rate-limit" | "request-budget" }
  | { status: "none" }
  | { status: "matches"; claims: KnowledgeClaim[] }
  | { status: "conflicting"; claims: KnowledgeClaim[] }
  | { status: "failed"; reason: "timeout" | "provider-error" | "invalid-response" };

export type ProviderRateLimitGate = (
  providerId: string, minimumIntervalMs: number, signal: AbortSignal,
) => Promise<boolean>;

type DiscoveryOptions = {
  rateLimitGate?: ProviderRateLimitGate;
  wait?: (milliseconds: number) => Promise<void>;
  budget?: { remaining: number };
};

const defaultWait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

class ProviderTimeoutError extends Error {}

async function withProviderTimeout<T>(milliseconds: number, operation: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ProviderTimeoutError());
    }, milliseconds);
  });
  try {
    return await Promise.race([operation(controller.signal), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function validatedProvider(provider: TypographyKnowledgeProvider) {
  return knowledgeProviderDefinition.safeParse({
    id: provider.id, name: provider.id, capabilities: provider.capabilities, access: provider.access, statusNote: "Runtime provider adapter.",
  });
}

function claimsAreProposed(claims: KnowledgeClaim[]) {
  return claims.every((claim) => claim.status === "proposed");
}

function hasConflictingAttributions(claims: KnowledgeClaim[]) {
  return hasConflictingTypefaceClaims(claims);
}

export async function discoverTypography(
  provider: TypographyKnowledgeProvider,
  release: ReleaseEdition,
  options: DiscoveryOptions = {},
): Promise<DiscoveryOutcome> {
  const definition = validatedProvider(provider);
  if (!definition.success || !allowsAutomaticDiscovery(provider.access)) {
    return { status: "blocked", reason: "access-policy" };
  }
  const discover = provider.discover;
  if (!provider.capabilities.includes("attribution-discovery") || !discover) {
    return { status: "blocked", reason: "unsupported-capability" };
  }

  const minimumIntervalMs = provider.access.minimumIntervalMs ?? 0;
  const rateLimitGate = options.rateLimitGate;
  if (minimumIntervalMs && !rateLimitGate) {
    return { status: "blocked", reason: "rate-limiter-unavailable" };
  }

  const wait = options.wait ?? defaultWait;
  for (let attempt = 0; attempt <= provider.access.maxRetries; attempt += 1) {
    try {
      const outcome = await withProviderTimeout(provider.access.requestTimeoutMs, async (signal) => {
        if (options.budget && options.budget.remaining <= 0) return { kind: "budget" } as const;
        if (rateLimitGate && !await rateLimitGate(provider.id, minimumIntervalMs, signal)) {
          return { kind: "blocked" } as const;
        }
        if (signal.aborted) throw new ProviderTimeoutError();
        if (options.budget) {
          if (options.budget.remaining <= 0) return { kind: "budget" } as const;
          options.budget.remaining -= 1;
        }
        return { kind: "result", value: await discover(release, { signal }) } as const;
      });
      if (outcome.kind === "blocked") return { status: "blocked", reason: "provider-rate-limit" };
      if (outcome.kind === "budget") return { status: "blocked", reason: "request-budget" };
      const raw = outcome.value;
      const parsed = providerDiscoveryResult.safeParse(raw);
      if (!parsed.success || (parsed.data.status !== "none" && !claimsAreProposed(parsed.data.claims))) {
        return { status: "failed", reason: "invalid-response" };
      }
      if (parsed.data.status === "none") return parsed.data;
      if (parsed.data.status === "conflicting" || hasConflictingAttributions(parsed.data.claims)) {
        return { status: "conflicting", claims: parsed.data.claims };
      }
      return parsed.data;
    } catch (error) {
      if (attempt >= provider.access.maxRetries) {
        return { status: "failed", reason: error instanceof ProviderTimeoutError ? "timeout" : "provider-error" };
      }
      await wait(Math.min(250 * 2 ** attempt, 2_000));
    }
  }
  return { status: "failed", reason: "provider-error" };
}

export async function checkTypographyProviderHealth(provider: TypographyKnowledgeProvider): Promise<ProviderHealth> {
  const definition = validatedProvider(provider);
  const checkedAt = new Date().toISOString();
  if (!definition.success) return { state: "not-configured", checkedAt, detail: "Provider configuration is invalid." };
  if (!allowsAutomaticDiscovery(provider.access)) {
    return { state: "disabled", checkedAt, detail: "Automated provider access is disabled by policy." };
  }

  try {
    const health = await withProviderTimeout(provider.access.requestTimeoutMs, () => provider.health());
    const parsed = providerHealth.safeParse(health);
    return parsed.success ? parsed.data : { state: "unavailable", checkedAt, detail: "Provider health response is invalid." };
  } catch {
    return { state: "unavailable", checkedAt, detail: "Provider health check failed or timed out." };
  }
}

export function createTypographyKnowledgeProviderRegistry<T extends TypographyKnowledgeProvider>(providers: T[]) {
  const byId = new Map<string, T>();
  for (const provider of providers) {
    if (!validatedProvider(provider).success || byId.has(provider.id)) {
      throw new Error("Typography knowledge provider registry contains an invalid or duplicate provider");
    }
    byId.set(provider.id, provider);
  }
  return {
    get(id: string) { return byId.get(id); },
    list() { return [...byId.values()]; },
  };
}

export type DiscoveryMissStore = {
  has(key: string): Promise<boolean>;
  save(key: string, ttlMs: number): Promise<void>;
};

export function createTypographyDiscoveryBatch({
  requestLimit, missTtlMs, rateLimitGate, missStore, now = Date.now,
}: {
  requestLimit: number;
  missTtlMs: number;
  rateLimitGate?: ProviderRateLimitGate;
  missStore?: DiscoveryMissStore;
  now?: () => number;
}) {
  if (!Number.isSafeInteger(requestLimit) || requestLimit < 0 ||
      !Number.isSafeInteger(missTtlMs) || missTtlMs < 0) {
    throw new RangeError("Discovery request limit and miss TTL must be nonnegative integers");
  }
  const budget = { remaining: requestLimit };
  const misses = new Map<string, number>();
  return async (provider: TypographyKnowledgeProvider, release: ReleaseEdition): Promise<DiscoveryOutcome> => {
    const cacheAllowed = missTtlMs > 0 && validatedProvider(provider).success &&
      allowsAutomaticDiscovery(provider.access) && provider.access.retention !== "none" &&
      provider.capabilities.includes("attribution-discovery") && Boolean(provider.discover);
    const cacheKey = JSON.stringify([provider.id, provider.access, provider.capabilities, missTtlMs, release]);
    if (cacheAllowed) {
      try {
        const cached = missStore ? await missStore.has(cacheKey) : (misses.get(cacheKey) ?? 0) > now();
        if (cached) return { status: "none" };
      } catch {
        return { status: "failed", reason: "provider-error" };
      }
      misses.delete(cacheKey);
    }
    const outcome = await discoverTypography(provider, release, { budget, rateLimitGate });
    if (outcome.status === "none" && cacheAllowed) {
      try {
        if (missStore) await missStore.save(cacheKey, missTtlMs);
        else misses.set(cacheKey, now() + missTtlMs);
      } catch {
        return { status: "failed", reason: "provider-error" };
      }
    }
    return outcome;
  };
}
