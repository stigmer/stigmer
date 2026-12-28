/**
 * The empty reply middleware (`empty-reply.ts`, stigmer/stigmer#4047):
 *
 *  - it sits where its two calls are each priced, spanned and retried, and
 *    count as one reply for the budgets outside it;
 *  - a reply with no text and no tool call is asked once to go on, by the
 *    same request and one advisory after it, and what comes back is the
 *    reply, empty or not. The ask wants the whole answer: whoever reads one
 *    message as the answer reads the last;
 *  - a reply that acts or says something, a cut one, one of a turn that asks
 *    for structured output, and a middleware's own command are never asked;
 *  - the turn's stop refuses the second call in every graph, and its yield in
 *    the parent's alone, as they do any other model call;
 *  - an empty reply already in the thread is left out of every request, and
 *    the request handed in is never changed;
 *  - each ask leaves one line, with no content.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIMessage, HumanMessage, ToolMessage, type AIMessageFields } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";

import { buildSubAgentMiddleware } from "../../activities/execute-deep-agent/subagent-wiring.js";
import { ADVISORY_LEAD_IN } from "../advisory-message.js";
import { createEmptyReplyMiddleware } from "../empty-reply.js";
import { buildMiddlewareStack } from "../index.js";
import { TurnBoundaryHalt, type TurnBoundarySignals } from "../turn-boundary.js";
import type { CostAdvisoryConfig, ModelCallRequest, StigmerMiddleware } from "../types.js";

const THINKING = { type: "thinking", thinking: "The numbers do not add up." };
const TASK = new HumanMessage("Report the variances.");
const LISTING = new AIMessage({ content: [THINKING], tool_calls: [{ id: "call_1", name: "ls", args: {}, type: "tool_call" }] });
const LISTED = new ToolMessage({ content: "budget.csv", tool_call_id: "call_1" });

function request(messages: ModelCallRequest["messages"] = [TASK, LISTING, LISTED]): ModelCallRequest {
  return { model: {}, messages, state: { messages }, runtime: {} };
}

function emptyReply(fields: Partial<AIMessageFields> = {}): AIMessage {
  return new AIMessage({ content: [THINKING], ...fields });
}

/** A model that gives each of `replies` in turn, and the requests it was sent. */
function model(...replies: (AIMessage | Command)[]) {
  const requests: ModelCallRequest[] = [];
  const handler = vi.fn(async (sent: ModelCallRequest) => {
    requests.push(sent);
    return replies.shift()!;
  });
  return { handler, requests };
}

const call = (handler: ReturnType<typeof model>["handler"], sent = request(), structuredOutput = false) =>
  createEmptyReplyMiddleware({ scope: "root", structuredOutput }).wrapModelCall!(sent, handler);

