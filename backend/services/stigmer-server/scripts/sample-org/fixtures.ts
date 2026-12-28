// The scripted model on a local stack: each answer a conversation, its
// judge or an eval try needs is queued over the fixtures' control address
// with what it answers, as data, so acts may overlap and a model call the
// seeder did not foresee gets the fake's default reply instead of taking a
// scripted answer. A conversation's answers are told apart by its opening
// message, which is unique, and each round by the id of the tool call
// before it, which only the next request carries; a judge request by its
// rubric's names, which no conversation's request carries.
// Domain: development tool (the sample organization).

/** What a queued answer is for: a request whose body holds every `contains` text and no `excludes` text. */
export interface AnswerMatch {
  readonly contains: readonly string[];
  readonly excludes?: readonly string[];
}

/** One Anthropic content block of a scripted answer. */
export type AnthropicBlock =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "tool_use";
      readonly id: string;
      readonly name: string;
      readonly input: Readonly<Record<string, unknown>>;
    };

/** The model the scripted answers say they come from. */
const MODEL = "claude-sonnet-4-6";

/** The tokens an answer says it used, which decide what its run costs. */
export interface AnswerUsage {
  readonly input_tokens: number;
  readonly output_tokens: number;
}

/** What a conversation's answer says it used: a turn's worth. */
export const TURN_USAGE: AnswerUsage = {
  input_tokens: 1200,
  output_tokens: 180,
};

/** The tool a judge or grader run calls to deliver its verdict as structured output; a text answer is not read as one. */
export const STRUCTURED_TOOL = "StructuredOutput";

/** An Anthropic answer, as the fake serves it. */
export function anthropicAnswer(
  id: string,
  content: readonly AnthropicBlock[],
  match: AnswerMatch,
  usage: AnswerUsage = TURN_USAGE,
): Record<string, unknown> {
  const toolUse = content.some((b) => b.type === "tool_use");
  return {
    kind: "anthropic",
    body: {
      id: `msg_${id}`,
      type: "message",
      role: "assistant",
      model: MODEL,
      content,
      stop_reason: toolUse ? "tool_use" : "end_turn",
      usage,
    },
    match: { contains: match.contains, excludes: match.excludes ?? [] },
  };
}

/** One request the fake model was sent. */
export interface ModelRequest {
  readonly path: string;
  readonly rawBody: string;
}

/** The fixtures' control address, as the seeder talks to it. */
export class ScriptedModel {
  constructor(private readonly control: string) {}

  /** Queues one answer. */
  async enqueue(answer: Record<string, unknown>): Promise<void> {
    const response = await fetch(`${this.control}/llm/enqueue`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(answer),
    });
    if (!response.ok)
      throw new Error(
        `the scripted model refused an answer: ${response.status} ${await response.text()}`,
      );
  }

  /** Empties the queue of answers no request took, keeping the fake's mode: an act starts with only its own answers queued. */
  async reset(): Promise<void> {
    const response = await fetch(`${this.control}/llm/reset`, {
      method: "POST",
    });
    if (!response.ok)
      throw new Error(
        `the scripted model could not be reset: ${response.status}`,
      );
  }

  /** Every request the fake model was sent, oldest first, as far as it keeps them. */
  async requests(): Promise<readonly ModelRequest[]> {
    const response = await fetch(`${this.control}/llm/requests`);
    if (!response.ok)
      throw new Error(
        `the scripted model's requests could not be read: ${response.status}`,
      );
    return (await response.json()) as ModelRequest[];
  }
}
