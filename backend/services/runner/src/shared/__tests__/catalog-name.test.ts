/**
 * Pins the rule that a prefixed name is the row it names (`catalog-name.ts`):
 *
 *   - one case table over a small catalog: a listed name stays as it is,
 *     even one holding a colon; a `<provider>:` name whose provider's row
 *     lists the rest, by `id` or `apiModelId`, is that rest, the prefix read
 *     case-insensitively; any other name stays as given;
 *   - the server's copy (`stigmer-server/src/modelcatalog/catalog-name.ts`),
 *     which every catalog lookup at create and save reads, answers every case
 *     the same. It is loaded by URL, as `environment/__tests__/platform-lanes.test.ts`
 *     loads the server's module, so the runner's typecheck never follows the
 *     server's tree; it imports nothing, so loading it pulls in nothing else.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import { catalogName, type ProviderListing } from "../catalog-name.js";

interface CatalogNameRule {
  readonly catalogName: (
    name: string,
    providerListing: ProviderListing,
  ) => string;
}

async function serverCopy(): Promise<CatalogNameRule> {
  const path = resolve(
    import.meta.dirname,
    "../../../../stigmer-server/src/modelcatalog/catalog-name.ts",
  );
  return (await import(pathToFileURL(path).href)) as CatalogNameRule;
}

/** The catalog the table reads: each reference a row lists, and that row's provider. */
const ROWS: ReadonlyArray<{
  readonly id: string;
  readonly apiModelId?: string;
  readonly provider: string;
}> = [
  { id: "gemini-4-hydrogen", provider: "google" },
  {
    id: "claude-haiku-4.5",
    apiModelId: "claude-haiku-4-5-20251001",
    provider: "anthropic",
  },
  { id: "gpt-4o", provider: "openai" },
  { id: "llama3.2:3b", provider: "ollama" },
  { id: "house-model", provider: "" },
];

const listing: ProviderListing = (reference) =>
  ROWS.find((row) => row.id === reference || row.apiModelId === reference)
    ?.provider;

/** [why, the name a turn names, the name the catalog lists it by]. */
const CASES: ReadonlyArray<readonly [string, string, string]> = [
  ["a listed id", "gemini-4-hydrogen", "gemini-4-hydrogen"],
  [
    "a listed provider id",
    "claude-haiku-4-5-20251001",
    "claude-haiku-4-5-20251001",
  ],
  ["a listed id holding a colon", "llama3.2:3b", "llama3.2:3b"],
  [
    "a Google name its row lists",
    "google:gemini-4-hydrogen",
    "gemini-4-hydrogen",
  ],
  [
    "an Anthropic name by its row's id",
    "anthropic:claude-haiku-4.5",
    "claude-haiku-4.5",
  ],
  [
    "an Anthropic name by its row's provider id",
    "anthropic:claude-haiku-4-5-20251001",
    "claude-haiku-4-5-20251001",
  ],
  ["an OpenAI name its row lists", "openai:gpt-4o", "gpt-4o"],
  ["a prefix in upper case", "GOOGLE:gemini-4-hydrogen", "gemini-4-hydrogen"],
  [
    "a provider no runner key serves, whose row lists the rest",
    "ollama:llama3.2:3b",
    "llama3.2:3b",
  ],
  [
    "a prefix of another provider than the row's",
    "openai:gemini-4-hydrogen",
    "openai:gemini-4-hydrogen",
  ],
  [
    "a rest no row lists",
    "google:gemini-9-unlisted",
    "google:gemini-9-unlisted",
  ],
  [
    "a row that names no provider is no prefix's",
    "openai:house-model",
    "openai:house-model",
  ],
  ["a colon with no prefix", ":gpt-4o", ":gpt-4o"],
  ["a prefix with nothing after it", "google:", "google:"],
  ["a name with no prefix that no row lists", "mystery", "mystery"],
  ["the empty name", "", ""],
  [
    "the rest's case is the row's",
    "google:Gemini-4-Hydrogen",
    "google:Gemini-4-Hydrogen",
  ],
];

describe("catalogName", () => {
  it.each(CASES)("%s: %j is listed as %j", (_why, name, listed) => {
    expect(catalogName(name, listing)).toBe(listed);
  });

  it("is the server's rule: its copy answers every case the same", async () => {
    const server = await serverCopy();
    for (const [why, name] of CASES) {
      expect(server.catalogName(name, listing), why).toBe(
        catalogName(name, listing),
      );
    }
  });
});
