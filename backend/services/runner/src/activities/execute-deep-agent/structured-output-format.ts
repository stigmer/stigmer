/**
 * The response format a Stigmer turn hands `createDeepAgent` when its message
 * asks for structured output (`spec.structured_output_schema`).
 *
 * The runner names the strategy itself; it never hands langchain a bare
 * schema, because langchain would then pick by the model's profile table
 * (`langchain` `transformResponseFormat`): OpenAI's strict native output for
 * most GPT models, a tool for Claude, a tool for a model with no profile.
 * That table moves with every langchain release, and OpenAI's strict mode
 * refuses a schema with an optional field, so the person's schema could not
 * reach a GPT model whole.
 *
 * A graph that does not think answers through the tool strategy on every
 * provider: the person's schema whole as the input of a tool the model is
 * forced to call (`shared/answer-form.ts` says what the runner adds and
 * why); langchain checks the arguments against the schema and asks again on
 * a miss.
 *
 * A graph that thinks answers the way its provider allows while thinking,
 * read from {@link ANSWER_WHILE_THINKING}, the one table of that fact. Each
 * value names a whole strategy, the schema's shaping included, so a provider
 * whose own JSON output wants another shaping rule gets a value of its own
 * rather than a second switch on the provider. A provider with no answer
 * form is refused with a plain error rather than sent a form shaped by
 * another provider's rules.
 */

import { providerStrategy, toolStrategy } from "langchain";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import { answerFormOf } from "../../shared/answer-form.js";
import type { LlmProvider } from "../../shared/llm-proxy.js";

/**
 * How a provider's thinking model hands back a structured answer.
 *
 * - `anthropic-json`: Anthropic's own JSON output (`output_config.format`),
 *   which forces no tool. Its schema goes through the Anthropic SDK's own
 *   transform (the one @langchain/anthropic's withStructuredOutput applies),
 *   because Anthropic accepts only closed objects and a subset of keywords.
 * - `forced-tool`: the provider takes a forced tool while thinking, so the
 *   graph answers through the tool strategy, as one that does not think.
 * - `unmapped`: the provider has no thinking mapping on this harness, so no
 *   answer form is decided; a thinking graph there is refused.
 */
type AnswerWhileThinking = "anthropic-json" | "forced-tool" | "unmapped";

/**
 * Each provider's answer form while its model thinks. Anthropic refuses a
 * forced tool choice while thinking, on every platform and model, so it
 * answers in its own JSON form. Google's function calling takes a forced
 * choice with thinking on. OpenAI has no thinking mapping on this harness
 * (`shared/model-client.ts` refuses to build an OpenAI model that thinks), so
 * its row is decided together with any future mapping, from a reading of
 * what its reasoning models accept.
 */
const ANSWER_WHILE_THINKING: Readonly<Record<LlmProvider, AnswerWhileThinking>> = {
  anthropic: "anthropic-json",
  google: "forced-tool",
  openai: "unmapped",
};

/**
 * A JSON object schema, the shape langchain's provider strategy takes for a
 * plain schema (its own type for it is not exported). An execution's
 * structured output schema is an object schema; the SDK's transform keeps
 * its root `type`.
 */
type ObjectJsonSchema = { type: "object"; [key: string]: unknown };

/** The graph a response format is chosen for: its model's provider, and whether it thinks (`shared/thinking-mode.ts` `graphThinks`). */
export interface StructuredOutputGraph {
  readonly provider: LlmProvider;
  readonly thinks: boolean;
}

/** The `responseFormat` for `createDeepAgent`, or undefined when the message asks for none. */
export function structuredOutputFormat(
  outputSchema: Record<string, unknown> | undefined,
  graph: StructuredOutputGraph,
) {
  if (outputSchema === undefined) return undefined;
  if (!graph.thinks) return toolStrategy(answerFormOf(outputSchema));
  const form = ANSWER_WHILE_THINKING[graph.provider];
  switch (form) {
    case "anthropic-json":
      return providerStrategy({ schema: transformJSONSchema(outputSchema) as ObjectJsonSchema });
    case "forced-tool":
      return toolStrategy(answerFormOf(outputSchema));
    case "unmapped":
      throw new Error(`structured output: ${graph.provider} has no answer form for a thinking graph on this harness`);
    /* v8 ignore start -- @preserve: the never arm; the compiler proves no answer form reaches it */
    default: {
      const exhaustive: never = form;
      throw new Error(`structured output: unknown answer form ${String(exhaustive)}`);
    }
    /* v8 ignore stop */
  }
}
