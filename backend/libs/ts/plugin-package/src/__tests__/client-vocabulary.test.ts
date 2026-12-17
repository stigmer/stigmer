/**
 * The words both clients use for a repository's plugin lists: whose each one
 * is, how many plugins it offers (the fact a person chooses by), and that one
 * cannot be read.
 */

import { describe, expect, it } from "vitest";

import { describeMarketplaceFile, marketplaceChoiceSentence, marketplaceFileOffer } from "../client/vocabulary.js";
import type { MarketplaceFileSummary } from "../marketplace/outcome.js";

const CLAUDE: MarketplaceFileSummary = { path: ".claude-plugin/marketplace.json", dialect: "claude", plugins: 1, problems: [] };
const CURSOR: MarketplaceFileSummary = { path: ".cursor-plugin/marketplace.json", dialect: "cursor", plugins: 345, problems: [] };
const BROKEN: MarketplaceFileSummary = { path: "marketplace.json", dialect: "stigmer", problems: ["it is not JSON"] };

describe("a repository's plugin lists in words", () => {
  it("counts what each offers, an empty list included, and says when one cannot be read", () => {
    expect([CLAUDE, CURSOR, { ...CURSOR, plugins: 0 }, BROKEN].map(marketplaceFileOffer)).toEqual([
      "1 plugin",
      "345 plugins",
      "0 plugins",
      "cannot be read",
    ]);
  });

  it("names whose list it is, its offer and its file", () => {
    expect(describeMarketplaceFile(CURSOR)).toBe("Cursor's list, 345 plugins (.cursor-plugin/marketplace.json)");
    expect(describeMarketplaceFile(BROKEN)).toBe("Stigmer's list, cannot be read (marketplace.json)");
  });

  it("says a source has to be chosen from", () => {
    expect(marketplaceChoiceSentence("github.com/cursor/plugins", [CLAUDE, CURSOR])).toBe(
      "github.com/cursor/plugins has 2 plugin lists, and they offer different plugins",
    );
  });
});
