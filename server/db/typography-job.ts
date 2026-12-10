import { sql } from "drizzle-orm";

export const typographyModelVersion = "tesseract-glyph-shape-v10";

export function typographyJobId(catalogVersion: string) {
  return sql`encode(sha256(convert_to(jsonb_build_array(e.key, e.release->>'artworkHash', e.release->>'title',
    e.release->>'artist', e.artwork_grant->>'languages', ${catalogVersion}::text, ${typographyModelVersion}::text)::text, 'UTF8')), 'hex')`;
}
