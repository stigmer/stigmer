/**
 * Unbound-tool middleware — the Stigmer harness's answer to a call naming a
 * tool the graph does not have (stigmer#3410).
 *
 * A model can call a name it was never given (an invented `search_web`, or
 * `delete`, which Stigmer's deepagents profile leaves unbuilt,
 * `deepagents-profiles.ts`). LangChain's tool node answers such a call itself
 * with an error `ToolMessage` and runs no tool, so no tool event reaches the
 * translator, and the row the model's message opened stayed open for good.
 * This middleware refuses the call the way the tool scope does: it writes the
 * refusal on the custom stream ({@link writeToolRefused}), which the
 * translator folds into the call's row as a failure with the message, and
 * answers the model with an error `ToolMessage` without running the handler.
 *
 * Why `request.tool` is the test: LangChain hands `wrapToolCall` the tool
 * its node resolved for the call's name, `undefined` when it holds none
 * (`ToolNode`'s `registeredTool`). Every tool a graph runs is in that node,
 * those a middleware registers through its own `tools` included (deepagents'
 * filesystem and `task`, the to-do list, the shell's stop tool); no
 * middleware in this stack renames a call. So `undefined` is the framework's
 * own statement that nothing will run this call, never a guess from names.
 * A middleware that supplies a tool itself, by `handler({ ...request, tool })`
 * as `shell.ts` does, must sit further out than this one, or every one of its
 * calls would be refused here.
 *
 * Where it sits: always installed, right after tool truncation and ahead of
 * the tool scope, on the root stack (`index.ts`) and on every sub-agent's
 * (`execute-deep-agent/subagent-wiring.ts`). Ahead of the scope, so a name
 * that does not exist reads as such rather than as one the agent's lists
 * exclude; ahead of the custom-tool gate and the approval gate, so it never
 * reaches a hook or an approval card. It is outside deepagents' own exclusion
 * middleware, which answers `delete` with no event, so `delete` is refused
 * here.
 *
 * The message keeps LangChain's first sentence word for word (what a model
 * on this engine read before), and lists no tools: the model has its tool
 * definitions, and the names this seam could see are the graph's before the
 * tool scope hides the ones the agent's lists exclude.
 *
 * Pinned by `__tests__/unbound-tool.test.ts` (the check, its place on the
 * root stack, `delete` on a real graph under Stigmer's profile) and the
 * hermetic `execute-deep-agent/__tests__/hermetic/unbound-tool.test.ts` (the
 * row, what the model read, the session log, a sub-agent's call).
 */

import { ToolMessage } from "@langchain/core/messages";
import { writeToolRefused } from "./tool-scope.js";
import type { StigmerMiddleware } from "./types.js";

/** What the model reads, and the call's row shows, for a call to a tool the graph does not have. */
export function unboundToolMessage(name: string): string {
  return `Error: ${name} is not a valid tool. Call only the tools you were given.`;
}

/** The middleware; see the module header. */
export function createUnboundToolMiddleware(): StigmerMiddleware {
  return {
    name: "UnboundToolMiddleware",

    wrapToolCall(request, handler) {
      if (request.tool !== undefined) return handler(request);
      const { id, name } = request.toolCall;
      const message = unboundToolMessage(name);
      writeToolRefused(request, { message });
      return new ToolMessage({ content: message, tool_call_id: id ?? "", name, status: "error" });
    },
  };
}
