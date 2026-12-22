/**
 * generateSlug previews the address the server makes from a name: small
 * letters, numbers and single hyphens, no hyphen at either end. These are
 * its documented examples, and a name made mostly of hyphens, which comes
 * out the same however long it is.
 */
import { describe, expect, it } from "vitest";
import { generateSlug } from "../slug";

describe("generateSlug", () => {
  it.each([
    ["My Cool Agent", "my-cool-agent"],
    ["Acme Corp!", "acme-corp"],
    ["  --hello-- ", "hello"],
    ["platform.planton-arch", "platform-planton-arch"],
    ["", ""],
    ["-", ""],
    ["a--b", "a-b"],
  ])("makes %j into %j", (name, slug) => {
    expect(generateSlug(name)).toBe(slug);
  });

  it("trims a name made mostly of hyphens to its letters", () => {
    const run = "-".repeat(50_000);
    expect(generateSlug(`${run}a${run}b${run}`)).toBe("a-b");
  });
});
