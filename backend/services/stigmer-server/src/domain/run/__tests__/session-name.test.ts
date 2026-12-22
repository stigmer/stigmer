/**
 * autoCreatedSessionName: an auto-created session's name is its
 * millisecond stamp, then eight hex digits from four fresh random bytes
 * drawn on every call. The clock is held still and `node:crypto`'s
 * randomBytes returns known bytes, so two sessions started in one
 * millisecond are pinned to draw separate suffixes, leading zeros kept,
 * without relying on random values never colliding (#3797).
 */
import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { autoCreatedSessionName } from "../create-steps.js";

vi.mock("node:crypto", async (importOriginal) => {
  const crypto = await importOriginal<typeof import("node:crypto")>();
  return { ...crypto, randomBytes: vi.fn(crypto.randomBytes) };
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("uses four fresh bytes for each session started in the same millisecond", () => {
  vi.spyOn(Date, "now").mockReturnValue(1700000000000);
  const bytes = vi.mocked(randomBytes as (size: number) => Buffer);
  bytes.mockClear();
  bytes.mockReturnValueOnce(Buffer.from("0001abcd", "hex"));
  bytes.mockReturnValueOnce(Buffer.from("ff02cdef", "hex"));

  expect(autoCreatedSessionName()).toBe("session-1700000000000-0001abcd");
  expect(autoCreatedSessionName()).toBe("session-1700000000000-ff02cdef");
  expect(bytes.mock.calls).toEqual([[4], [4]]);
});
