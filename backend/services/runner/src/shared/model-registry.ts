/**
 * Model registry — provider lookup, economy-tier model derivation, and
 * model capability resolution.
 *
 * Fetches the model registry from the runner's control plane (see
 * registry-endpoint.ts for endpoint resolution — same endpoint as
 * model-pricing-data.ts) and uses `costTier` + `harness` fields to
 * dynamically resolve economy-tier models for extraction/summarization,
 * plus `capabilities` catalog metadata for per-model capability lookups
 * (getModelVisionCapability) and the request facts a row states for its
 * engine (getRequestProfile).
 *
 * Every lookup reads a name through `catalog-name.ts`: a prefixed name
 * (`google:gemini-4-hydrogen`) is the row it names, so it resolves, prices
 * and thinks exactly as its bare name does.
 *
 * Each engine lists its own models: a row's `harness` names its section, and
 * the same id (`claude-sonnet-5`) may have a row in several. What a turn
 * sends and defaults to is read from its own engine's section
 * ({@link getDefaultModel}, {@link getRequestProfile}).
 */

import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";

import {
  resolveModelRegistryUrl,
  buildRegistryHeaders,
  REGISTRY_RETRY_POLICY,
} from "./registry-endpoint.js";
import { fetchWithRetry } from "./http-retry.js";
import { catalogName } from "./catalog-name.js";
import { openAiSlotIsOwnEndpoint } from "./llm-backend.js";

const CACHE_TTL_MS = 3_600_000;
// Failed fetches are cached much shorter than successes: a transient failure
// must not poison id -> apiModelId resolution (and thereby fail every model
// call with LLM_MODEL_NOT_FOUND) for a full hour.
const FAILURE_CACHE_TTL_MS = 60_000;

interface RegistryModel {
  id: string;
  apiModelId?: string;
  provider: string;
  costTier: string;
  harness: string;
  featured: boolean;
  /**
   * Tri-state vision capability from the registry's `capabilities` block.
   * The registry serializes `capabilities` only for models whose capabilities
   * have actually been assessed, so `undefined` means "never assessed" —
   * deliberately distinct from an explicit `false` ("assessed as blind").
   * Consumers gate only on the explicit `false` (see attachment-vision.ts).
   */
  visionCapability?: boolean;
  /**
   * The model's output ceiling in tokens, as the row states it. `undefined`
   * when the row carries none or a value that is not a positive integer;
   * the caller then keeps its own default.
   */
  maxOutputTokens?: number;
  /** The model's context window in input tokens, as the row states it; `undefined` like {@link maxOutputTokens}. */
  contextWindowTokens?: number;
  /** The thinking form the row declares; see {@link ThinkingProfile}. */
  thinking: ThinkingProfile;
}

/**
 * How a model reasons, as its registry row declares it (the proto's
 * `ModelCapabilities`):
 *
 * - `shape` is `"adaptive"` when the row declares `adaptiveThinking` (depth
 *   adapts; Anthropic `{type: "adaptive"}`), `"budget"` when it declares only
 *   `thinking` (a fixed token budget; `{type: "enabled", budget_tokens}`),
 *   and `"none"` otherwise. Adaptive wins where a row declares both: it is
 *   the current form, and the budget form is deprecated on models that take
 *   both.
 * - `required` is the row's `thinkingRequired`, tri-state: `true` for a
 *   model that always thinks and refuses to be told not to, `false` for one
 *   that accepts an explicit `{type: "disabled"}`, `undefined` for a row that
 *   was never assessed. The absence matters: a runner that read it as
 *   `false` would send `disabled` to a model that refuses it.
 */
export interface ThinkingProfile {
  readonly shape: "budget" | "adaptive" | "none";
  readonly required: boolean | undefined;
}

/**
 * The request facts a model's registry row states for its engine, read by
 * the Stigmer turn when it builds its model client and by the Claude turn for
 * its thinking form. One home for what the provider needs to be told about a
 * model (the runner never names models in code); a field is `undefined` when
 * the row does not state it.
 */
export interface RequestProfile {
  readonly maxOutputTokens: number | undefined;
  /** The context window the row states, one source of the turn's compaction window (`model-window.ts`). */
  readonly contextWindowTokens: number | undefined;
  readonly thinking: ThinkingProfile;
}

let cache: { models: readonly RegistryModel[]; expiresAt: number } | null = null;
let inflightFetch: Promise<readonly RegistryModel[]> | null = null;

