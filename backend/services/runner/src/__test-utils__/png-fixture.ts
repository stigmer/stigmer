/**
 * A PNG as a tool returns one, for the tests of a tool's images: a header
 * that states its size in pixels, over bytes that are the same on every run
 * and repeat nowhere, so a test can look for any part of it. Nothing decodes
 * it.
 */

import { createHash } from "node:crypto";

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
