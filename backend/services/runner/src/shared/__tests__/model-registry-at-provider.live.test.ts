/**
 * Live: every model id the runner would send a provider is one that provider
 * knows today. Costs no tokens and no generation quota: it reads each
 * provider's model catalog, never a model.
 *
 * The registry's rows decide what id a turn sends (`resolveToApiModelId` in
 * `../model-registry.ts`: a Stigmer row's `apiModelId`, else its id). A
 * provider retiring a model fails every user of that row at their first
 * message, while every test here stays green on the fixture. These cases read
 * the control plane's real registry (`real-model-registry.ts`) and ask each
 * provider about its own Stigmer rows only (`stigmerRowsAt`), one id at a time:
 *
 *  - Anthropic, `GET /v1/models/{id}`. Some ids are undated aliases; the
 *    per-id read is used because the list endpoint names dated models. If an
 *    alias is not resolved there, the failure names it, and the reading is a
 *    design question, not a retry.
 *  - Google, `GET /v1beta/models/{id}` on the Gemini API, the version and
 *    host the runner calls (`../google-transport.ts`). A catalog read is not
 *    a generate call, so it spends none of the key's daily generation quota.
 *
 * The OpenAI and Ollama rows are checked by no case: the live lane holds no
 * key for either, and an Ollama id names a model a person pulls onto their
 * own host, not one a provider serves. The file prints those rows by name
 * when it loads, so a run's output says what it did not check.
 *
 * Live class (`*.live.test.ts`): runs only through `npm run test:live`, by
 * hand or in the live lane; each provider's suite skips without its key
 * outside the lane (`src/__test-utils__/live-gate.ts`). A key is sent only in
 * a request header and never printed.
 */
import { describe, expect, it } from "vitest";

import { liveSecret } from "../../__test-utils__/live-gate.js";
import {
  providerModelId,
  realModelRegistry,
  stigmerRows,
  stigmerRowsAt,
} from "../../__test-utils__/real-model-registry.js";
import { GEMINI_API_ENDPOINT, GEMINI_API_VERSION, GOOGLE_API_KEY_HEADER } from "../google-transport.js";

const ANTHROPIC_MODELS_URL = "https://api.anthropic.com/v1/models";
/** The API version every Anthropic request names. */
const ANTHROPIC_VERSION = "2023-06-01";

const GEMINI_MODELS_URL = `${GEMINI_API_ENDPOINT}/${GEMINI_API_VERSION}/models`;

/** The providers a case below asks; every other provider's Stigmer rows are named as unchecked. */
const CHECKED_PROVIDERS: ReadonlySet<string> = new Set(["anthropic", "google"]);

const registry = realModelRegistry();

const unchecked = new Map<string, string[]>();
for (const row of stigmerRows(registry)) {
  if (CHECKED_PROVIDERS.has(row.provider)) continue;
  unchecked.set(row.provider, [...(unchecked.get(row.provider) ?? []), providerModelId(row)]);
}
if (unchecked.size > 0) {
  const named = [...unchecked].map(([provider, ids]) => `${provider}: ${ids.join(", ")}`).join("; ");
  console.info(`[live] registry rows no case checks at their provider (no key in the lane): ${named}`);
}

describe.skipIf(!liveSecret("ANTHROPIC_API_KEY"))("the registry's Stigmer ids at Anthropic", () => {
  it("every Anthropic Stigmer row's provider id resolves at Anthropic", async () => {
    const key = liveSecret("ANTHROPIC_API_KEY") ?? "";
    const rows = stigmerRowsAt(registry, "anthropic");
    expect(rows.length, "the registry's Anthropic Stigmer rows").toBeGreaterThan(0);
    const unknown: string[] = [];
    for (const row of rows) {
      const id = providerModelId(row);
      const response = await fetch(`${ANTHROPIC_MODELS_URL}/${encodeURIComponent(id)}`, {
        headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION },
      });
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Anthropic refused the key (${response.status}); the key is the problem, not the registry`);
      }
      if (!response.ok) unknown.push(`${row.id} -> ${id} (${response.status})`);
    }
    expect(unknown, "Anthropic Stigmer rows whose provider id Anthropic does not know").toEqual([]);
  });
});

describe.skipIf(!liveSecret("GEMINI_API_KEY"))("the registry's Stigmer ids at Google", () => {
  it("every Google Stigmer row's provider id resolves in the Gemini API's model catalog", async () => {
    const key = liveSecret("GEMINI_API_KEY") ?? "";
    const rows = stigmerRowsAt(registry, "google");
    expect(rows.length, "the registry's Google Stigmer rows").toBeGreaterThan(0);
    const unknown: string[] = [];
    for (const row of rows) {
      const id = providerModelId(row);
      const response = await fetch(`${GEMINI_MODELS_URL}/${encodeURIComponent(id)}`, {
        headers: { [GOOGLE_API_KEY_HEADER]: key },
      });
      // Google refuses a wrong key with 400 and `API_KEY_INVALID`, not 401 (`google-client.live.test.ts`).
      const body = response.ok ? "" : await response.text();
      if (response.status === 401 || response.status === 403 || body.includes("API_KEY_INVALID")) {
        throw new Error(`Google refused the key (${response.status}); the key is the problem, not the registry`);
      }
      if (!response.ok) unknown.push(`${row.id} -> ${id} (${response.status})`);
    }
    expect(unknown, "Google Stigmer rows whose provider id the Gemini API does not know").toEqual([]);
  });
});
