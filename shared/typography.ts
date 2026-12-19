import { z } from "zod";

export const assetHash = z.string().regex(/^[a-f0-9]{64}$/);
export const fontId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/);
const label = z.string().trim().min(1).max(180);
export const typographyRoles = ["album-title", "track-title", "artist-name", "primary-lyrics", "secondary-lyrics", "translation", "romanization"] as const;
export const typographyRole = z.enum(typographyRoles);
export type TypographyRole = z.infer<typeof typographyRole>;
export const typographyRecognitionRoles = ["album-title", "artist-name"] as const;
export type TypographyRecognitionRole = (typeof typographyRecognitionRoles)[number];

const providerReference = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const musicBrainzId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());
export const releaseBarcode = z.string().regex(/^(?:[0-9]{8}|[0-9]{12}|[0-9]{13}|[0-9]{14})$/).refine((value) => {
  const digits = [...value].map(Number);
  const checkDigit = digits.pop();
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return checkDigit === (10 - sum % 10) % 10;
}, "Invalid UPC/EAN check digit");
export const releaseReference = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("spotify"), id: providerReference }),
  z.object({ provider: z.literal("apple"), id: providerReference }),
  z.object({ provider: z.literal("youtube"), id: providerReference }),
  z.object({ provider: z.literal("artwork"), id: assetHash }),
  z.object({ provider: z.literal("open-album-artwork"), id: assetHash }),
  z.object({ provider: z.literal("musicbrainz-release"), id: musicBrainzId }),
  z.object({ provider: z.literal("discogs-release"), id: z.string().regex(/^[1-9][0-9]{0,11}$/) }),
  z.object({ provider: z.literal("barcode"), id: releaseBarcode }),
  z.object({ provider: z.literal("audio"), id: assetHash }),
]);
export type ReleaseReference = z.infer<typeof releaseReference>;

export const material = z.enum(["flat", "ink", "chrome", "metal", "neon", "glass", "foil", "distressed", "halftone", "iridescent"]);
export const direction = z.object({
  material, texture: z.number().min(0).max(1), tracking: z.number().min(-.035).max(.08),
  width: z.number().min(.85).max(1.12), slant: z.number().min(-10).max(10),
  composition: z.enum(["start", "center", "end"]),
  letterCase: z.enum(["uppercase", "lowercase"]).optional(),
  motion: z.enum(["fluid", "mechanical", "elastic", "restrained", "rhythmic", "atmospheric"]),
});
export type TypographyDirection = z.infer<typeof direction>;
export const neutralDirection: TypographyDirection = {
  material: "flat", texture: 0, tracking: 0, width: 1, slant: 0, composition: "start", motion: "restrained",
};

export const axisTag = z.string().regex(/^[A-Za-z0-9 ]{4}$/);
const axes = z.record(axisTag, z.number().min(-100000).max(100000));
const unicodePoint = z.int().min(0).max(0x10ffff);
export const fontCoverage = z.array(z.tuple([unicodePoint, unicodePoint])).max(25_000);
export const fontSubset = z.object({ sha256: assetHash, coverage: fontCoverage });
export const renderingFont = z.object({
  id: fontId, family: label, variant: label, hash: assetHash, notice: assetHash,
  classification: z.string().max(60),
  weight: z.number().int().min(1).max(1000), italic: z.boolean(),
  axes: z.array(z.object({ tag: axisTag, min: z.number(), default: z.number(), max: z.number() })).max(64),
  coverage: fontCoverage, subset: fontSubset.optional(),
  scripts: z.array(z.string().length(4)).max(180), languages: z.array(z.string().max(40)).max(180),
});
export type RenderingFont = z.infer<typeof renderingFont>;

export const coverFontCatalog = z.object({
  version: assetHash.nullable(),
  fonts: renderingFont.array().max(24),
});
export type CoverFontCatalog = z.infer<typeof coverFontCatalog>;

export const fontVariantOrigin = renderingFont.pick({ family: true, variant: true, weight: true, italic: true })
  .extend({ familyId: fontId });

export function compareFontVariants(original: Pick<RenderingFont, "weight" | "italic">,
  first: Pick<RenderingFont, "weight" | "italic" | "id">, second: Pick<RenderingFont, "weight" | "italic" | "id">) {
  return Number(first.italic !== original.italic) - Number(second.italic !== original.italic) ||
    Math.abs(first.weight - original.weight) - Math.abs(second.weight - original.weight) ||
    first.id.localeCompare(second.id);
}