describe("empty reply middleware", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  it("is always in the parent's stack, inside the budgets and outside what prices, spans and retries a call", () => {
    // Only the order is read here, so the cap comes without its rates.
    const costAdvisory = { maxCostUsd: 1, warningPct: 80 } as CostAdvisoryConfig;
    const names = buildMiddlewareStack({ runsCommands: false, costAdvisory }).middleware.map((m) => m.name);
    expect(names.slice(-5)).toEqual(["EmptyReplyMiddleware", "CostAdvisoryMiddleware", "ErrorHintsMiddleware", "OtelSpansMiddleware", "ModelRetryMiddleware"]);
    expect(names.indexOf("LoopDetectionMiddleware")).toBeLessThan(names.indexOf("EmptyReplyMiddleware"));
    expect(names.indexOf("ExecutionBudgetMiddleware")).toBeLessThan(names.indexOf("EmptyReplyMiddleware"));
  });

  it("asks an empty reply once to go on, by the same request and one advisory after it, and returns the answer", async () => {
    const answer = new AIMessage("Travel is over budget by 12%.");
    const { handler, requests } = model(emptyReply(), answer);
    const sent = request();

    await expect(call(handler, sent)).resolves.toBe(answer);

    expect(requests).toHaveLength(2);
    expect(requests[0], "the first call is handed on untouched").toBe(sent);
    expect(requests[1]!.messages.slice(0, -1), "the empty reply is not sent back").toEqual(sent.messages);
    const ask = requests[1]!.messages.at(-1);
    expect(HumanMessage.isInstance(ask)).toBe(true);
    expect((ask as HumanMessage).text.startsWith(ADVISORY_LEAD_IN)).toBe(true);
    expect((ask as HumanMessage).text, "a report written beside an earlier tool call is asked for again").toContain("Give the whole answer");
    expect(sent.messages, "the turn's own messages are left as they were").toHaveLength(3);
    expect(warn.mock.calls).toEqual([["[EMPTY-REPLY] decision=ask finish_reason=none"]]);
  });

  it("returns a second empty reply as it is, asking no more", async () => {
    const again = emptyReply();
    const { handler } = model(emptyReply({ response_metadata: { normalized_finish_reason: "stop" } }), again, new AIMessage("never asked for"));

    await expect(call(handler)).resolves.toBe(again);

    expect(handler).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls).toEqual([["[EMPTY-REPLY] decision=ask finish_reason=stop"]]);
  });

  it.each<[string, AIMessage | Command, boolean]>([
    ["text", new AIMessage("Done."), false],
    ["a tool call and no text", LISTING, false],
    ["nothing, cut at the output limit", emptyReply({ response_metadata: { normalized_finish_reason: "length" } }), false],
    ["nothing, in a turn that asks for structured output", emptyReply(), true],
    ["a middleware's own command", new Command({ update: {} }), false],
  ])("does not ask again after %s", async (_what, reply, structuredOutput) => {
    const { handler, requests } = model(reply);
    const sent = request();

    await expect(call(handler, sent, structuredOutput)).resolves.toBe(reply);

    expect(requests).toEqual([sent]);
    expect(warn).not.toHaveBeenCalled();
  });

  const PARENT = (turnBoundary: TurnBoundarySignals) => buildMiddlewareStack({ runsCommands: false, turnBoundary }).middleware;
  const SUB_AGENT = (turnBoundary: TurnBoundarySignals) => buildSubAgentMiddleware({ runsCommands: false, turnBoundary });
  it.each<[string, (signals: TurnBoundarySignals) => StigmerMiddleware[], keyof TurnBoundarySignals, number]>([
    ["a stop refuses the parent's", PARENT, "stopSignal", 1],
    ["a yield refuses the parent's", PARENT, "yieldSignal", 1],
    ["a stop refuses a sub-agent's", SUB_AGENT, "stopSignal", 1],
    ["a yield lets a sub-agent's through", SUB_AGENT, "yieldSignal", 2],
  ])("the second call is one more model call: %s, when it comes during the first", async (_which, stackOf, signalled, calls) => {
    const controllers = { stopSignal: new AbortController(), yieldSignal: new AbortController() };
    const stack = stackOf({ stopSignal: controllers.stopSignal.signal, yieldSignal: controllers.yieldSignal.signal });
    const handler = vi.fn(async () => {
      controllers[signalled].abort();
      return emptyReply();
    });

    const outcome = Promise.resolve(stack.find((m) => m.name === "EmptyReplyMiddleware")!.wrapModelCall!(request(), handler));

    await (calls === 1 ? expect(outcome).rejects.toBeInstanceOf(TurnBoundaryHalt) : expect(outcome).resolves.toBeInstanceOf(AIMessage));
    expect(handler).toHaveBeenCalledTimes(calls);
    expect(warn, "a call that was not made leaves no line").toHaveBeenCalledTimes(calls - 1);
  });

  it.each<[string, boolean]>([
    ["any turn", false],
    ["a turn that asks for structured output too", true],
  ])("leaves the thread's empty replies out of the request in %s, and only those", async (_which, structuredOutput) => {
    const said = new AIMessage("Travel is over budget.");
    const next = new HumanMessage("By how much?");
    const thread = [TASK, LISTING, LISTED, emptyReply(), new HumanMessage("Go on."), said, new AIMessage(""), next];
    const sent = request(thread);
    const { handler, requests } = model(new AIMessage("By 12%."));

    await call(handler, sent, structuredOutput);

    expect(requests[0]!.messages).toEqual([TASK, LISTING, LISTED, expect.objectContaining({ content: "Go on." }), said, next]);
    expect(sent.messages, "the thread itself keeps them").toHaveLength(8);
  });
});
