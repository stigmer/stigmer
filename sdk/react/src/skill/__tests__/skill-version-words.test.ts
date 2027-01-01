/**
 * A skill version's name: "Version 3" when the history numbers it, else
 * its tag, else the day it was pushed, and only with no time recorded its
 * short hash; and the short hash its row shows.
 */
import { describe, expect, it } from "vitest";
import type { VersionEntry } from "@stigmer/react-core";
import { skillVersionName, skillVersionShortHash } from "../skill-version-words";

const HASH = "9f2c41d07ab3e5c86d14aa";
const NOW = new Date("2027-01-01T12:00:00Z");

function entry(over: Partial<VersionEntry>): VersionEntry {
  return { id: HASH, label: HASH.slice(0, 12), timestamp: new Date("2026-12-28T10:00:00Z"), ...over };
}

describe("skillVersionName", () => {
  it("names a numbered version by its number, over its tag", () => {
    expect(skillVersionName(entry({ number: 3, tag: "stable" }), NOW)).toBe("Version 3");
  });

  it("names an unnumbered version by its tag, else the day it was pushed", () => {
    expect(skillVersionName(entry({ tag: "stable" }), NOW)).toBe("stable");
    expect(skillVersionName(entry({}), NOW)).toBe("pushed Dec 28, 2026");
  });

  it("falls back to the short hash only when no time was recorded", () => {
    expect(skillVersionName(entry({ timestamp: new Date(0) }), NOW)).toBe("9f2c41d07ab3");
  });
});

describe("skillVersionShortHash", () => {
  it("is the hash's first twelve characters", () => {
    expect(skillVersionShortHash(entry({}))).toBe("9f2c41d07ab3");
  });
});
