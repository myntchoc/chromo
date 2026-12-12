function harmlessExif(data: Uint8Array) {
  if (data.length < 14 || data[0] !== 69 || data[1] !== 120 || data[2] !== 105 ||
      data[3] !== 102 || data[4] !== 0 || data[5] !== 0) return false;
  const tiff = new DataView(data.buffer, data.byteOffset + 6, data.length - 6);
  const order = tiff.getUint16(0);
  const little = order === 0x4949;
  if ((!little && order !== 0x4d4d) || tiff.getUint16(2, little) !== 42) return false;

  function containsOnlyMetadata(offset: number, nested: boolean) {
    if (offset < 8 || offset > tiff.byteLength - 6) return false;
    const count = tiff.getUint16(offset, little);
    const start = offset + 2;
    const end = start + count * 12;
    if (count > 20 || end > tiff.byteLength - 4 || tiff.getUint32(end, little) !== 0) return false;
    for (let entry = start; entry < end; entry += 12) {
      const tag = tiff.getUint16(entry, little);
      const type = tiff.getUint16(entry + 2, little);
      const length = tiff.getUint32(entry + 4, little);
      if (!nested && tag === 0x0131 && type === 2 && length > 0) {
        if (length > 4) {
          const value = tiff.getUint32(entry + 8, little);
          if (value < 8 || value > tiff.byteLength - length) return false;
        }
      } else if (!nested && tag === 0x8769 && type === 4 && length === 1) {
        if (!containsOnlyMetadata(tiff.getUint32(entry + 8, little), true)) return false;
      } else if (!nested || !((tag === 0x9000 && type === 7 && length === 4) ||
          ((tag === 0xa002 || tag === 0xa003) && (type === 3 || type === 4) && length === 1))) {
        return false;
      }
    }
    return true;
  }

  return containsOnlyMetadata(tiff.getUint32(4, little), false);
}

export function jpegWithoutHarmlessExif(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  let exif: { start: number; end: number } | undefined;
  for (let start = 2; start + 4 <= bytes.length;) {
    const marker = bytes[start + 1] ?? 0;
    if (bytes[start] !== 0xff || marker === 0xd9) return;
    const length = ((bytes[start + 2] ?? 0) << 8) + (bytes[start + 3] ?? 0);
    const end = start + 2 + length;
    if (length < 2 || end > bytes.length) return;
    if (marker === 0xda) {
      if (!exif) return;
      for (let offset = end; offset + 1 < bytes.length; offset += 1) {
        if (bytes[offset] === 0xff && bytes[offset + 1] === 0xe1) return;
      }
      const normalized = new Uint8Array(bytes.length - (exif.end - exif.start));
      normalized.set(bytes.subarray(0, exif.start));
      normalized.set(bytes.subarray(exif.end), exif.start);
      return normalized.buffer;
    }
    if (marker === 0xe1) {
      if (exif || !harmlessExif(bytes.subarray(start + 4, end))) return;
      exif = { start, end };
    }
    start = end;
  }
}