export const catalogFont = z.object({
  id: fontId, family: label, variant: label, classification: z.string().max(60),
  scripts: z.array(z.string().length(4)).max(180),
  provider: z.string().max(60).optional(),
  weight: renderingFont.shape.weight.optional(),
  italic: z.boolean().optional(),
  languages: renderingFont.shape.languages.optional(),
});
const fraction = z.number().min(0).max(1);
const candidate = z.object({
  fontId, familyId: fontId, similarity: z.number().min(0).max(1), retrievalRank: z.int().min(1).max(24),
  shape: fraction.optional(), proportions: fraction.optional(),
  relativeWidth: z.number().min(.1).max(10).optional(), axes,
});
const coverStyle = z.object({
  fontId: z.literal("archivo.regular"),
  axes: z.object({ wght: z.union([z.literal(300), z.literal(400), z.literal(600)]),
    wdth: z.union([z.literal(75), z.literal(100), z.literal(125)]) }),
  tracking: direction.shape.tracking,
});
export const recognition = z.object({
  model: label, catalogVersion: assetHash, artworkHash: assetHash,
  regions: z.array(z.object({
    text: z.string().max(100), ocrConfidence: z.number().min(0).max(1),
    bounds: z.tuple([fraction, fraction, fraction, fraction]),
    orientation: z.number().min(-180).max(180),
    perspective: z.object({ rightHeightRatio: z.number().min(.59).max(1.7), supportingGlyphs: z.int().min(5).max(40) }).optional(),
    role: z.enum(["album-title", "artist-name", "ambiguous", "other"]),
    association: z.enum(["title-fragment", "title-fragment-crop", "shared-ocr-line", "contrast-recovery", "sharpening-recovery", "fuzzy-title-recovery", "stripe-recovery", "secondary-ocr"]).optional(),
    classification: z.enum(["unclassified", "typeface-like", "unresolved-lettering", "connected-lettering"]),
    scripts: z.array(z.string().length(4)).max(32),
    candidates: z.array(candidate).max(12), match: fontId.nullable(), style: coverStyle.optional(),
  })).max(12),
});
export type Recognition = z.infer<typeof recognition>;

export function coverTextKey(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, "");
}

export function recognitionFontIds(regions: Recognition["regions"]) {
  return regions.flatMap(({ candidates, style }) => [...candidates.map(({ fontId }) => fontId), ...(style ? [style.fontId] : [])]);
}

export function observedTitleStyle(regions: readonly Recognition["regions"][number][], title: string) {
  const [region] = regions;
  if (regions.length !== 1 || region?.role !== "album-title" || region.ocrConfidence < .90) return;
  const expected = title.trim().replace(/\s+/gu, " ");
  if ([expected, expected.toUpperCase(), expected.toLowerCase()].includes(region.text.trim().replace(/\s+/gu, " "))) {
    return region.style;
  }
}

export function visualSubstituteCandidate(regions: readonly Recognition["regions"][number][], text: string,
  eligible: (id: string) => boolean = () => true) {
  const [region] = regions;
  if (regions.length !== 1 || !region || region.ocrConfidence < .8) return;
  const undeliverableMatch = region.classification === "typeface-like" && region.match && !eligible(region.match);
  if (region.match ? !undeliverableMatch : region.classification !== "unresolved-lettering") return;
  if (coverTextKey(region.text) !== coverTextKey(text)) return;
  const closest = region.candidates.find((candidate) => eligible(candidate.fontId) &&
    candidate.similarity >= .72 && candidate.shape !== undefined && candidate.shape >= .60 &&
    candidate.proportions !== undefined && candidate.proportions >= .80);
  if (closest) return closest;
  // Similar faces can be equally plausible substitutes. Exact identification has its own margin.
  const [legacy] = region.candidates;
  if (!legacy || legacy.shape !== undefined || legacy.proportions !== undefined ||
    legacy.similarity < .72 || !eligible(legacy.fontId)) return;
  const rival = region.candidates.find((candidate) => candidate.familyId !== legacy.familyId);
  if (rival && legacy.similarity - rival.similarity >= .04) return legacy;
}

