import { z } from "zod";
import { importedKnowledgeClaim, type KnowledgeClaim, type ReleaseEdition } from "../shared/typography";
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
  | { status: "blocked"; reason: "access-policy" | "unsupported-capability" | "rate-limiter-unavailable" }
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
};

const defaultWait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function validatedProvider(provider: TypographyKnowledgeProvider) {
  return knowledgeProviderDefinition.safeParse({
    id: provider.id, name: provider.id, capabilities: provider.capabilities, access: provider.access, statusNote: "Runtime provider adapter.",
  });
}

function claimsAreProposed(claims: KnowledgeClaim[]) {
  return claims.every((claim) => claim.status === "proposed");
}

function hasConflictingAttributions(claims: KnowledgeClaim[]) {
  const fontsByRole = new Map<string, Set<string>>();
  for (const claim of claims) {
    const fonts = fontsByRole.get(claim.role) ?? new Set<string>();
    fonts.add(claim.fontId);
    fontsByRole.set(claim.role, fonts);
  }
  return [...fontsByRole.values()].some((fonts) => fonts.size > 1);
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
  if (!provider.capabilities.includes("attribution-discovery") || !provider.discover) {
    return { status: "blocked", reason: "unsupported-capability" };
  }

  const minimumIntervalMs = provider.access.minimumIntervalMs ?? 0;
  if (minimumIntervalMs && !options.rateLimitGate) {
    return { status: "blocked", reason: "rate-limiter-unavailable" };
  }

  const wait = options.wait ?? defaultWait;
  for (let attempt = 0; attempt <= provider.access.maxRetries; attempt += 1) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(new Error("provider-timeout"));
        }, provider.access.requestTimeoutMs);
      });
      if (minimumIntervalMs) {
        const permitted = await Promise.race([
          options.rateLimitGate?.(provider.id, minimumIntervalMs, controller.signal) ?? Promise.resolve(false), timeout,
        ]);
        if (!permitted) return { status: "blocked", reason: "rate-limiter-unavailable" };
      }

      const raw = await Promise.race([provider.discover(release, { signal: controller.signal }), timeout]);
      const parsed = providerDiscoveryResult.safeParse(raw);
      if (!parsed.success || (parsed.data.status !== "none" && !claimsAreProposed(parsed.data.claims))) {
        return { status: "failed", reason: "invalid-response" };
      }
      if (parsed.data.status === "none") return parsed.data;
      if (parsed.data.status === "conflicting" || hasConflictingAttributions(parsed.data.claims)) {
        return { status: "conflicting", claims: parsed.data.claims };
      }
      return parsed.data;
    } catch {
      if (attempt >= provider.access.maxRetries) {
        return { status: "failed", reason: timedOut ? "timeout" : "provider-error" };
      }
      await wait(Math.min(250 * 2 ** attempt, 2_000));
    } finally {
      if (timer !== undefined) clearTimeout(timer);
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

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("provider-health-timeout")), provider.access.requestTimeoutMs);
    });
    const health = await Promise.race([provider.health(), timeout]);
    const parsed = providerHealth.safeParse(health);
    return parsed.success ? parsed.data : { state: "unavailable", checkedAt, detail: "Provider health response is invalid." };
  } catch {
    return { state: "unavailable", checkedAt, detail: "Provider health check failed or timed out." };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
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
