/**
 * The words every client prints for the same thing.
 *
 * The CLI's `validate -f`, `push plugin --dry-run` and `install`, and the
 * console's install preview, all describe a package to the user; a
 * platform where the same fact is named differently on two surfaces has
 * two vocabularies. The labels here are the docs' words
 * (`docs/vocabulary.md`), kept once.
 */

import type { MarketplaceDialect, MarketplaceFileSummary } from "../marketplace/outcome.js";
import type { PluginDialect } from "../types.js";

/** Human labels for the four dialects, in the vocabulary the docs use. */
export const DIALECT_LABELS: Readonly<Record<PluginDialect, string>> = {
  "agent-plugins": "Agent Plugins 1.0",
  claude: "Claude Code plugin",
  cursor: "Cursor plugin",
  codex: "Codex plugin",
};

/** Whose list a marketplace file is, by the client that reads it. */
export const MARKETPLACE_DIALECT_NAMES: Readonly<Record<MarketplaceDialect, string>> = {
  stigmer: "Stigmer",
  claude: "Claude Code",
  cursor: "Cursor",
  codex: "Codex",
};

/** How many plugins a list offers, or that it cannot be read: the fact a person chooses by. */
export function marketplaceFileOffer(file: MarketplaceFileSummary): string {
  if (file.plugins === undefined) return "cannot be read";
  return file.plugins === 1 ? "1 plugin" : `${file.plugins} plugins`;
}

/** One of a repository's plugin lists in a phrase: `Cursor's list, 345 plugins (.cursor-plugin/marketplace.json)`. */
export function describeMarketplaceFile(file: MarketplaceFileSummary): string {
  return `${MARKETPLACE_DIALECT_NAMES[file.dialect]}'s list, ${marketplaceFileOffer(file)} (${file.path})`;
}

/** The one sentence that says a source has to be chosen from, the same in every client. */
export function marketplaceChoiceSentence(source: string, files: readonly MarketplaceFileSummary[]): string {
  return `${source} has ${files.length} plugin lists, and they offer different plugins`;
}
