export const artworkTypes = ["image/png", "image/jpeg", "image/webp", "image/avif"];
const maxArtworkBytes = 16 * 1024 * 1024;

export function validArtwork(type: string, size: number) {
  return artworkTypes.includes(type) && size > 0 && size <= maxArtworkBytes;
}
