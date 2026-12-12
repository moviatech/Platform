import { describe, expect, it } from "vitest";
import { readImageSize } from "./image-size";

const bytes = (...parts: Array<number[] | string>) => Uint8Array.from(parts.flatMap((part) => (typeof part === "string" ? [...part].map((char) => char.charCodeAt(0)) : part)));

const be16 = (value: number) => [value >> 8, value & 0xff];
const be32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
const le16 = (value: number) => [value & 0xff, value >> 8];
const le24 = (value: number) => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff];
const le32 = (value: number) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];

const png = (width: number, height: number) => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), "IHDR", be32(width), be32(height), [8, 6, 0, 0, 0]);

const jpeg = (width: number, height: number, frame = 0xc0) => bytes([0xff, 0xd8], [0xff, 0xe1], be16(10), "Exif\0\0ab", [0xff, 0xdb], be16(4), [0, 1], [0xff, frame], be16(11), [8], be16(height), be16(width), [3, 1, 0x22, 0, 2, 0x11]);

const riff = (chunk: string, body: number[]) => bytes("RIFF", le32(body.length + 12), "WEBP", chunk, le32(body.length), body);

describe("image size", () => {
  it("reads PNG", () => {
    expect(readImageSize(png(1800, 1125))).toEqual({ width: 1800, height: 1125, type: "png" });
  });

  it("reads JPEG after other segments, baseline and progressive", () => {
    expect(readImageSize(jpeg(1600, 900))).toEqual({ width: 1600, height: 900, type: "jpeg" });
    expect(readImageSize(jpeg(24, 15, 0xc2))).toEqual({ width: 24, height: 15, type: "jpeg" });
  });

  it("reads the three WebP layouts", () => {
    expect(readImageSize(riff("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(1800), ...le16(1200), 0, 0, 0, 0]))).toEqual({ width: 1800, height: 1200, type: "webp" });
    const packed = (1800 - 1) | ((1013 - 1) << 14);
    expect(readImageSize(riff("VP8L", [0x2f, ...le32(packed), 0, 0, 0, 0, 0]))).toEqual({ width: 1800, height: 1013, type: "webp" });
    expect(readImageSize(riff("VP8X", [0, 0, 0, 0, ...le24(1799), ...le24(999)]))).toEqual({ width: 1800, height: 1000, type: "webp" });
  });

  it("refuses anything else", () => {
    expect(readImageSize(new Uint8Array())).toBeNull();
    expect(readImageSize(bytes("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(readImageSize(png(1800, 1125).slice(0, 20))).toBeNull();
    expect(readImageSize(png(0, 10))).toBeNull();
    expect(readImageSize(png(20001, 10))).toBeNull();
    expect(readImageSize(bytes([0xff, 0xd8], [0xff, 0xda], be16(4), [0, 0]))).toBeNull();
    expect(readImageSize(riff("VP8 ", [0, 0, 0, 0, 0, 0, ...le16(10), ...le16(10), 0, 0, 0, 0]))).toBeNull();
    expect(readImageSize(bytes("GIF89a", le16(10), le16(10), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});
