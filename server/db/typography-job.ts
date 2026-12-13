import { sql, type SQL } from "drizzle-orm";
import type { TypographyRecognitionRole } from "../../shared/typography";

export const typographyModelVersion = "tesseract-ppocr-glyph-shape-v22";

export function typographyJobId(catalogVersion: string, roleScope?: readonly TypographyRecognitionRole[]) {
  const identity = sql`jsonb_build_array(e.key, e.release->>'artworkHash', e.release->>'title',
    e.release->>'artist', e.artwork_grant->>'languages', ${catalogVersion}::text, ${typographyModelVersion}::text)`;
  const roles = roleScope === undefined ? [] : [...new Set(roleScope)].sort();
  const allRoles = roles.length === 2 && roles.includes("album-title") && roles.includes("artist-name");
  const scopedIdentity = roleScope === undefined || allRoles
    ? identity : sql`${identity} || ${JSON.stringify(roles)}::jsonb`;
  return sql`encode(sha256(convert_to(${scopedIdentity}::text, 'UTF8')), 'hex')`;
}

export function retainsArtworkRecognition(artworkHash: SQL) {
  return sql`coalesce(
    e.active and e.release->>'artworkHash' = ${artworkHash}
      and e.artwork_grant->>'sha256' = ${artworkHash}
      and (e.artwork_grant->>'source' in ('owned', 'licensed')
        or (e.artwork_grant->>'source' = 'youtube-music'
          and e.artwork_grant->'remote'->'reference'->>'provider' = 'youtube'
          and e.artwork_grant->'publishEvidence' = 'false'::jsonb))
      and e.artwork_grant->'analyze' = 'true'::jsonb
      and e.artwork_grant->'retainDerived' = 'true'::jsonb,
    false
  )`;
}

export function purgeUnauthorizedTypography(editionKey?: string) {
  const edition = editionKey === undefined ? sql`` : sql`and e.key = ${editionKey}`;
  return sql`
    with restricted as (
      update typography_jobs j set status = 'restricted', result = null, lease = null, updated_at = now()
      from typography_editions e
      where j.edition_key = e.key ${edition}
        and (j.status <> 'restricted' or j.result is not null or j.lease is not null)
        and not ${retainsArtworkRecognition(sql`j.artwork_hash`)}
    )
    delete from typography_profiles p using typography_editions e
    where p.edition_key = e.key ${edition} and p.profile->>'modelVersion' is not null
      and not ${retainsArtworkRecognition(sql`p.profile->'edition'->>'artworkHash'`)}
  `;
}
