import { describe, expect, it, vi } from "vitest";
import { edition, importedKnowledgeClaim } from "../shared/typography";
import {
  checkTypographyProviderHealth, createTypographyDiscoveryBatch, createTypographyKnowledgeProviderRegistry, discoverTypography,
  type TypographyKnowledgeProvider,
} from "../server/typography-knowledge-providers";
import {
  allowsAutomaticDiscovery, knowledgeProviderDefinition, typographyKnowledgeProviderRegistry,
} from "../shared/typography-providers";

const release = edition.parse({
  key: "fixture.original", title: "Fixture Album", artist: "Fixture Artist", edition: "Original",
  artworkHash: null, references: [], evidence: "Operator-reviewed fixture release.",
});

const claim = (fontId: string, variant?: string) => importedKnowledgeClaim.parse({
  role: "album-title", fontId, ...(variant ? { variant } : {}),
  source: "https://foundry.example/case-study", sourceType: "foundry-publication",
  citedOn: "2026-12-11", retrievedOn: "2026-12-11", tier: "documented", status: "proposed",
  customModification: false, letteringTreatment: "typeface", evidenceSummary: "The foundry source names this face for the album-title role.",
  permissionStatus: "reference-only", retentionPolicy: "claim-metadata-only", note: "Provider evidence awaiting review.",
});

const provider = (overrides: Partial<TypographyKnowledgeProvider> = {}): TypographyKnowledgeProvider => ({
  id: "fixture-provider", capabilities: ["attribution-discovery", "source-provenance"],
  access: { mode: "approved-api", policyReviewed: true, enabled: true,
    retention: "metadata-only", requestTimeoutMs: 100, maxRetries: 0 },
  async health() { return { state: "available", checkedAt: "2026-12-11T00:00:00Z" }; },
  async discover() { return { status: "matches", claims: [claim("fixture-font")] }; },
  ...overrides,
});

