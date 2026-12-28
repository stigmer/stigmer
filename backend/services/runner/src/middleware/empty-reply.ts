/**
 * A reply with nothing in it, no text and no tool call, is asked once to go
 * on, and is never sent back to the model (stigmer/stigmer#4047).
 *
 * At every model call:
 *
 *   - The thread's empty replies are left out of the request. A turn can end
 *     on one, and its provider's client then sends it as an assistant
 *     message with no content, which Anthropic refuses and OpenAI's API does
 *     not allow: every later message of the session would fail on it. Only
 *     the request changes; the thread keeps the reply.
 *   - A reply that comes back empty is not taken yet: the same request is
 *     sent once more with an advisory that asks the model to go on
 *     (`advisory-message.ts`), and what that call returns is the reply,
 *     empty or not. When it is empty again the turn ends on it, and the
 *     engine's settle tells the person (`shared/reply-ending.ts`).
 *
 * The ask wants the whole answer, because the last message is the one read
 * as the answer: by a sub-agent's parent (deepagents hands it the last text),
 * as a plan turn's plan, as the turn's `answer` in the session's log. The
 * model may have written its report beside an earlier tool call and then had
 * nothing to add; a bare "Done." after it would take the report's place.
 *
 * Not asked again: a reply cut at its output limit, which has no more room
 * the second time, and a turn whose message asks for structured output,
 * where the output's own format judges the reply
 * (`structured-output-format.ts`). A turn told to stop meanwhile is halted
 * instead, as at any other model call (`turn-boundary.ts`): the step is not
 * saved, so a continued turn starts again at its first call.
 *
 * Why the second call is made here, inside the first, as the model retry
 * makes its own (`model-retry.ts`), and not by an `afterModel` hook that
 * jumps back to the model: a hook is a graph node, so every round of every
 * run would pay one more step and one more save for a reply that is rare
 * (`execution-budget.ts`), and by then the empty reply is in the thread.
 *
 * Where it sits (`index.ts`): inside loop detection and the execution
 * budget, so an advisory of theirs rides both requests and they count one
 * reply; outside the cost advisory, the spans and the model retry, so each
 * of the two calls is priced, spanned and retried on its own. A cost warning
 * that is due rides the first of them alone: a conversation is told once
 * (`cost-advisory.ts`).
 *
 * Each ask leaves one line, no message or content (the `[MODEL-RETRY]`
 * precedent): `[EMPTY-REPLY] decision=ask finish_reason=<reason|none>`.
 */

import { AIMessage } from "@langchain/core/messages";

import { finishReasonOf, isCutReply, isEmptyReply } from "../shared/reply-ending.js";
import { withAdvisories } from "./advisory-message.js";
import { TurnBoundaryHalt, haltsAtModelCall } from "./turn-boundary.js";
import type { EmptyReplyConfig, ModelCallRequest, StigmerMiddleware } from "./types.js";

/** What the model is asked, in words that hold for a sub-agent too, whose reader is its parent. */
const GO_ON =
  "Your last reply had no text and no tool call. Go on with the task: call the next tool you need or, if the work is done, write your answer. " +
  "Give the whole answer, even what you already wrote before a tool call, because only your last message is read as the answer.";

/** The request without the thread's empty replies; the request itself when it has none. */
function withoutEmptyReplies(request: ModelCallRequest): ModelCallRequest {
  const messages = request.messages.filter((message) => !(AIMessage.isInstance(message) && isEmptyReply(message)));
  return messages.length === request.messages.length ? request : { ...request, messages };
}

export function createEmptyReplyMiddleware({ structuredOutput, scope, signals }: EmptyReplyConfig): StigmerMiddleware {
  return {
    name: "EmptyReplyMiddleware",

    async wrapModelCall(request, handler) {
      const sent = withoutEmptyReplies(request);
      const reply = await handler(sent);
      if (structuredOutput || !AIMessage.isInstance(reply) || !isEmptyReply(reply) || isCutReply(reply)) return reply;
      if (signals !== undefined && haltsAtModelCall(signals, scope)) throw new TurnBoundaryHalt(scope);
      console.warn(`[EMPTY-REPLY] decision=ask finish_reason=${finishReasonOf(reply) ?? "none"}`);
      return handler(withAdvisories(sent, [GO_ON]));
    },
  };
}
