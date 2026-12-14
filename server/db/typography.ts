import { neon } from "@neondatabase/serverless";
import { and, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import { checkTypographySources } from "./typography-source-check";
import { type openAlbumArtwork, openAlbumTypography } from "../../shared/open-album-artwork";
import { imageDigest, OpenArtworkSourceUnavailable, readOpenAlbumImage } from "../open-album-image";
import { sourceFont } from "../typography-source-font";
import type { UserId } from "../../shared/contracts";
import {
  type AlbumTypographyProfile, type CoverFontCatalog, type KnowledgeClaim, type LetteringAsset, type Recognition,
  type ReleaseEdition, type ReleaseReference, type RenderingFont, type TypographyFeedback, type TypographyOverride,
  type TypographyRole, assetHash, edition, catalogFont, compareFontVariants, coverTextKey, fontCovers, fontVariantOrigin, hasConflictingTypefaceClaims, hasIndependentTypefaceCorroboration, hasReviewedOriginalTypeface, knowledgeClaim, letteringAsset, matchingCoverLettering, neutralDirection, observedTitleStyle, publishedCover, recognitionFontIds, renderingFont, reviewedTypefaceClaims, typographyOverride, typographyRecognitionRoles, typographyRoles, visualSubstituteCandidate,
} from "../../shared/typography";
import {
  profiles, typographyAssets, typographyCatalog, typographyEditions,
  typographyJobs, typographyKnowledge, typographyLettering, typographyOverrides, typographyProfiles,
  typographyReferences,
} from "./schema";

import { purgeUnauthorizedTypography, retainsArtworkRecognition, typographyJobId, typographyModelVersion } from "./typography-job";

const resolverVersion = "typography-1";
const webCoverGrant = publishedCover.extend({ artworkHash: assetHash, display: z.literal(true), analyzePalette: z.literal(true) });
function decodeStoredArray<T>(schema: z.ZodType<T[]>) {
  // Profile IDs include the JSONB object's key order. Validate without rebuilding it.
  const stored = z.custom<T[]>((value) => schema.safeParse(value).success);
  return (value: string) => stored.parse(JSON.parse(value));
}
const decodeClaims = decodeStoredArray(knowledgeClaim.array());
const decodeLettering = decodeStoredArray(letteringAsset.array());
const hashOf = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

type Catalog = (typeof typographyCatalog.$inferSelect)[];
const deliverable = sql`(${typographyCatalog.renderHash} is not null or ${typographyCatalog.entry}->>'remoteHash' is not null)`;

function authorizedFont(catalog: Catalog, id: string) {
  const row = catalog.find((item) => item.key === id);
  if (!row?.noticeHash) return;
  const font = renderingFont.safeParse({ ...row.entry, id, hash: row.renderHash ?? row.entry.remoteHash, notice: row.noticeHash });
  return font.success ? font.data : undefined;
}

function sameFamilyVariant(catalog: Catalog, id: string, text: string) {
  const original = fontVariantOrigin.safeParse(catalog.find((row) => row.key === id)?.entry);
  if (!original.success) return;
  const { familyId, family, variant } = original.data;
  const candidates = catalog.flatMap((row) => {
    if (row.key === id || row.entry.familyId !== familyId) return [];
    const font = authorizedFont([row], row.key);
    return font && fontCovers(font, text) ? [font] : [];
  });
  candidates.sort((first, second) => compareFontVariants(original.data, first, second));
  const font = candidates[0];
  if (font) return { font, sameFamilyOriginal: { family, variant } };
}

type RoleProfile = NonNullable<AlbumTypographyProfile["roles"][TypographyRole]>;

function identificationFor(claims: KnowledgeClaim[]): RoleProfile["identification"] {
  const reviewed = reviewedTypefaceClaims(claims);
  const verified = reviewed.find((claim) => ["official", "documented"].includes(claim.tier));
  const custom = claims.some((claim) => claim.status === "reviewed" && claim.letteringTreatment === "custom-lettering" &&
    (claim.tier === "official" || claim.tier === "documented"));
  if (hasConflictingTypefaceClaims(reviewed)) return { status: "conflicting", claims };
  if (verified) {
    const modified = reviewed.some((claim) => claim.fontId === verified.fontId &&
      (claim.customModification || claim.letteringTreatment === "modified-typeface"));
    return { status: "verified", fontId: verified.fontId, ...(modified && { letteringTreatment: "modified-typeface" }), claims };
  }
  if (custom) return { status: "custom", letteringTreatment: "custom-lettering", claims };
  const corroborated = reviewed[0];
  if (corroborated && hasIndependentTypefaceCorroboration(reviewed)) {
    return { status: "probable", fontId: corroborated.fontId, claims };
  }
  if (claims.some((claim) => claim.status !== "withdrawn")) return { status: "proposed", claims };
}

const proceduralClasses = {
  flat: "reading", ink: "serif", chrome: "geometric", metal: "condensed", neon: "geometric",
  glass: "sans", foil: "engraved", distressed: "serif", halftone: "monospace", iridescent: "display",
} satisfies Record<NonNullable<ReleaseEdition["direction"]>["material"], string>;

function roleProfile(role: TypographyRole, release: ReleaseEdition, catalog: Catalog, catalogVersion: string | null, recognition: Recognition | null,
  claims: KnowledgeClaim[], lettering: LetteringAsset[], inspired?: RenderingFont): RoleProfile {
  const identification = identificationFor(claims.filter((claim) => claim.role === role));
  const original = identification?.status === "verified" ? identification.fontId : undefined;
  const originalEntry = original ? catalog.find(({ key }) => key === original) : undefined;
  const verified = original ? authorizedFont(catalog, original) : undefined;
  const asset = matchingCoverLettering(lettering, release, role);
  const text = (role === "album-title" ? release.title : role === "artist-name" ? release.artist : undefined)?.normalize("NFC");
  const regions = recognition?.regions.filter((region) => region.role === role) ?? [];
  const candidateIds = [...new Set(regions.flatMap(({ candidates }) => candidates.map(({ fontId }) => fontId)))];
  const alternatives = candidateIds.flatMap((id) => {
    const font = authorizedFont(catalog, id);
    return font && (!text || fontCovers(font, text)) ? [catalogFont.parse(font)] : [];
  }).slice(0, 12);
  let originalDelivery: RoleProfile["originalDelivery"];
  if (original) {
    if (!catalogVersion) originalDelivery = "catalog-unavailable";
    else if (!originalEntry) originalDelivery = "not-in-catalog";
    else if (!(originalEntry.renderHash ?? originalEntry.entry.remoteHash) || !originalEntry.noticeHash) originalDelivery = "no-delivery-asset";
    else if (!verified) originalDelivery = "invalid-asset-metadata";
    else if (text && !fontCovers(verified, text)) originalDelivery = "missing-glyphs";
    else originalDelivery = "available";
  }
  const evidence = { identification, alternatives, originalDelivery };
  const modified = identification?.letteringTreatment === "modified-typeface";
  if (asset && modified) return { method: "authorized-lettering", lettering: asset, ...evidence };
  if (verified && originalDelivery === "available") {
    return { method: modified ? "licensed-base-face" : "verified-original", font: verified, ...evidence };
  }
  if (asset) return { method: "authorized-lettering", lettering: asset, ...evidence };
  const reviewedOriginal = identification?.status === "verified" && hasReviewedOriginalTypeface(claims, role)
    ? identification.fontId : undefined;
  const sibling = reviewedOriginal && text && sameFamilyVariant(catalog, reviewedOriginal, text);
  if (sibling) return { method: "same-family-variant", ...sibling, ...evidence };
  const substitute = reviewedOriginal
    ? release.reviewedSubstitutes?.find((record) =>
      record.role === role && record.originalFontId === reviewedOriginal)
    : undefined;
  const substituteFont = substitute && authorizedFont(catalog, substitute.substituteFontId);
  if (substituteFont && text && fontCovers(substituteFont, text)) {
    return { method: "knowledge-based-substitute", font: substituteFont, substitute, ...evidence };
  }
  const matches = new Set(regions.flatMap((region) => region.match ? [region.match] : []));
  const matchedRegion = matches.size === 1 ? regions.find((region) => region.match) : undefined;
  const match = matchedRegion?.match;
  const font = match ? authorizedFont(catalog, match) : undefined;
  const axes = matchedRegion?.candidates.find((candidate) => candidate.fontId === match)?.axes;
  if (font && (!text || fontCovers(font, text))) return { method: "visual-match", font, axes, ...evidence };
  const approximation = text ? visualSubstituteCandidate(regions, text, (id) => alternatives.some((face) => face.id === id)) : undefined;
  const substituteFace = approximation && authorizedFont(catalog, approximation.fontId);
  if (approximation && substituteFace && text && fontCovers(substituteFace, text)) {
    const observed = regions[0]?.text;
    const casing = observed && observed.toUpperCase() !== observed.toLowerCase()
      ? observed === observed.toUpperCase() ? "uppercase" : observed === observed.toLowerCase() ? "lowercase" : undefined
      : undefined;
    const direction = release.direction ?? neutralDirection;
    return {
      method: "visual-substitute", font: substituteFace, axes: approximation.axes, ...evidence,
      direction: {
        ...direction, letterCase: casing === "uppercase" && fontCovers(substituteFace, text.toUpperCase()) ? casing
          : casing === "lowercase" && fontCovers(substituteFace, text.toLowerCase()) ? casing : undefined,
        width: approximation.relativeWidth === undefined ? direction.width :
          Math.max(.85, Math.min(1.12, approximation.relativeWidth)),
      },
    };
  }
  const key = text ? coverTextKey(text) : "";
  const completeSecondaryTitle = role === "album-title" && regions.length > 1 && regions.every(
    (region) => region.association === "secondary-ocr" && region.classification === "unresolved-lettering");
  const observedText = (regions.length === 1 || completeSecondaryTitle) && regions.every((region) => region.ocrConfidence >= .90)
    ? regions.map((region) => region.text).join(" ") : undefined;
  const hasCaseEvidence = text && key.length >= 3 && observedText && coverTextKey(observedText) === key &&
    observedText.toUpperCase() !== observedText.toLowerCase();
  const observedLetterCase = hasCaseEvidence && observedText === observedText.toUpperCase() && text !== text.toUpperCase()
    ? "uppercase" : hasCaseEvidence && observedText === observedText.toLowerCase() && text !== text.toLowerCase() ? "lowercase" : undefined;
  const authoredDirection = release.direction && ["album-title", "artist-name", "track-title"].includes(role);
  const observed = !authoredDirection && role === "album-title" && text ? observedTitleStyle(regions, text) : undefined;
  const styleFont = observed && authorizedFont(catalog, observed.fontId);
  const styleText = observedLetterCase === "uppercase" ? text?.toUpperCase()
    : observedLetterCase === "lowercase" ? text?.toLowerCase() : text;
  if (observed && styleFont && styleText && fontCovers(styleFont, styleText) &&
      Object.entries(observed.axes).every(([tag, value]) => styleFont.axes.some((axis) =>
        axis.tag === tag && axis.min <= value && axis.max >= value))) {
    return { method: "procedural", font: styleFont, axes: observed.axes, observedTracking: observed.tracking,
      observedLetterCase, ...evidence };
  }
  return { method: authoredDirection || observedLetterCase ? "procedural" : "neutral-fallback",
    font: authoredDirection && role !== "artist-name" ? inspired : undefined, observedLetterCase, ...evidence };
}

export function neonTypographyRepository(url: string) {
  return typographyRepository(drizzle(neon(url, { fetchOptions: { redirect: "error" } })));
}

export function typographyRepository(db: PgDatabase<PgQueryResultHKT>) {
  async function font(id: string) {
    const rows = await db.select().from(typographyCatalog)
      .where(and(eq(typographyCatalog.key, id), eq(typographyCatalog.active, true)));
    return authorizedFont(rows, id);
  }

  async function getOverride(owner: UserId, release: string, role: TypographyRole) {
    const [latest] = await db.select({ version: typographyOverrides.version, value: typographyOverrides.value })
      .from(typographyOverrides).where(and(eq(typographyOverrides.owner, owner),
        eq(typographyOverrides.editionKey, release), eq(typographyOverrides.role, role)))
      .orderBy(desc(typographyOverrides.version)).limit(1);
    return latest ?? { version: 0, value: null };
  }

  return {
    async registerOpenArtwork(artwork: z.infer<typeof openAlbumArtwork>, signal: AbortSignal, fetcher = fetch, providerBytes?: ArrayBuffer) {
      const youtube = artwork.license === null;
      if (youtube && (!providerBytes || await imageDigest("SHA-1", providerBytes) !== artwork.sha1)) return;
      const identity = await imageDigest("SHA-256", new TextEncoder().encode(
        JSON.stringify([artwork.reference.id, artwork.sha1, artwork.lettering?.title ?? null, artwork.lettering?.artist ?? null,
          ...(youtube ? ["youtube-music"] : [])]),
      ).buffer);
      const reference = { provider: "open-album-artwork", id: identity } as const;
      const key = `open-album-${identity}`;
      const alias = `${reference.provider}:${reference.id}`;
      const readReceipt = async () => {
        const [record] = await db.select({ hash: typographyEditions.release })
          .from(typographyReferences)
          .innerJoin(typographyEditions, eq(typographyReferences.editionKey, typographyEditions.key))
          .where(and(eq(typographyReferences.key, alias), eq(typographyEditions.key, key), eq(typographyEditions.active, true),
            sql`${typographyEditions.artworkGrant}->'remote'->>'sha1' = ${artwork.sha1}`,
            sql`${typographyEditions.artworkGrant}->'analyze' = 'true'::jsonb and ${typographyEditions.artworkGrant}->'retainDerived' = 'true'::jsonb`,
            sql`${typographyEditions.artworkGrant}->>'sha256' = ${typographyEditions.release}->>'artworkHash'`));
        return openAlbumTypography.safeParse({ reference, sha256: record?.hash.artworkHash }).data;
      };
      const existing = await readReceipt();
      if (existing) return existing;

      const image = youtube && providerBytes ? { sha256: await imageDigest("SHA-256", providerBytes) }
        : await readOpenAlbumImage(artwork, signal, fetcher).catch(async (error: unknown) => {
        if (!(error instanceof OpenArtworkSourceUnavailable) || error.retryAfter > 1 || signal.aborted) throw error;
        await new Promise<void>((resume) => setTimeout(resume, error.retryAfter * 1_000));
        signal.throwIfAborted();
        return readOpenAlbumImage(artwork, signal, fetcher);
      });
      if (!image) return;
      const release = edition.safeParse({
        key, title: artwork.title, artist: artwork.artist, edition: "Canonical edition", artworkHash: image.sha256,
        references: [reference, artwork.reference], evidence: artwork.source,
        referenceEvidence: [{ reference: artwork.reference, source: artwork.source }],
      }).data;
      if (!release) return;
      const grant = {
        source: youtube ? "youtube-music" : "licensed", analyze: true, retainDerived: true, publishEvidence: !youtube,
        sha256: image.sha256, evidence: artwork.source, languages: "eng", remote: artwork,
      };

      signal.throwIfAborted();
      await db.execute(sql`
        with saved as (
          insert into typography_editions (key, release, artwork_grant, active)
          values (${key}, ${JSON.stringify(release)}::jsonb, ${JSON.stringify(grant)}::jsonb, true)
          on conflict (key) do nothing
          returning key
        )
        insert into typography_references (key, edition_key)
        select ${alias}, key from saved on conflict (key) do nothing
      `);
      return readReceipt();
    },
    async profile(
      reference: ReleaseReference,
      corroborating: readonly ReleaseReference[] = [],
      dispatch?: (jobId: string) => Promise<void>,
      sourceDiscovery?: { key: string; waitUntil: (task: Promise<unknown>) => void; fetcher?: typeof fetch },
      allowYoutubeArtwork = false,
    ) {
      const referenceKeys = [...new Set([reference, ...corroborating].map(({ provider, id }) => `${provider}:${id}`))];
      const matchingEdition = db.select({ key: typographyReferences.editionKey }).from(typographyReferences)
        .where(inArray(typographyReferences.key, referenceKeys))
        .groupBy(typographyReferences.editionKey)
        .having(sql`count(*) = ${referenceKeys.length}`);
      const [record] = await db.select({
        release: typographyEditions.release,
        grant: typographyEditions.artworkGrant,
        catalogVersion: sql<string | null>`(
          select case when min(${typographyCatalog.catalogVersion}) = max(${typographyCatalog.catalogVersion})
            then min(${typographyCatalog.catalogVersion}) end
          from ${typographyCatalog} where ${typographyCatalog.active}
        )`,
        claims: sql`(
          select coalesce(jsonb_agg((${typographyKnowledge.claim} - 'decision')
            order by ${typographyKnowledge.createdAt} desc, ${typographyKnowledge.id}), '[]'::jsonb)::text
          from ${typographyKnowledge}
          where ${typographyKnowledge.editionKey} = ${typographyEditions.key} and ${typographyKnowledge.active}
        )`.mapWith(decodeClaims),
        lettering: sql`(
          select coalesce(jsonb_agg(${typographyLettering.lettering} order by ${typographyLettering.id}), '[]'::jsonb)::text
          from ${typographyLettering}
          where ${typographyLettering.editionKey} = ${typographyEditions.key} and ${typographyLettering.active}
            and ${typographyLettering.hash} = ${typographyLettering.lettering}->>'hash'
        )`.mapWith(decodeLettering),
      })
        .from(typographyReferences)
        .innerJoin(typographyEditions, eq(typographyEditions.key, typographyReferences.editionKey))
        .where(and(
          eq(typographyReferences.key, `${reference.provider}:${reference.id}`),
          eq(typographyEditions.active, true),
          referenceKeys.length > 1 ? inArray(typographyEditions.key, matchingEdition) : undefined,
        ));
      if (!record) return null;
      const { release, grant, catalogVersion, claims, lettering } = record;
      const youtubeArtwork = grant?.source === "youtube-music";
      if (youtubeArtwork && !allowYoutubeArtwork) return null;
      const resolved = typographyRecognitionRoles.filter((role) =>
        hasReviewedOriginalTypeface(claims, role) || matchingCoverLettering(lettering, release, role));
      const sourcesReady = sourceDiscovery && !resolved.includes("album-title")
        ? checkTypographySources(db, release, sourceDiscovery.key, sourceDiscovery.fetcher).catch(() => {
          console.warn(JSON.stringify({ event: "typography_source_check_failed" }));
          return true;
        })
        : undefined;
      if (sourcesReady) sourceDiscovery?.waitUntil(sourcesReady);
      let analysis: Recognition | null = null;
      let recognitionPending = false;
      if (release.artworkHash && catalogVersion && grant?.analyze === true && grant.retainDerived === true &&
          grant.sha256 === release.artworkHash && (grant.source === "owned" || grant.source === "licensed" || youtubeArtwork)) {
        const currentIds = [undefined, ...typographyRecognitionRoles.map((role) => [role] as const)].map((scope) =>
          sql`(select ${typographyJobId(catalogVersion, scope)} from typography_editions e
            where e.key = ${release.key} and e.active)`);
        const currentIdsSql = sql.join(currentIds, sql`, `);
        for (const role of resolved) {
          await db.execute(sql`
            update typography_jobs j set status = 'stale', lease = null, updated_at = now()
            from typography_editions e where e.key = ${release.key} and e.active and j.edition_key = e.key
              and j.status in ('pending', 'processing', 'retryable')
              and j.role_scope @> ARRAY[${role}]::text[] and j.id in (${currentIdsSql})
          `);
        }
        const readJobs = () => db.select({
          id: typographyJobs.id, status: typographyJobs.status, roleScope: typographyJobs.roleScope,
          result: typographyJobs.result, updatedAt: typographyJobs.updatedAt,
        }).from(typographyJobs).where(and(eq(typographyJobs.editionKey, release.key), or(
          ...currentIds.map((id) => eq(typographyJobs.id, id)),
        )));
        let jobs = await readJobs();
        const requested = typographyRecognitionRoles.filter((role) => !resolved.includes(role));
        const unfinished = ["pending", "processing", "retryable"];
        const missing = requested.filter((role) => !jobs.some((job) => job.roleScope.includes(role) &&
          (unfinished.includes(job.status) || job.status === "completed")));
        if (missing.length) {
          const roleArray = sql`ARRAY[${sql.join(missing.map((role) => sql`${role}`), sql`, `)}]::text[]`;
          await db.execute(sql`
            insert into typography_jobs (id, edition_key, artwork_hash, catalog_version, model_version, role_scope, status)
            select ${typographyJobId(catalogVersion, missing)}, e.key, e.release->>'artworkHash', ${catalogVersion},
              ${typographyModelVersion}, ${roleArray}, 'pending'
            from typography_editions e where e.key = ${release.key}
              and ${retainsArtworkRecognition(sql`e.release->>'artworkHash'`)}
              and (${youtubeArtwork} or e.artwork_grant->>'source' <> 'youtube-music')
            on conflict (id) do update set status = 'pending', attempts = 0, result = null, lease = null,
              updated_at = now(), available_at = now()
            where typography_jobs.status in ('restricted', 'stale')
          `);
          jobs = await readJobs();
        }
        recognitionPending = jobs.some((job) =>
          unfinished.includes(job.status) && requested.some((role) => job.roleScope.includes(role)));
        if (dispatch && recognitionPending && grant.remote) {
          const jobIds = jobs.filter((job) => unfinished.includes(job.status) &&
            requested.some((role) => job.roleScope.includes(role))).map((job) => job.id);
          const dispatchJobs = async () => {
            if (sourcesReady && !await sourcesReady) return;
            const notifications = await db.update(typographyJobs)
              .set({ dispatchAfter: sql`now() + interval '60 seconds'` })
              .where(and(
                inArray(typographyJobs.id, jobIds),
                sql`${typographyJobs.status} in ('pending', 'processing', 'retryable')`,
                sql`${typographyJobs.availableAt} <= now() and ${typographyJobs.dispatchAfter} <= now()`,
              )).returning({ id: typographyJobs.id });
            await Promise.all(notifications.map(({ id }) => dispatch(id)));
          };
          const notification = dispatchJobs().catch(() => {
            console.warn(JSON.stringify({ event: "typography_dispatch_failed" }));
          });
          if (sourceDiscovery) sourceDiscovery.waitUntil(notification);
          else await notification;
        }
        const completed = jobs.filter((job) => job.status === "completed" && job.result !== null);
        const latestResult = [...completed].sort((first, second) => second.updatedAt.getTime() - first.updatedAt.getTime())[0]?.result;
        if (latestResult) {
          const regions = new Map<string, Recognition["regions"][number]>();
          for (const role of typographyRecognitionRoles) {
            const source = completed.filter((job) => job.roleScope.includes(role))
              .sort((first, second) => second.updatedAt.getTime() - first.updatedAt.getTime())[0]?.result;
            for (const region of source?.regions.filter((item) => item.role === role) ?? []) {
              regions.set(JSON.stringify([region.role, region.text, region.bounds, region.orientation]), region);
            }
          }
          analysis = { ...latestResult, regions: [...regions.values()] };
        }
      } else {
        await db.execute(purgeUnauthorizedTypography(release.key));
      }
      const ids = [...new Set([
        ...claims.map((claim) => claim.fontId),
        ...release.reviewedSubstitutes?.map(({ substituteFontId }) => substituteFontId) ?? [],
        ...recognitionFontIds(analysis?.regions ?? []),
      ])];
      const originalIds = claims.filter(({ role, status, tier }) =>
        (role === "album-title" || role === "artist-name") && status === "reviewed" &&
        (tier === "official" || tier === "documented")).map(({ fontId }) => fontId);
      const siblingFamilies = db.select({ familyId: sql<string>`${typographyCatalog.entry}->>'familyId'` })
        .from(typographyCatalog).where(and(
          eq(typographyCatalog.active, true), eq(typographyCatalog.catalogVersion, catalogVersion ?? ""),
          inArray(typographyCatalog.key, originalIds),
        ));
      const catalog = ids.length && catalogVersion ? await db.select().from(typographyCatalog).where(and(
        eq(typographyCatalog.active, true), eq(typographyCatalog.catalogVersion, catalogVersion),
        or(inArray(typographyCatalog.key, ids), originalIds.length ? and(
          deliverable,
          inArray(sql<string>`${typographyCatalog.entry}->>'familyId'`, siblingFamilies),
        ) : undefined),
      )) : [];
      let inspired: RenderingFont | undefined;
      if (release.direction && catalogVersion) {
        const classification = proceduralClasses[release.direction.material];
        const choices = await db.select().from(typographyCatalog).where(and(eq(typographyCatalog.active, true),
          eq(typographyCatalog.catalogVersion, catalogVersion), sql`${typographyCatalog.renderHash} is not null`,
          sql`${typographyCatalog.entry}->>'classification' = ${classification}`,
        )).orderBy(typographyCatalog.key).limit(8);
        for (const choice of choices) {
          const candidate = authorizedFont(choices, choice.key);
          if (candidate && fontCovers(candidate, release.title)) { inspired = candidate; break; }
        }
      }
      const roles: AlbumTypographyProfile["roles"] = {};
      const typefaceAnalysis = sourceDiscovery && !youtubeArtwork ? null : analysis;
      for (const role of typographyRoles) {
        roles[role] = roleProfile(role, release, catalog, catalogVersion, typefaceAnalysis, claims, lettering, inspired);
      }
      const coverGrant = webCoverGrant.safeParse(grant?.webCover).data;
      const cover = coverGrant?.artworkHash === release.artworkHash ? publishedCover.parse(coverGrant) : undefined;
      const snapshot = {
        schemaVersion: 1, status: analysis || Object.values(roles).some((role) =>
          ["verified-original", "licensed-base-face", "same-family-variant", "authorized-lettering", "knowledge-based-substitute"].includes(role.method)) ? "resolved" : "provisional",
        edition: release, ...(cover && { cover }), resolverVersion, catalogVersion, modelVersion: analysis?.model ?? null,
        roles, direction: release.direction ?? neutralDirection, recognition: grant?.publishEvidence === true ? analysis : null,
      } satisfies Omit<AlbumTypographyProfile, "id" | "resolvedAt">;
      const withRecognitionState = (profile: AlbumTypographyProfile): AlbumTypographyProfile =>
        recognitionPending ? { ...profile, recognitionPending: true } : profile;
      const id = await hashOf(JSON.stringify(snapshot));
      const eligibleEdition = analysis ? sql`
        from typography_editions e
        where e.key = ${release.key} and ${retainsArtworkRecognition(sql`${analysis.artworkHash}`)}
          ${snapshot.recognition ? sql`and e.artwork_grant->'publishEvidence' = 'true'::jsonb` : sql``}
      ` : undefined;
      const readSavedProfile = () => db.select({ profile: typographyProfiles.profile }).from(typographyProfiles)
        .where(and(eq(typographyProfiles.id, id), eligibleEdition ? sql`exists (select 1 ${eligibleEdition})` : undefined));
      const [cached] = await readSavedProfile();
      if (cached) return withRecognitionState(cached.profile);
      const profile: AlbumTypographyProfile = { id, resolvedAt: new Date().toISOString(), ...snapshot };
      const insert = db.insert(typographyProfiles);
      const [saved] = await (eligibleEdition ? insert.select(sql`
        select ${id}, e.key, ${JSON.stringify(profile)}::jsonb, now()
        ${eligibleEdition} for share of e
      `) : insert.values({ id, editionKey: release.key, profile }))
        .onConflictDoNothing().returning({ profile: typographyProfiles.profile });
      if (saved) return withRecognitionState(saved.profile);
      const [winner] = await readSavedProfile();
      return winner ? withRecognitionState(winner.profile) : analysis ? null : withRecognitionState(profile);
    },

    async catalog(query: string, after?: string) {
      const searchable = sql`lower(concat_ws(' ', ${typographyCatalog.entry}->>'family', ${typographyCatalog.entry}->>'variant',
        ${typographyCatalog.entry}->>'classification', ${typographyCatalog.entry}->>'aliases',
        ${typographyCatalog.entry}->>'languages', ${typographyCatalog.entry}->>'scripts',
        ${typographyCatalog.entry}->>'weight', ${typographyCatalog.entry}->>'adapter', replace(${typographyCatalog.entry}->>'adapter', '-', ' '),
        case when ${typographyCatalog.entry}->>'italic' = 'true' then 'italic' else 'normal' end))`;
      const terms = query.toLowerCase().split(/\s+/u).filter(Boolean);
      const rows = await db.select().from(typographyCatalog)
        .where(and(eq(typographyCatalog.active, true),
          deliverable,
          after ? gt(typographyCatalog.key, after) : undefined,
          ...terms.map((term) => sql`strpos(${searchable}, ${term}) > 0`)))
        .orderBy(typographyCatalog.key).limit(31);
      const page = rows.slice(0, 30);
      const fonts = page.flatMap((row) => {
        const selected = authorizedFont([row], row.key);
        return selected ? [catalogFont.parse({ ...selected, provider: row.entry.adapter })] : [];
      });
      return { fonts, ...(rows.length > page.length && { next: page.at(-1)?.key }) };
    },

    async sourceFont(hash: string) {
      const [row] = await db.select({ entry: typographyCatalog.entry }).from(typographyCatalog)
        .where(and(eq(typographyCatalog.active, true),
          sql`${typographyCatalog.entry}->>'remoteHash' = ${hash}`,
          sql`${typographyCatalog.noticeHash} is not null`)).limit(1);
      const entry = sourceFont.safeParse(row?.entry).data;
      return entry?.sourceHash === hash ? entry : undefined;
    },

    async coverFontCatalog(): Promise<CoverFontCatalog> {
      const rows = await db.select().from(typographyCatalog)
        .where(and(eq(typographyCatalog.active, true),
          sql`exists (select 1 from ${typographyAssets}
            where ${typographyAssets.hash} = ${typographyCatalog.renderHash} and ${typographyAssets.contentType} = 'font/woff2')
            and exists (select 1 from ${typographyAssets}
            where ${typographyAssets.hash} = ${typographyCatalog.noticeHash} and ${typographyAssets.contentType} = 'text/plain')`,
          sql`${typographyCatalog.entry}->'license'->'analysis' = 'true'::jsonb
            and ${typographyCatalog.entry}->'license'->'web' = 'true'::jsonb
            and ${typographyCatalog.entry}->>'classification' <> 'reading'`,
          sql`${typographyCatalog.key} not in ('dmsans.regular', 'instrumentserif.regular')`))
        .orderBy(typographyCatalog.key).limit(24);
      const version = rows[0]?.catalogVersion;
      if (!version || rows.some((row) => row.catalogVersion !== version)) return { version: null, fonts: [] };
      return { version, fonts: rows.flatMap((row) => authorizedFont(rows, row.key) ?? []) };
    },

    font,

    async asset(hash: string) {
      const [asset] = await db.select().from(typographyAssets).where(and(eq(typographyAssets.hash, hash),
        sql`(exists (select 1 from ${typographyCatalog} where active and (render_hash = ${hash} or notice_hash = ${hash}
          or (render_hash is not null and notice_hash is not null and entry->'subset'->>'sha256' = ${hash})))
          or exists (select 1 from ${typographyLettering} l
            join ${typographyEditions} e on e.key = l.edition_key where l.active and e.active and l.hash = ${hash})
          or (${typographyAssets.contentType} = 'image/png' and exists (
            select 1 from ${typographyEditions} e where e.active
              and e.artwork_grant->'webCover'->>'hash' = ${hash}
              and e.artwork_grant->'webCover'->>'artworkHash' = e.release->>'artworkHash'
              and e.artwork_grant->'webCover'->'display' = 'true'::jsonb
              and e.artwork_grant->'webCover'->'analyzePalette' = 'true'::jsonb)))`,
      ));
      return asset;
    },

    getOverride,

    async getOverrides(owner: UserId, releases: string[], role: TypographyRole) {
      const { editionKey, version, value } = typographyOverrides;
      const latest = await db.selectDistinctOn([editionKey], { release: editionKey, version, value })
        .from(typographyOverrides)
        .where(and(eq(typographyOverrides.owner, owner), inArray(editionKey, releases), eq(typographyOverrides.role, role)))
        .orderBy(editionKey, desc(version));
      return releases.map((release) => latest.find((row) => row.release === release) ?? { release, version: 0, value: null });
    },

    async saveOverride(owner: UserId, release: string, role: TypographyRole, value: TypographyOverride | null) {
      if (!assetHash.safeParse(release).success) {
        const [edition] = await db.select({ key: typographyEditions.key }).from(typographyEditions)
          .where(and(eq(typographyEditions.key, release), eq(typographyEditions.active, true)));
        if (!edition) return null;
      }
      if (value?.fontId && !(await font(value.fontId))) return null;
      await db.insert(profiles).values({ clerkUserId: owner }).onConflictDoNothing();
      const override = typographyOverride.nullable();
      const canonicalValue = JSON.stringify(override.parse(value));
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const current = await getOverride(owner, release, role);
        if (JSON.stringify(override.parse(current.value)) === canonicalValue) return current;
        const { version } = current;
        const [saved] = await db.insert(typographyOverrides).values({ owner, editionKey: release, role, version: version + 1, value })
          .onConflictDoNothing().returning({ version: typographyOverrides.version, value: typographyOverrides.value });
        if (saved) return saved;
      }
      throw new Error("Concurrent typography override writes");
    },

    async feedback(owner: UserId, report: TypographyFeedback) {
      const [edition] = await db.select({ key: typographyEditions.key }).from(typographyEditions)
        .where(and(eq(typographyEditions.key, report.release), eq(typographyEditions.active, true)));
      if (!edition) return;
      await db.insert(profiles).values({ clerkUserId: owner }).onConflictDoNothing();
      const [saved] = await db.select({
        id: sql<string | null>`public.submit_typography_feedback(${owner}, ${JSON.stringify(report)}::jsonb)`,
      }).from(profiles).where(eq(profiles.clerkUserId, owner));
      return saved?.id ?? undefined;
    },
  };
}