function parseRegistry(json: unknown): RegistryModel[] {
  if (!json || typeof json !== "object") return [];
  const models = (json as Record<string, unknown>).models;
  if (!Array.isArray(models)) return [];

  return (models as Array<Record<string, unknown>>)
    .filter((m) => typeof m.id === "string" && typeof m.provider === "string")
    .map((m) => ({
      id: m.id as string,
      apiModelId: typeof m.apiModelId === "string" ? (m.apiModelId as string) : undefined,
      provider: m.provider as string,
      costTier: (m.costTier as string) ?? "standard",
      harness: (m.harness as string) ?? "stigmer",
      featured: !!m.featured,
      visionCapability: parseVisionCapability(m.capabilities),
      maxOutputTokens: parsePositiveInteger(m.maxOutputTokens),
      contextWindowTokens: parsePositiveInteger(m.contextWindowTokens),
      thinking: parseThinkingProfile(m.capabilities),
    }));
}

function parsePositiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * The row's thinking form. A missing or malformed `capabilities` block
 * declares no shape and leaves `required` unknown, the same tri-state
 * posture as {@link parseVisionCapability}.
 */
function parseThinkingProfile(capabilities: unknown): ThinkingProfile {
  if (!capabilities || typeof capabilities !== "object") return { shape: "none", required: undefined };
  const flags = capabilities as Record<string, unknown>;
  const shape = flags.adaptiveThinking === true ? "adaptive" : flags.thinking === true ? "budget" : "none";
  const required = typeof flags.thinkingRequired === "boolean" ? flags.thinkingRequired : undefined;
  return { shape, required };
}

/**
 * Extract `capabilities.vision` preserving the tri-state: a missing or
 * malformed `capabilities` block stays `undefined` (never coerced to false).
 */
function parseVisionCapability(capabilities: unknown): boolean | undefined {
  if (!capabilities || typeof capabilities !== "object") return undefined;
  const vision = (capabilities as Record<string, unknown>).vision;
  return typeof vision === "boolean" ? vision : undefined;
}

/** The name `rows` list `model` by (`catalog-name.ts`): a prefixed name is the row it names. */
function listedName(rows: readonly RegistryModel[], model: string): string {
  return catalogName(model, (reference) => rows.find((m) => m.id === reference || m.apiModelId === reference)?.provider);
}

async function fetchRegistry(): Promise<readonly RegistryModel[]> {
  const url = resolveModelRegistryUrl();
  const res = await fetchWithRetry(url, { headers: buildRegistryHeaders() }, REGISTRY_RETRY_POLICY);
  if (!res.ok) throw new Error(`Model registry fetch failed: ${res.status}`);
  const data: unknown = await res.json();
  return parseRegistry(data);
}

async function getRegistry(): Promise<readonly RegistryModel[]> {
  if (cache && Date.now() < cache.expiresAt) {
    return cache.models;
  }

  if (inflightFetch) return inflightFetch;

  inflightFetch = fetchRegistry()
    .then((models) => {
      cache = { models, expiresAt: Date.now() + CACHE_TTL_MS };
      return models;
    })
    .catch((err) => {
      console.warn(
        `Failed to fetch model registry from ${resolveModelRegistryUrl()}: ${err}. ` +
          `Model id resolution degrades to pass-through until the next attempt ` +
          `(${FAILURE_CACHE_TTL_MS / 1000}s). Check that the control plane is ` +
          `reachable and, for cloud endpoints, that STIGMER_TOKEN is set.`,
      );
      cache = { models: [], expiresAt: Date.now() + FAILURE_CACHE_TTL_MS };
      return [] as readonly RegistryModel[];
    })
    .finally(() => {
      inflightFetch = null;
    });

  return inflightFetch;
}

/** A registry section: the engine a model row is listed for. */
export type RegistryHarness = "stigmer" | "claude";

/** The registry section an engine's models are listed in: each engine lists its own. */
export function registrySectionOf(engine: Exclude<Harness, Harness.UNSPECIFIED>): RegistryHarness {
  const section = REGISTRY_SECTIONS[engine] as RegistryHarness | undefined;
  if (section === undefined) throw new Error(`model registry: harness ${String(engine)} names no engine`);
  return section;
}

const REGISTRY_SECTIONS: Readonly<Record<Exclude<Harness, Harness.UNSPECIFIED>, RegistryHarness>> = {
  [Harness.STIGMER]: "stigmer",
  [Harness.CLAUDE]: "claude",
};

/**
 * Whether one engine's registry section lists a model by its id: a model a
 * subagent's run defaults or a plugin agent's file names runs only then
 * (an alias such as `sonnet` is no id and never matches). False when the
 * registry is empty (its fetch failed), so the subagent runs the turn's
 * model rather than one nobody checked.
 */
