import { expect, it } from "vitest";
import { jpegWithoutHarmlessExif } from "../server/jpeg-image-identity";

function jpegWithExif(tag: number, type: number, length: number, value = 1) {
  const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 2, 0xff, 0xda, 0, 2, 0x52, 0xff, 0xd9);
  const app = Uint8Array.of(
    0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0,
    0x49, 0x49, 42, 0, 8, 0, 0, 0,
    1, 0, tag & 0xff, tag >> 8, type, 0, length, 0, 0, 0, value, 0, 0, 0, 0, 0, 0, 0,
  );
  const withMetadata = Uint8Array.of(...jpeg.slice(0, 2), ...app, ...jpeg.slice(2));
  return { jpeg, withMetadata };
}

it("can match JPEG bitstreams that differ only in harmless EXIF fields", () => {
  const { jpeg, withMetadata } = jpegWithExif(0x0131, 2, 2);
  expect(jpegWithoutHarmlessExif(withMetadata.buffer)).toEqual(jpeg.buffer);
});

it("preserves a possible visual difference when EXIF sets orientation", () => {
  const { withMetadata } = jpegWithExif(0x0112, 3, 1, 6);
  expect(jpegWithoutHarmlessExif(withMetadata.buffer)).toBeUndefined();
});


it("rejects a second APP1 segment that may change rendering", () => {
  const { jpeg, withMetadata: innocuous } = jpegWithExif(0x0131, 2, 2);
  const { withMetadata: rotated } = jpegWithExif(0x0112, 3, 1, 6);
  const innocuousSegment = innocuous.slice(2, 2 + innocuous.length - jpeg.length);
  const mixed = Uint8Array.of(...jpeg.slice(0, 2), ...innocuousSegment, ...rotated.slice(2));
  const laterScan = Uint8Array.of(...innocuous.slice(0, -2), ...rotated.slice(2, 38), 0xff, 0xd9);
  expect(jpegWithoutHarmlessExif(mixed.buffer)).toBeUndefined();
  expect(jpegWithoutHarmlessExif(laterScan.buffer)).toBeUndefined();
});
