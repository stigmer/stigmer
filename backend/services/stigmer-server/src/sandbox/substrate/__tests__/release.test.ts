/**
 * Pins the Substrate release the server names (release.ts) to the tag its
 * stubs are generated from (buf.gen.substrate.yaml), so the served range
 * the skew sentence names (gateway.ts) is derived from the release the
 * stubs actually speak: that minor and the next, any patch, and a tag
 * that is no release refused.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { servedSubstrateReleases, SUBSTRATE_RELEASE } from "../release.js";

const BUF_TEMPLATE = fileURLToPath(
  new URL("../../../../buf.gen.substrate.yaml", import.meta.url),
);

describe("SUBSTRATE_RELEASE", () => {
  it("is the tag buf.gen.substrate.yaml generates the stubs from", () => {
    const refs = [
      ...readFileSync(BUF_TEMPLATE, "utf8").matchAll(/^\s*ref:\s*(\S+)\s*$/gm),
    ].map((match) => match[1]);
    expect(refs).toEqual([SUBSTRATE_RELEASE]);
  });
});

describe("servedSubstrateReleases", () => {
  it("is the stubs' minor and the next, any patch", () => {
    expect(servedSubstrateReleases("v1.0.0")).toBe("v1.0.x or v1.1.x");
    expect(servedSubstrateReleases("v1.1.3")).toBe("v1.1.x or v1.2.x");
    expect(servedSubstrateReleases("v2.9.0")).toBe("v2.9.x or v2.10.x");
    expect(servedSubstrateReleases()).toBe(
      servedSubstrateReleases(SUBSTRATE_RELEASE),
    );
  });

  it("refuses a tag that is no release", () => {
    for (const tag of ["1.0.0", "v1.0", "v1.1.0-rc.2", "main"]) {
      expect(() => servedSubstrateReleases(tag)).toThrow(
        `Agent Substrate release ${tag} is not a vMAJOR.MINOR.PATCH tag`,
      );
    }
  });
});