export async function isModelListedFor(modelId: string, harness: RegistryHarness): Promise<boolean> {
  const section = (await getRegistry()).filter((m) => m.harness === harness);
  const listed = listedName(section, modelId);
  return section.some((m) => m.id === listed);
}

/**
 * Derive the recommended economy-tier model for summarization/classification
 * tasks, given a primary model name. Thin alias over getEconomyModel — the
 * registry (costTier=economy, harness=stigmer, same provider only) drives
 * the choice; no model names are hardcoded here. See getEconomyModel for the
 * resolution order.
 */
export async function getSummarizationModel(
  primaryModel: string,
  proxyEndpoint: string | null | undefined,
): Promise<string> {
  return getEconomyModel(primaryModel, proxyEndpoint);
}

/**
 * Resolve the economy-tier model for a given primary model by querying
 * the registry for costTier=economy + same provider + harness=stigmer.
 *
 * Resolution order:
 * 1. A turn that names no model is placed by the harness's default model
 * 2. A name the registry does not list is its own economy model
 * 3. An OpenAI model on a runner whose OpenAI slot is the team's own
 *    endpoint (`OPENAI_BASE_URL` in direct mode, `llm-backend.ts`
 *    `openAiSlotIsOwnEndpoint`) is its own economy model. `proxyEndpoint`
 *    is the runner's effective proxy, the caller's config, which an
 *    embedder may set without `STIGMER_PROXY_ENDPOINT` (as
 *    `preflight.ts` `assertLlmBackendsPreflight` threads it)
 * 4. Otherwise an economy-tier Stigmer-harness model of the primary's
 *    provider, else the primary model itself
 *
 * The background work this model does (session titles, structured answers)
 * goes through the same slot as the turn, so the pick must be a model that
 * slot serves. The turn's own model is the one model it is known to serve:
 * an unlisted name is most often a model on the team's own endpoint
 * (`openai:llama-3.3-70b`), which serves none of the catalog's rows, and in
 * proxy mode the runner cannot tell it from a new provider model the catalog
 * has not listed yet. The cost is a pricier title for such a new model until
 * the catalog lists it.
 *
 * Never another provider's model: a runner holds a key for the providers it
 * runs, and a turn on a provider whose economy row is missing would
 * otherwise send its titles and summaries to one the runner may hold no key
 * for (a Gemini-only runner's to Anthropic).
 */
export async function getEconomyModel(
  primaryModel: string,
  proxyEndpoint: string | null | undefined,
): Promise<string> {
  // A turn that names no model runs the harness's default (`getDefaultModel`).
  const named = primaryModel === "" || primaryModel === "default" ? await getDefaultModel("stigmer") : primaryModel;
  const registry = await getRegistry();
  if (registry.length === 0) {
    // Registry unavailable: keep the caller's chosen model rather than
    // switching to a hardcoded economy model on a possibly-unconfigured
    // provider. Summarization degrades gracefully to the primary model.
    console.warn(
      `Model registry empty — falling back to primary model "${named}" for economy tier`,
    );
    return named;
  }

  const listed = listedName(registry, named);
  const primary = registry.find((m) => m.id === listed || m.apiModelId === listed);
  if (primary === undefined) return named;
  if (primary.provider === "openai" && !proxyEndpoint && openAiSlotIsOwnEndpoint()) return named;

  const sameProviderEconomy = registry.find(
    (m) => m.provider === primary.provider && m.costTier === "economy" && m.harness === "stigmer",
  );
  return sameProviderEconomy?.id ?? named;
}

/**
 * Resolve an engine's default agent execution model from the registry.
 *
 * Used when no settings layer named a model (an empty status.runConfig.modelName).
 * Returns the provider's API model identifier (e.g., "claude-sonnet-4-6"),
 * not the Stigmer registry ID (e.g., "claude-sonnet-4.6").
 *
 * Resolution order, in the engine's own section (the server derives the
 * same default per engine, `modelcatalog/document-catalog.ts`):
 * 1. Featured + standard (the platform's curated default)
 * 2. Any standard model
 * 3. Hardcoded fallback (registry unavailable), a model both the Stigmer and
 *    the Claude harness run
 */
const FALLBACK_DEFAULT_MODEL = "claude-sonnet-4-6";