const evidenceSourceType = z.enum([
  "official-primary", "designer-interview", "foundry-publication", "specialist-publication",
  "independent-corroboration", "community-submission", "visual-inference", "operator-curation",
]);
const letteringTreatment = z.enum(["typeface", "modified-typeface", "custom-lettering", "unknown"]);
const evidencePermission = z.enum(["reference-only", "metadata-retention-approved", "license-verified", "unknown"]);
const evidenceRetention = z.enum(["claim-metadata-only", "source-approved-evidence", "licensed-dataset", "unknown"]);
const reviewMechanism = z.enum(["human-source-review", "source-cross-check", "adjudicated-submission"]);
export const knowledgeClaimId = z.string().regex(/^[a-z0-9][a-z0-9._/-]{0,255}$/);

const decisionDetails = {
  reviewerId: z.string().trim().min(1).max(120),
  reviewedOn: z.iso.date(),
  reason: z.string().trim().min(1).max(1000),
  reportId: z.uuid().optional(),
};
export const claimRevisionDecision = z.discriminatedUnion("action", [
  z.object({ action: z.literal("withdraw"), ...decisionDetails }).strict(),
  z.object({ action: z.literal("restore"), restoredRevision: knowledgeClaimId, ...decisionDetails }).strict(),
]);

export const claimAcceptanceDecision = z.object({
  action: z.literal("accept"), ...decisionDetails, reportId: z.uuid(),
}).strict();

export const correctionRejection = z.object({
  action: z.literal("reject"), ...decisionDetails, reportId: z.uuid(),
}).strict();
export type CorrectionRejection = z.infer<typeof correctionRejection>;

const claimDecision = z.discriminatedUnion("action", [...claimRevisionDecision.options, claimAcceptanceDecision]);

export const knowledgeClaim = z.object({
  role: typographyRole, fontId, variant: label.optional(), foundry: label.optional(), designer: label.optional(),
  source: z.url({ protocol: /^https$/ }).max(2048), sourceType: evidenceSourceType.optional(),
  originalSource: z.url({ protocol: /^https$/ }).max(2048).optional(),
  citedOn: z.iso.date(), retrievedOn: z.iso.date().optional(),
  tier: z.enum(["official", "documented", "corroborated", "visual", "unverified"]),
  status: z.enum(["reviewed", "proposed", "withdrawn"]), customModification: z.boolean(),
  letteringTreatment: letteringTreatment.optional(), evidenceSummary: z.string().trim().min(1).max(1000).optional(),
  permissionStatus: evidencePermission.optional(), retentionPolicy: evidenceRetention.optional(),
  datasetPermission: z.strictObject({
    dataset: fontId, source: z.url({ protocol: /^https$/ }).max(1000),
    reviewedBy: z.string().trim().min(1).max(120),
  }).optional(),
  reviewerId: z.string().trim().min(1).max(120).optional(), reviewMechanism: reviewMechanism.optional(),
  reviewedOn: z.iso.date().optional(), claimVersion: z.int().min(1).max(999).default(1),
  supersedesId: knowledgeClaimId.optional(), decision: claimDecision.optional(), note: z.string().min(1).max(1000),
});

export const sourceBackedKnowledgeClaim = knowledgeClaim.extend({
  sourceType: evidenceSourceType,
  retrievedOn: z.iso.date(),
  letteringTreatment,
  evidenceSummary: z.string().trim().min(1).max(1000),
  permissionStatus: evidencePermission,
  retentionPolicy: evidenceRetention,
});

export const importedKnowledgeClaim = sourceBackedKnowledgeClaim.superRefine((claim, context) => {
  if (claim.status === "reviewed" && (!claim.reviewedOn || (!claim.reviewerId && !claim.reviewMechanism))) {
    context.addIssue({ code: "custom", path: ["reviewedOn"], message: "Reviewed claims require a review date and reviewer or review mechanism" });
  }
  if (claim.claimVersion === 1 && claim.supersedesId) {
    context.addIssue({ code: "custom", path: ["supersedesId"], message: "The first claim version cannot supersede another claim" });
  }
  if (claim.claimVersion > 1 && !claim.supersedesId) {
    context.addIssue({ code: "custom", path: ["supersedesId"], message: "Revised claims must identify the claim they supersede" });
  }
});

export type KnowledgeClaim = z.infer<typeof knowledgeClaim>;
export type ImportedKnowledgeClaim = z.infer<typeof importedKnowledgeClaim>;