describe("typography knowledge provider policy", () => {
  it("does not call providers without reviewed, enabled automated access", async () => {
    const discover = vi.fn(async () => ({ status: "matches" as const, claims: [claim("fixture-font")] }));
    const result = await discoverTypography(provider({
      access: { mode: "manual-only", policyReviewed: true, enabled: false,
        retention: "metadata-only", requestTimeoutMs: 100, maxRetries: 0 },
      discover,
    }), release);

    expect(result).toEqual({ status: "blocked", reason: "access-policy" });
    expect(discover).not.toHaveBeenCalled();
  });

  it("keeps unreviewed external sources disabled for automated access", () => {
    for (const source of typographyKnowledgeProviderRegistry.filter(({ id }) => id !== "curated-manifest")) {
      if (!source.access.policyReviewed) expect(source.access.enabled).toBe(false);
      if (["musicbrainz", "cover-art-archive", "discogs"].includes(source.id)) {
        expect(allowsAutomaticDiscovery(source.access)).toBe(false);
      }
    }
  });

  it("defaults an unreviewed provider to disabled automated access", () => {
    const unreviewed = knowledgeProviderDefinition.parse({
      id: "new-source", name: "New source", capabilities: ["release-lookup", "source-provenance"],
      access: { mode: "approved-api", policyReviewed: false }, statusNote: "Awaiting review.",
    });

    expect(unreviewed.access.enabled).toBe(false);
    expect(allowsAutomaticDiscovery(unreviewed.access)).toBe(false);
    expect(() => knowledgeProviderDefinition.parse({
      ...unreviewed, access: { ...unreviewed.access, enabled: true },
    })).toThrow(/reviewed automated access mode/);
  });

  it("returns proposed claims from a permitted provider", async () => {
    await expect(discoverTypography(provider(), release)).resolves.toEqual({
      status: "matches", claims: [claim("fixture-font")],
    });
  });

  it("normalizes provider exceptions into a playback-safe failure", async () => {
    const result = await discoverTypography(provider({ async discover() { throw new Error("sensitive provider response"); } }), release);

    expect(result).toEqual({ status: "failed", reason: "provider-error" });
  });

  it("bounds provider calls that ignore their abort signal", async () => {
    const result = await discoverTypography(provider({
      access: { mode: "approved-api", policyReviewed: true, enabled: true,
        retention: "metadata-only", requestTimeoutMs: 100, maxRetries: 0 },
      async discover() { return await new Promise(() => {}); },
    }), release);

    expect(result).toEqual({ status: "failed", reason: "timeout" });
  });

  it("preserves conflicting provider evidence without choosing a winner", async () => {
    const result = await discoverTypography(provider({ async discover() {
      return { status: "matches", claims: [claim("first-font"), claim("second-font")] };
    } }), release);

    expect(result).toEqual({ status: "conflicting", claims: [claim("first-font"), claim("second-font")] });
  });

  it("preserves variant conflicts within one typeface family", async () => {
    const claims = [claim("fixture-font", "Regular"), claim("fixture-font", "Bold")];
    const result = await discoverTypography(provider({ async discover() {
      return { status: "matches", claims };
    } }), release);

    expect(result).toEqual({ status: "conflicting", claims });
  });

  it("rejects provider claims that try to bypass review", async () => {
    const result = await discoverTypography(provider({ async discover() {
      return { status: "matches", claims: [{ ...claim("fixture-font"), status: "reviewed" }] } as never;
    } }), release);

    expect(result).toEqual({ status: "failed", reason: "invalid-response" });
  });

  it("requires a provider request gate before making rate-limited calls", async () => {
    const discover = vi.fn(async () => ({ status: "none" as const }));
    const result = await discoverTypography(provider({
      access: { mode: "approved-api", policyReviewed: true, enabled: true,
        retention: "metadata-only", minimumIntervalMs: 1_000, requestTimeoutMs: 100, maxRetries: 0 },
      discover,
    }), release);

    expect(result).toEqual({ status: "blocked", reason: "rate-limiter-unavailable" });
    expect(discover).not.toHaveBeenCalled();
  });

  it("reports health without contacting an adapter disabled by policy", async () => {
    const health = vi.fn(async () => ({ state: "available" as const, checkedAt: "2026-12-11T00:00:00Z" }));
    const result = await checkTypographyProviderHealth(provider({
      access: { mode: "disabled", policyReviewed: false, enabled: false, retention: "none",
        requestTimeoutMs: 100, maxRetries: 0 }, health,
    }));

    expect(result.state).toBe("disabled");
    expect(health).not.toHaveBeenCalled();
  });

  it("bounds provider health checks", async () => {
    const result = await checkTypographyProviderHealth(provider({
      async health() { return await new Promise(() => {}); },
    }));

    expect(result.state).toBe("unavailable");
  });

  it("retries transient provider failures with exponential backoff", async () => {
    let attempts = 0;
    const wait = vi.fn(async () => {});
    const result = await discoverTypography(provider({
      access: { mode: "approved-api", policyReviewed: true, enabled: true,
        retention: "metadata-only", minimumIntervalMs: 1_000, requestTimeoutMs: 100, maxRetries: 1 },
      async discover() {
        attempts += 1;
        if (attempts === 1) throw new Error("temporary outage");
        return { status: "none" };
      },
    }), release, { rateLimitGate: async () => true, wait });

    expect(result).toEqual({ status: "none" });
    expect(attempts).toBe(2);
    expect(wait).toHaveBeenCalledWith(250);
  });

  it("reuses permitted edition misses until expiry and charges subsequent requests", async () => {
    let now = 1;
    const run = createTypographyDiscoveryBatch({ requestLimit: 2, missTtlMs: 10, now: () => now });
    const discover = vi.fn(async () => ({ status: "none" as const }));
    const adapter = provider({ discover });
    await expect(run(adapter, release)).resolves.toEqual({ status: "none" });
    await expect(run(adapter, release)).resolves.toEqual({ status: "none" });
    expect(discover).toHaveBeenCalledTimes(1);
    now += 10;
    await expect(run(adapter, release)).resolves.toEqual({ status: "none" });
    expect(discover).toHaveBeenCalledTimes(2);
    await expect(run(adapter, { ...release, key: "fixture.alternate" })).resolves.toEqual({
      status: "blocked", reason: "request-budget",
    });
  });

  it("shares the attempt cap across concurrent discoveries and never caches errors", async () => {
    const rateLimitGate = async () => true;
    const run = createTypographyDiscoveryBatch({ requestLimit: 2, missTtlMs: 1_000, rateLimitGate });
    const discover = vi.fn(async () => { throw new Error("temporary outage"); });
    const adapter = provider({ discover, access: { ...provider().access, minimumIntervalMs: 1 } });
    const outcomes = await Promise.all([run(adapter, release), run(adapter, release), run(adapter, release)]);
    expect(outcomes).toContainEqual({ status: "blocked", reason: "request-budget" });
    expect(outcomes.filter(({ status }) => status === "failed")).toHaveLength(2);
    expect(discover).toHaveBeenCalledTimes(2);
  });

  it("does not start an adapter if its rate gate opens after timeout", async () => {
    let allow: ((allowed: boolean) => void) | undefined;
    const rateLimitGate = () => new Promise<boolean>((resolve) => { allow = resolve; });
    const run = createTypographyDiscoveryBatch({ requestLimit: 1, missTtlMs: 0, rateLimitGate });
    const discover = vi.fn(async () => ({ status: "none" as const }));
    const adapter = provider({ discover, access: { ...provider().access, minimumIntervalMs: 1 } });
    await expect(run(adapter, release)).resolves.toEqual({ status: "failed", reason: "timeout" });
    expect(allow).toBeDefined();
    allow?.(true);
    await Promise.resolve();
    expect(discover).not.toHaveBeenCalled();
  });

  it("adds providers by registration without changing the resolver", () => {
    const adapter = provider();
    const registry = createTypographyKnowledgeProviderRegistry([adapter]);

    expect(registry.get("fixture-provider")).toBe(adapter);
    expect(registry.list()).toEqual([adapter]);
    expect(() => createTypographyKnowledgeProviderRegistry([adapter, adapter])).toThrow(/duplicate provider/);
  });
});
