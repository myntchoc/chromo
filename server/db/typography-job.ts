import { sql } from "drizzle-orm";
import type { TypographyRecognitionRole } from "../../shared/typography";

export const typographyModelVersion = "tesseract-glyph-shape-v13";

export function typographyJobId(catalogVersion: string, roleScope?: readonly TypographyRecognitionRole[]) {
  const identity = sql`jsonb_build_array(e.key, e.release->>'artworkHash', e.release->>'title',
    e.release->>'artist', e.artwork_grant->>'languages', ${catalogVersion}::text, ${typographyModelVersion}::text)`;
  const roles = roleScope === undefined ? [] : [...new Set(roleScope)].sort();
  const allRoles = roles.length === 2 && roles.includes("album-title") && roles.includes("artist-name");
  const scopedIdentity = roleScope === undefined || allRoles
    ? identity : sql`${identity} || ${JSON.stringify(roles)}::jsonb`;
  return sql`encode(sha256(convert_to(${scopedIdentity}::text, 'UTF8')), 'hex')`;
}
