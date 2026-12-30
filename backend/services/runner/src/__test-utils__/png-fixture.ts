/**
 * PNGs for the tests of the images a tool returns or a person attaches, and a
 * GIF, which not every provider reads.
 *
 * {@link pngFixture} is a header that states its size in pixels, over bytes
 * that are the same on every run and repeat nowhere, so a test can look for
 * any part of it. Nothing decodes it: {@link blackPng} is one a decoder opens,
 * for an engine that reads an image before it sends it.
 */

import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

/** A whole GIF of 1 by 1 pixel. */
export const SMALL_GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** The signature, and the start of the header chunk, up to the width. */
const START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);

/** A PNG of `byteSize` bytes, 1280 by 720 pixels unless told; another `seed` is another image. */
export function pngFixture(byteSize: number, options: { readonly width?: number; readonly height?: number; readonly seed?: string } = {}): Buffer {
  const { width = 1280, height = 720, seed = "png" } = options;
  const sides = Buffer.alloc(8);
  sides.writeUInt32BE(width, 0);
  sides.writeUInt32BE(height, 4);
  const parts = [START, sides];
  for (let n = 0; n * 64 < byteSize; n++) parts.push(createHash("sha512").update(`${seed} ${n}`).digest());
  return Buffer.concat(parts).subarray(0, byteSize);
}

/** A whole PNG of `width` by `height` black pixels. */
export function blackPng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // Bits a pixel; every other field is 0: gray, not interlaced.
  const rows = Buffer.alloc((width + 1) * height); // Each row opens with its filter, 0 for none.
  return Buffer.concat([START.subarray(0, 8), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** A PNG chunk: the length of its data, its type, its data and their checksum. */
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const [length, checksum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}
