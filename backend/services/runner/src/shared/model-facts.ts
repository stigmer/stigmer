/**
 * What the runner knows of a model it built: the provider whose API it
 * speaks, where it is served from, in OpenTelemetry's GenAI provider names,
 * the registry id it was asked for, and the provider API id it resolved to.
 *
 * `buildChatModel` (`model-client.ts`) records each model it builds, by the
 * model instance; the Stigmer harness's middleware reads them from the
 * request's model: the spans (`middleware/otel-spans.ts`), the two that
 * price a call at its own model's rates (`middleware/cost-advisory.ts`,
 * `middleware/compaction.ts`), and the one that sends it the thread's images
 * (`execute-deep-agent/image-ref-middleware.ts`). So one middleware serves the
 * parent's graph and every sub-agent's, each on the model it runs, with no
 * per-stack configuration and no guess from a model's name. A module of its
 * own, so a reader needs nothing of the model builder.
 */

import type { LlmProvider } from "./llm-proxy.js";

export interface ChatModelFacts {
  readonly provider: LlmProvider;
  readonly providerName: string;
  readonly requestModel: string;
  readonly responseModel: string;
}

const MODEL_FACTS = new WeakMap<object, ChatModelFacts>();

/** Record what the builder knows of `model`. */
export function recordChatModelFacts(model: object, facts: ChatModelFacts): void {
  MODEL_FACTS.set(model, facts);
}

/** The facts recorded for `model`; `undefined` for a model the runner did not build. */
export function chatModelFacts(model: unknown): ChatModelFacts | undefined {
  return typeof model === "object" && model !== null ? MODEL_FACTS.get(model) : undefined;
}
