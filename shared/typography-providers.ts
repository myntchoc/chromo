import { z } from "zod";

export const knowledgeProviderAccessMode = z.enum([
  "manual-only", "approved-api", "licensed-dataset", "approved-automated", "disabled",
]);

export const knowledgeProviderCapability = z.enum([
  "release-lookup", "attribution-discovery", "reviewed-record-import", "source-provenance",
  "evidence-validation", "font-catalog", "community-submission",
]);

const automatedProviderModes = new Set(["approved-api", "licensed-dataset", "approved-automated"]);
const isAutomatedProviderMode = (mode: string) => automatedProviderModes.has(mode);

export const knowledgeProviderAccess = z.object({
  mode: knowledgeProviderAccessMode,
  policyReviewed: z.boolean(),
  enabled: z.boolean().default(false),
  retention: z.enum(["none", "metadata-only", "license-governed"]).default("none"),
  minimumIntervalMs: z.int().min(0).max(60_000).optional(),
  requestTimeoutMs: z.int().min(100).max(30_000).default(5_000),
  maxRetries: z.int().min(0).max(3).default(0),
}).strict().superRefine((policy, context) => {
  const automatedMode = isAutomatedProviderMode(policy.mode);
  if (policy.enabled && (!automatedMode || !policy.policyReviewed)) {
    context.addIssue({ code: "custom", path: ["enabled"], message: "Automated access requires a reviewed automated access mode" });
  }
  if (policy.mode === "disabled" && policy.enabled) {
    context.addIssue({ code: "custom", path: ["enabled"], message: "Disabled providers cannot be enabled" });
  }
  if (policy.maxRetries > 0 && policy.minimumIntervalMs === undefined) {
    context.addIssue({ code: "custom", path: ["minimumIntervalMs"], message: "Retries require an explicit provider request interval" });
  }
});

export const knowledgeProviderDefinition = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  name: z.string().trim().min(1).max(120),
  capabilities: z.array(knowledgeProviderCapability).min(1).max(12),
  access: knowledgeProviderAccess,
  statusNote: z.string().trim().min(1).max(300),
}).strict().superRefine((provider, context) => {
  if (provider.capabilities.includes("attribution-discovery") && !provider.capabilities.includes("source-provenance")) {
    context.addIssue({ code: "custom", path: ["capabilities"], message: "Attribution providers must retain source provenance" });
  }
});

export const knowledgeProviderDefinitions = [
  {
    id: "curated-manifest", name: "Reviewed local manifest",
    capabilities: ["reviewed-record-import", "source-provenance", "evidence-validation"],
    access: { mode: "manual-only", policyReviewed: true, enabled: false, retention: "metadata-only" },
    statusNote: "Existing operator-reviewed imports remain the approved attribution ingestion path.",
  },
  {
    id: "licensed-credit-export", name: "Permitted typography credit export",
    capabilities: ["attribution-discovery", "source-provenance", "evidence-validation"],
    access: { mode: "licensed-dataset", policyReviewed: false, enabled: false, retention: "license-governed" },
    statusNote: "Local export ingestion requires a reviewed license for the specific dataset. Imported claims remain proposed.",
  },
  {
    id: "fonts-in-use", name: "Fonts In Use",
    capabilities: ["attribution-discovery", "source-provenance"],
    access: { mode: "manual-only", policyReviewed: false, enabled: false, retention: "none" },
    statusNote: "Manual review only; automated access requires permission and retention review.",
  },
  {
    id: "font-meme", name: "Font Meme",
    capabilities: ["attribution-discovery", "source-provenance"],
    access: { mode: "manual-only", policyReviewed: false, enabled: false, retention: "none" },
    statusNote: "Manual review only; automated access has not been approved.",
  },
  {
    id: "official-credits", name: "Official designer, foundry, artist and label sources",
    capabilities: ["attribution-discovery", "source-provenance", "evidence-validation"],
    access: { mode: "manual-only", policyReviewed: true, enabled: false, retention: "metadata-only" },
    statusNote: "A human-reviewed citation can be imported; each source remains subject to its own terms.",
  },
  {
    id: "musicbrainz", name: "MusicBrainz",
    capabilities: ["release-lookup", "source-provenance"],
    access: {
      mode: "disabled", policyReviewed: false, enabled: false, retention: "metadata-only",
      minimumIntervalMs: 1_000, requestTimeoutMs: 5_000, maxRetries: 0,
    },
    statusNote: "Automated release lookup is disabled. The operator barcode lookup requires an explicit access mode and maintainer contact.",
  },
  {
    id: "cover-art-archive", name: "Cover Art Archive",
    capabilities: ["release-lookup", "source-provenance"],
    access: { mode: "disabled", policyReviewed: false, enabled: false, retention: "none" },
    statusNote: "No automated adapter or artwork-analysis permission is configured.",
  },
  {
    id: "discogs", name: "Discogs",
    capabilities: ["release-lookup", "source-provenance"],
    access: { mode: "disabled", policyReviewed: false, enabled: false, retention: "none" },
    statusNote: "No credentials, permission review or automated adapter is configured.",
  },
  {
    id: "google-fonts", name: "Google Fonts",
    capabilities: ["font-catalog", "reviewed-record-import", "evidence-validation"],
    access: { mode: "licensed-dataset", policyReviewed: true, enabled: false, retention: "license-governed" },
    statusNote: "Existing pinned catalog ingestion remains separate; this registry does not trigger network access.",
  },
  {
    id: "community-submission", name: "Community evidence submissions",
    capabilities: ["community-submission", "source-provenance"],
    access: { mode: "manual-only", policyReviewed: false, enabled: false, retention: "none" },
    statusNote: "Existing feedback is personal feedback only; shared attribution submissions require moderation work.",
  },
] as const;

export const typographyKnowledgeProviderRegistry = knowledgeProviderDefinitions.map((provider) =>
  knowledgeProviderDefinition.parse(provider));

export type KnowledgeProviderAccess = z.infer<typeof knowledgeProviderAccess>;
export type KnowledgeProviderCapability = z.infer<typeof knowledgeProviderCapability>;
export type KnowledgeProviderDefinition = z.infer<typeof knowledgeProviderDefinition>;

export function allowsAutomaticDiscovery(access: KnowledgeProviderAccess) {
  return access.enabled && access.policyReviewed &&
    isAutomatedProviderMode(access.mode);
}