export function reviewedTypefaceClaims(claims: readonly KnowledgeClaim[], role?: TypographyRole) {
  return claims.filter((claim) => claim.status === "reviewed" &&
    (claim.tier === "official" || claim.tier === "documented" || claim.tier === "corroborated") &&
    (!claim.letteringTreatment || claim.letteringTreatment === "typeface" || claim.letteringTreatment === "modified-typeface") &&
    (role === undefined || claim.role === role));
}

export function hasIndependentTypefaceCorroboration(claims: readonly KnowledgeClaim[]) {
  const publications = new Set(claims.filter((claim) => claim.tier === "corroborated" &&
    claim.reviewMechanism === "source-cross-check").map((claim) =>
    new URL(claim.originalSource ?? claim.source).hostname.replace(/^www\./, ""),
  ));
  return publications.size >= 2;
}

export function hasConflictingTypefaceClaims(claims: readonly Pick<KnowledgeClaim, "role" | "fontId" | "variant">[]) {
  const claimsByRole = new Map<TypographyRole, { fontIds: Set<string>; variants: Set<string> }>();
  for (const claim of claims) {
    const scoped = claimsByRole.get(claim.role) ?? { fontIds: new Set<string>(), variants: new Set<string>() };
    scoped.fontIds.add(claim.fontId);
    if (claim.variant) scoped.variants.add(claim.variant.toLowerCase());
    claimsByRole.set(claim.role, scoped);
  }
  return [...claimsByRole.values()].some(({ fontIds, variants }) => fontIds.size > 1 || variants.size > 1);
}

export function hasReviewedOriginalTypeface(claims: readonly KnowledgeClaim[], role: TypographyRole) {
  const reviewed = reviewedTypefaceClaims(claims, role);
  if (!reviewed.length || hasConflictingTypefaceClaims(reviewed)) return false;
  return reviewed.some((claim) => claim.tier === "official" || claim.tier === "documented");
}

const localAudio = z.object({
  sha256: assetHash, trackTitle: label.optional(), isrc: z.string().regex(/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/i).optional(),
  trackNumber: z.int().min(1).max(999).optional(), discNumber: z.int().min(1).max(99).optional(),
  durationMs: z.int().min(1).max(86_400_000).optional(),
}).refine((metadata) => Object.keys(metadata).length > 1, "Local audio metadata must include a track field");

export const letteringAsset = z.object({
  id: fontId, hash: assetHash, role: typographyRole, text: label,
  classification: z.enum(["wordmark", "custom", "hand-drawn", "modified", "calligraphy", "illustration", "mixed", "supplied"]),
  source: z.url({ protocol: /^https$/ }).max(2048), license: label,
  version: z.int().min(1), transformation: z.literal("scale-proportionally"),
  width: z.int().min(1).max(2048), height: z.int().min(1).max(2048),
});
export type LetteringAsset = z.infer<typeof letteringAsset>;

const reviewedSubstitute = z.object({
  role: z.enum(["album-title", "artist-name"]),
  originalFontId: fontId, originalFamily: label, substituteFontId: fontId,
  reason: z.string().trim().min(1).max(500),
  reviewedOn: z.iso.date(),
}).strict().refine(({ originalFontId, substituteFontId }) => originalFontId !== substituteFontId,
  "A substitute must differ from the original font");

export const edition = z.object({
  key: fontId, title: label, artist: label, edition: label, artworkHash: assetHash.nullable(),
  references: z.array(releaseReference).max(100), evidence: z.string().min(1).max(1000),
  observedBarcodes: z.array(releaseBarcode).max(10).optional(),
  referenceEvidence: z.array(z.object({
    reference: releaseReference, source: z.url({ protocol: /^https$/ }).max(800),
  })).max(100).optional(),
  localAudio: localAudio.optional(),
  reviewedSubstitutes: z.array(reviewedSubstitute).max(2).refine((records) =>
    new Set(records.map(({ role }) => role)).size === records.length, "Each role can have one reviewed substitute").optional(),
  musicBrainzReleaseGroup: musicBrainzId.optional(),
  direction: direction.optional(),
}).refine((release) => release.localAudio === undefined || release.references.some((reference) =>
  reference.provider === "audio" && reference.id === release.localAudio?.sha256),
"Local audio metadata must match an audio reference on the same edition");
export type ReleaseEdition = z.infer<typeof edition>;