export async function getDefaultModel(harness: RegistryHarness): Promise<string> {
  const registry = await getRegistry();
  if (registry.length === 0) {
    console.warn(
      `Model registry empty — using fallback default model "${FALLBACK_DEFAULT_MODEL}"`,
    );
    return FALLBACK_DEFAULT_MODEL;
  }

  const featuredStandard = registry.find(
    (m) => m.featured && m.costTier === "standard" && m.harness === harness,
  );
  if (featuredStandard) return featuredStandard.apiModelId ?? featuredStandard.id;

  const anyStandard = registry.find(
    (m) => m.costTier === "standard" && m.harness === harness,
  );
  if (anyStandard) return anyStandard.apiModelId ?? anyStandard.id;

  return FALLBACK_DEFAULT_MODEL;
}

/**
 * Resolve a Stigmer registry model ID to the provider's API model identifier.
 *
 * The registry maintains two identifiers per model:
 *   - `id`: Stigmer canonical ID (e.g., "claude-haiku-4.5")
 *   - `apiModelId`: Provider API identifier (e.g., "claude-haiku-4-5-20251001")
 *
 * This function performs the translation that the proto documentation promises:
 * "Model reference resolved via the Stigmer model registry."
 *
 * Graceful degradation:
 *   - Registry unavailable → returns the original string unchanged
 *   - Model not found in registry → returns the original string unchanged
 *   - Model found but has no apiModelId → returns the registry `id`
 *
 * A prefixed name of a listed model (`anthropic:claude-haiku-4.5`) resolves
 * to its row's API id, unprefixed, as the bare name does: the provider's
 * client and the Claude engine are both sent the provider's own id.
 */
export async function resolveToApiModelId(registryId: string): Promise<string> {
  if (!registryId) return registryId;

  const registry = await getRegistry();
  if (registry.length === 0) return registryId;

  const listed = listedName(registry, registryId);
  const entry = registry.find((m) => m.id === listed);
  if (!entry) return registryId;

  return entry.apiModelId ?? entry.id;
}

/**
 * Look up a model's vision capability from the registry's `capabilities`
 * catalog metadata. Returns the tri-state the vision policy expects
 * (attachment-vision.ts): `false` only when the registry explicitly says the
 * model cannot see images; `undefined` whenever the answer is unknown —
 * capability never assessed, model not in the registry, registry
 * unreachable, or no concrete model name (`""` or `"default"`). Callers gate on the explicit `false` only, so every unknown
 * degrades to today's behavior instead of blocking images.
 *
 * Matches by registry `id` OR `apiModelId`: getDefaultModel() hands the
 * deep-agent harness the provider API id, while status.runConfig.modelName
 * carries the registry id, so both forms arrive here.
 */
export async function getModelVisionCapability(
  modelName: string,
): Promise<boolean | undefined> {
  if (!modelName || modelName === "default") return undefined;

  const registry = await getRegistry();
  const listed = listedName(registry, modelName);
  const entry = registry.find(
    (m) => m.id === listed || m.apiModelId === listed,
  );
  return entry?.visionCapability;
}

/**
 * An engine's row's request facts for a model, matched by registry `id` or
 * `apiModelId` (the turn's resolved settings carry the former, the registry
 * default the latter) and filtered to the engine's section: ids such as
 * `claude-sonnet-5` have a row on several engines, and only the turn's own
 * engine's row describes its request. `undefined` when the registry is
 * unreachable, the name is empty or Auto, or no row of the engine matches —
 * the caller then sends what it sent before.
 */
export async function getRequestProfile(
  modelName: string,
  harness: RegistryHarness,
): Promise<RequestProfile | undefined> {
  if (!modelName || modelName === "default") return undefined;

  const section = (await getRegistry()).filter((m) => m.harness === harness);
  const listed = listedName(section, modelName);
  const entry = section.find((m) => m.id === listed || m.apiModelId === listed);
  if (!entry) return undefined;
  return { maxOutputTokens: entry.maxOutputTokens, contextWindowTokens: entry.contextWindowTokens, thinking: entry.thinking };
}

/**
 * The registry's own id for a model a turn named by either its registry id
 * or its provider's id (the default model resolves to the provider's,
 * `getDefaultModel`): the id a client's model registry names the model by.
 * The name as given when the registry lists neither, or is unavailable.
 */
export async function registryIdOf(model: string): Promise<string> {
  const registry = await getRegistry();
  const listed = listedName(registry, model);
  return registry.find((m) => m.id === listed)?.id ?? registry.find((m) => m.apiModelId === listed)?.id ?? model;
}

/** Exposed for testing — resets the in-memory cache. */
export function _resetRegistryCache(): void {
  cache = null;
  inflightFetch = null;
}
