/**
 * Model pricing lookup and cost computation.
 *
 * `computeTurnCost` is the runner's one pricer: the spending cap, the cost
 * advisory, a run's and an eval's reported cost all go through it. A model
 * priced by prompt length (`ModelPricing.longContext`, stigmer#3131) pays its
 * step's rates, for every token class, on a call whose prompt is longer than
 * the step's threshold; the prompt is all of the call's input, cache reads and
 * writes included, and each call is priced on its own. The step is Anthropic's
 * stated rule (the whole request pays, not only the tokens past the line).
 *
 * A model is priced by its row's `id` or its row's `apiModelId`, and a
 * prefixed name (`google:gemini-4-hydrogen`) by the row it names
 * (`catalog-name.ts`): it pays its row's rates, never
 * {@link DEFAULT_PRICING}'s. The provider's id is a name a turn really
 * carries: a run that names no model runs on `getDefaultModel`'s answer,
 * which is the default row's `apiModelId` (`claude-sonnet-4-6` for the row
 * `claude-sonnet-4.6`). Listed by `id` alone, that model, the one a run gets
 * without choosing, was the one counted at the default rate.
 *
 * A model the catalog does not price (a model on the team's own endpoint,
 * stigmer#2548) is counted at {@link DEFAULT_PRICING}, so a cost cap still
 * stops a runaway turn; the runner says so once per model in its log, and the
 * billing docs name the rate (`docs/billing.mdx`, held to the constant by
 * `scripts/default-pricing-docs.test.mjs`). The line is not written while the
 * table is the registry-unreachable fallback, which `model-pricing-data.ts`
 * has already reported: it would blame the model for the registry.
 *
 * The table follows its own cache: {@link ensureLoaded} asks
 * `getPricingTable` on every turn (an hour's cache, a minute's after a failed
 * fetch) and rebuilds the lookup when it answers a new table, so a runner
 * whose first fetch failed prices at catalog rates once the registry answers,
 * and a long-lived runner takes the catalog's price changes within the hour.
 * A turn reads its pricing once, at setup, so a refresh never changes a
 * running turn's rates: {@link turnPricing} answers from the table as it
 * stood then, for the turn's own model and for any other model one of its
 * calls ran on (a sub-agent's, stigmer#1121).
 */

import { catalogName } from "./catalog-name.js";
import { getPricingTable, DEFAULT_PRICING } from "./model-pricing-data.js";
import type { ModelPricing } from "./model-pricing-data.js";

export type { ModelPricing };

let loadedTable: readonly ModelPricing[] | null = null;
let pricingByModel: Map<string, ModelPricing> | null = null;
/** Models already named in the log as counted at the default rate. */
const reportedUnpriced = new Set<string>();

/**
 * Bring the pricing lookup up to the pricing table's current answer. Every
 * turn awaits it before pricing; the table module caches and coalesces the
 * fetch, so a call between refreshes is a cache read.
 */
export async function ensureLoaded(): Promise<void> {
  const table = await getPricingTable();
  if (table === loadedTable) return;
  loadedTable = table;
  pricingByModel = lookupOf(table);
}

/**
 * The table by every name it lists a row by: its `id`, and the provider's id
 * where no row has that name for its own `id`, so an `id` always names its
 * own row. An `id` two engines' sections both list is one row here, and its
 * provider's id names that same row.
 */
function lookupOf(table: readonly ModelPricing[]): Map<string, ModelPricing> {
  const lookup = new Map(table.map((entry) => [entry.model, entry]));
  for (const entry of [...lookup.values()]) {
    if (entry.apiModelId !== undefined && !lookup.has(entry.apiModelId)) lookup.set(entry.apiModelId, entry);
  }
  return lookup;
}

function getMap(): Map<string, ModelPricing> {
  if (!pricingByModel) {
    console.warn("Model pricing accessed before ensureLoaded() — returning empty map");
    return new Map();
  }
  return pricingByModel;
}

/** The name the pricing table lists `model` by: itself, or the rest of a prefixed name whose provider's row lists it. */
function pricedName(map: Map<string, ModelPricing>, model: string): string {
  return catalogName(model, (reference) => {
    const row = map.get(reference);
    return row === undefined ? undefined : (row.provider ?? "");
  });
}

function pricingIn(map: Map<string, ModelPricing>, model: string): ModelPricing {
  const listed = map.get(pricedName(map, model));
  if (listed !== undefined) return listed;
  reportUnpriced(model);
  return { ...DEFAULT_PRICING, model };
}

export function getModelPricing(model: string): ModelPricing {
  return pricingIn(getMap(), model);
}

/** The rates a turn prices one call at: those of the model that made it, or of the turn's own model when none is named. */
export type TurnPricing = (model?: string) => ModelPricing;

/** The rates of a turn on `turnModel`, from the pricing table as it stands now, for as long as the turn runs. */
export function turnPricing(turnModel: string): TurnPricing {
  const map = getMap();
  return (model = turnModel) => pricingIn(map, model);
}

/** Name, once per model, the default rate an unpriced model is counted at. */
function reportUnpriced(model: string): void {
  if (loadedTable === null || loadedTable.includes(DEFAULT_PRICING) || reportedUnpriced.has(model)) return;
  reportedUnpriced.add(model);
  console.warn(
    `[PRICING] model "${model}" has no catalog price; the cost cap and eval cost count it at the default rate ` +
    `($${DEFAULT_PRICING.inputPricePerMillion.toFixed(2)} input, $${DEFAULT_PRICING.outputPricePerMillion.toFixed(2)} output per million tokens)`,
  );
}

type Rates = Pick<
  ModelPricing,
  | "inputPricePerMillion"
  | "outputPricePerMillion"
  | "cacheWritePricePerMillion"
  | "cacheReadPricePerMillion"
>;

/** The rates a call with this prompt length pays: the step's once over its threshold. */
function ratesFor(pricing: ModelPricing, promptTokens: number): Rates {
  const step = pricing.longContext;
  return step && promptTokens > step.thresholdTokens ? step : pricing;
}

/**
 * Compute USD cost for one model call from its disjoint token buckets.
 *
 * The buckets' sum is the call's prompt, which picks the rates. A caller whose
 * counts are not one call's (output no call carried) passes the prompt it is
 * to be priced at as `promptTokens`.
 */
export function computeTurnCost(
  pricing: ModelPricing,
  inputTokens: number,
  outputTokens: number,
  cacheWriteTokens: number,
  cacheReadTokens: number,
  promptTokens: number = inputTokens + cacheWriteTokens + cacheReadTokens,
): number {
  const rates = ratesFor(pricing, promptTokens);
  return (
    inputTokens * rates.inputPricePerMillion
    + outputTokens * rates.outputPricePerMillion
    + cacheWriteTokens * rates.cacheWritePricePerMillion
    + cacheReadTokens * rates.cacheReadPricePerMillion
  ) / 1_000_000;
}
