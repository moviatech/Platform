export type ImageSize = { width: number; height: number; type: "png" | "jpeg" | "webp" };

const maxSide = 20000;

const ascii = (bytes: Uint8Array, at: number, text: string) => bytes.length >= at + text.length && [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));

const be16 = (bytes: Uint8Array, at: number) => (bytes[at] << 8) | bytes[at + 1];

const be32 = (bytes: Uint8Array, at: number) => bytes[at] * 0x1000000 + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]);

const le16 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8);

const le24 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);

function sized(width: number, height: number, type: ImageSize["type"]): ImageSize | null {
  return Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1 && width <= maxSide && height <= maxSide ? { width, height, type } : null;
}

function png(bytes: Uint8Array) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((value, index) => bytes[index] !== value) || !ascii(bytes, 12, "IHDR")) return null;
  return sized(be32(bytes, 16), be32(bytes, 20), "png");
}

function jpeg(bytes: Uint8Array) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 3 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = be16(bytes, at + 2);
    if (length < 2) return null;
    const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) return at + 8 < bytes.length ? sized(be16(bytes, at + 7), be16(bytes, at + 5), "jpeg") : null;
    at += 2 + length;
  }
  return null;
}

function webp(bytes: Uint8Array) {
  if (bytes.length < 30 || !ascii(bytes, 0, "RIFF") || !ascii(bytes, 8, "WEBP")) return null;
  if (ascii(bytes, 12, "VP8 ")) return bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a ? sized(le16(bytes, 26) & 0x3fff, le16(bytes, 28) & 0x3fff, "webp") : null;
  if (ascii(bytes, 12, "VP8L")) {
    if (bytes[20] !== 0x2f) return null;
    const low = le16(bytes, 21);
    const high = le16(bytes, 23);
    return sized((low & 0x3fff) + 1, (((high << 16) | low) >>> 14 & 0x3fff) + 1, "webp");
  }
  if (ascii(bytes, 12, "VP8X")) return sized(le24(bytes, 24) + 1, le24(bytes, 27) + 1, "webp");
  return null;
}

export function readImageSize(bytes: Uint8Array): ImageSize | null {
  return png(bytes) ?? jpeg(bytes) ?? webp(bytes);
}