export function matchingCoverLettering(
  lettering: readonly LetteringAsset[], release: ReleaseEdition, role: TypographyRole,
) {
  const text = role === "album-title" ? release.title : role === "artist-name" ? release.artist : undefined;
  return text === undefined ? undefined : lettering.find((item) => item.role === role && item.text === text);
}

export const publishedCover = z.object({
  hash: assetHash,
  source: z.url({ protocol: /^https$/ }).max(2048),
  rightsHolder: label,
  license: label,
});
export const maxPublishedCoverBytes = 4 * 1024 * 1024;

export const profileResponse = z.object({
  id: z.string(), edition, cover: publishedCover.optional(),
  resolverVersion: z.string(), modelVersion: z.string().nullable(), catalogVersion: assetHash.nullable(),
  schemaVersion: z.literal(1), resolvedAt: z.iso.datetime(), status: z.enum(["provisional", "resolved"]),
  roles: z.partialRecord(typographyRole, z.object({
    method: z.enum(["verified-original", "licensed-base-face", "same-family-variant", "knowledge-based-substitute", "visual-match", "visual-substitute", "authorized-lettering", "procedural", "neutral-fallback"]),
    font: renderingFont.optional(), lettering: letteringAsset.optional(), substitute: reviewedSubstitute.optional(),
    observedLetterCase: direction.shape.letterCase,
    observedTracking: direction.shape.tracking.optional(),
    originalDelivery: z.enum(["available", "catalog-unavailable", "not-in-catalog", "no-delivery-asset", "invalid-asset-metadata", "missing-glyphs"]).optional(),
    sameFamilyOriginal: z.object({ family: label, variant: label }).optional(),
    identification: z.object({ status: z.enum(["verified", "probable", "conflicting", "proposed", "custom"]),
      fontId: fontId.optional(), letteringTreatment: letteringTreatment.optional(), claims: z.array(knowledgeClaim) }).optional(),
    axes: axes.optional(), direction: direction.optional(), alternatives: z.array(catalogFont).max(12),
  })),
  direction, recognition: recognition.nullable(), recognitionPending: z.literal(true).optional(),
});
export type AlbumTypographyProfile = z.infer<typeof profileResponse>;

export const typographyOverride = z.object({
  fontId: fontId.optional(), material: material.optional(), tracking: z.number().min(-.035).max(.08).optional(),
  texture: z.number().min(0).max(1).optional(),
}).strict();
export type TypographyOverride = z.infer<typeof typographyOverride>;
export const overrideRequest = z.object({ release: fontId, role: typographyRole, value: typographyOverride.nullable() }).strict();
export const feedbackRequest = z.object({
  release: fontId, role: typographyRole, kind: z.enum(["factual-correction", "candidate-rejection", "rendering-quality"]),
  text: z.string().trim().min(3).max(800), evidence: z.url({ protocol: /^https$/ }).max(2048).optional(),
}).strict();
export type TypographyFeedback = z.infer<typeof feedbackRequest>;

// Search the ordered prefix already visited by this batch. A miss must still
// inspect the unseen suffix because imported ranges can be out of order.
export function glyphTest(coverage: RenderingFont["coverage"], count: number) {
  const small = count <= 16 || coverage.length <= 32;
  let scanned = 0, previous = -1;
  return (char: string) => {
    if (/^\p{Default_Ignorable_Code_Point}$/u.test(char)) return true;
    const code = char.codePointAt(0) ?? 0;
    if (small) return coverage.some(([start, end]) => start <= code && code <= end);
    let low = 0, high = code <= previous ? scanned : 0;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const range = coverage[mid];
      if (!range || code < range[0]) high = mid;
      else if (code > range[1]) low = mid + 1;
      else return true;
    }
    while (scanned < coverage.length) {
      const range = coverage[scanned];
      if (!range || range[0] <= previous || range[0] > range[1]) {
        return coverage.some(([start, end]) => start <= code && code <= end);
      }
      previous = range[1];
      scanned++;
      if (range[0] <= code && code <= previous) return true;
    }
    return false;
  };
}

export function fontCovers(font: Pick<RenderingFont, "coverage">, text: string) {
  const chars = Array.from(new Set(text));
  return chars.every(glyphTest(font.coverage, chars.length));
}

export function preferredFontHash(font: RenderingFont, text: string) {
  // Keep the full face when the text requests a Unicode variation sequence.
  if (font.subset && !/\p{Variation_Selector}/u.test(text) && fontCovers(font.subset, text)) return font.subset.sha256;
  return font.hash;
}
