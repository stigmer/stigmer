/**
 * The structured-output strategy per provider (`../structured-output-format.ts`):
 * a graph that does not think answers through a forced tool on every
 * provider, and a thinking graph answers the way its provider's row says,
 * with the schema shaped by that provider's own rule. A provider with no
 * answer form for a thinking graph is refused, never sent a form shaped by
 * another provider's rules.
 *
 * The fixture is `ANSWER_FORM` (`__test-utils__/answer-form-fixture.ts`): it
 * has optional fields inside nested objects (`contact.phone`,
 * `skills[].years`), so the Anthropic row's reshaping shows.
 */

import { describe, expect, it } from "vitest";
import { ProviderStrategy, ToolStrategy } from "langchain";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import { structuredOutputFormat } from "../structured-output-format.js";
import { answerFormOf } from "../../../shared/answer-form.js";
import type { LlmProvider } from "../../../shared/llm-proxy.js";
import { ANSWER_FORM } from "../../../__test-utils__/answer-form-fixture.js";

const PROVIDERS: readonly LlmProvider[] = ["anthropic", "openai", "google"];

/** The one tool strategy a format holds, or a failed expectation. */
function onlyToolStrategy(format: unknown): ToolStrategy {
  expect(Array.isArray(format), "the tool strategy is an array of tools").toBe(true);
  const tools = format as unknown[];
  expect(tools).toHaveLength(1);
  expect(tools[0]).toBeInstanceOf(ToolStrategy);
  return tools[0] as ToolStrategy;
}

describe("structuredOutputFormat", () => {
  it("gives a thinking Anthropic graph Anthropic's own JSON output, its schema shaped by the Anthropic SDK's rule", () => {
    // ── Act ──────────────────────────────────────────────────────────────────
    const format = structuredOutputFormat(ANSWER_FORM, { provider: "anthropic", thinks: true });

    // ── Assert ───────────────────────────────────────────────────────────────
    expect(format).toBeInstanceOf(ProviderStrategy);
    const schema = (format as ProviderStrategy).schema;
    expect(schema).toEqual(transformJSONSchema(ANSWER_FORM));
    const contact = (schema.properties as Record<string, Record<string, unknown>>).contact!;
    expect(contact.additionalProperties).toBe(false);
    expect(contact.required).toEqual(["email"]);
    const skillItem = (schema.properties as Record<string, { items: Record<string, unknown> }>).skills!.items;
    expect(skillItem.additionalProperties).toBe(false);
    expect(skillItem.required).toEqual(["skill"]);
  });

  it("gives a thinking Google graph a forced answer tool carrying the person's schema whole", () => {
    // ── Act ──────────────────────────────────────────────────────────────────
    const format = structuredOutputFormat(ANSWER_FORM, { provider: "google", thinks: true });

    // ── Assert ───────────────────────────────────────────────────────────────
    expect(onlyToolStrategy(format).schema).toEqual(answerFormOf(ANSWER_FORM));
  });

  it("refuses a thinking OpenAI graph, which has no answer form on this harness", () => {
    // ── Act / Assert ─────────────────────────────────────────────────────────
    expect(() => structuredOutputFormat(ANSWER_FORM, { provider: "openai", thinks: true })).toThrow(
      "structured output: openai has no answer form for a thinking graph on this harness",
    );
  });

  it.each(PROVIDERS)("gives a graph on %s that does not think a forced answer tool carrying the person's schema whole", (provider) => {
    // ── Act ──────────────────────────────────────────────────────────────────
    const format = structuredOutputFormat(ANSWER_FORM, { provider, thinks: false });

    // ── Assert ───────────────────────────────────────────────────────────────
    expect(onlyToolStrategy(format).schema).toEqual(answerFormOf(ANSWER_FORM));
  });

  it.each(PROVIDERS)("gives no format on %s when the message asks for none, thinking or not", (provider) => {
    // ── Act / Assert ─────────────────────────────────────────────────────────
    expect(structuredOutputFormat(undefined, { provider, thinks: true })).toBeUndefined();
    expect(structuredOutputFormat(undefined, { provider, thinks: false })).toBeUndefined();
  });
});
