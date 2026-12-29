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
 * The one bound tool it also refuses is deepagents' `execute` on a graph whose
 * backend runs no commands (plan mode, a conversation without a computer, a
 * saved sub-agent with no shell of its own; stigmer#3541). deepagents builds
 * `execute` on every graph and hides it from the model when the backend runs
 * none (its filesystem middleware's `wrapModelCall`, by `isSandboxBackend`),
 * so `request.tool` is set though the model was never shown the tool, and a
 * call that names it anyway went on to the approval gate: a person was asked
 * to approve a command that could only answer "execution not available". To
 * the model it is a tool it was not given, so it is refused as one, with the
 * same message, before any gate or hook. The flag is deepagents' own test on
 * the graph's own backend (`runsCommands`, set by `turn-setup.ts` and
 * `subagent-transformer.ts`), so the refusal holds exactly where deepagents
 * hides the tool. deepagents takes no per-graph tool list, so the tool
 * cannot simply be left unbuilt there. Required at every install site, so
 * none can forget it.
 *
 * Where it sits: always installed, inside tool truncation and tool images
 * and right ahead of the tool scope, on the root stack (`index.ts`) and on
 * every sub-agent's (`execute-deep-agent/subagent-wiring.ts`). Ahead of the scope, so a name
 * that does not exist reads as such rather than as one the agent's lists
 * exclude; ahead of the custom-tool gate and the approval gate, so it never
 * reaches a hook or an approval card. It is outside deepagents' own exclusion
 * middleware, which answers `delete` with no event, so `delete` is refused
 * here.
 *
 * The message keeps LangChain's first sentence word for word (what a model
 * on this engine read before), and lists no tools: the model has its tool
 * definitions. What it does name is the tool a bare name stands for: a model
 * calls a server's tool by its bare name (`list_environments`), which is how
 * the server and its people write it, though it was offered
 * `mcp__<server>__list_environments`. The refusal gives the full name of
 * every MCP tool of this graph that has that bare name and that the agent's
 * lists admit (`tool-scope.ts` `mcpToolsByBareName`; stigmer#4160). The call
 * is still refused, even when one tool alone fits, so a guessed name never
 * lands on a tool the model did not choose.
 *
 * Pinned by `__tests__/unbound-tool.test.ts` (the check, its place on the
 * root stack, `delete` and a hidden `execute` on a real graph under
 * Stigmer's profile) and the hermetic
 * `execute-deep-agent/__tests__/hermetic/unbound-tool.test.ts` (the row, what
 * the model read, the session log, a sub-agent's call, the plan-mode and
 * no-computer `execute` with no card, the full name a bare one is answered
 * with, on the root and in a sub-agent).
 */

import { ToolMessage } from "@langchain/core/messages";
import { ENGINE_TOOL } from "../activities/execute-deep-agent/engine-tools.js";
import { mcpToolsByBareName, writeToolRefused, type ToolScopeConfig } from "./tool-scope.js";
import type { StigmerMiddleware } from "./types.js";

/**
 * What the model reads, and the call's row shows, for a call to a tool the
 * graph does not have; `fullNames` are the MCP tools whose bare name it is,
 * by the names the model was offered them under.
 */
export function unboundToolMessage(name: string, fullNames: readonly string[] = []): string {
  const hint = fullNames.length === 0
    ? ""
    : fullNames.length === 1
      ? ` To call that tool, use its full name: ${fullNames[0]}.`
      : ` ${fullNames.length} tools have that name. Call the one you mean by its full name: ${fullNames.join(", ")}.`;
  return `Error: ${name} is not a valid tool.${hint} Call only the tools you were given.`;
}

export interface UnboundToolConfig {
  /**
   * Whether this graph's backend runs commands: deepagents' `isSandboxBackend`
   * on the backend handed to `createDeepAgent`. False, a call to the hidden
   * `execute` is refused as unbound; see the module header.
   */
  readonly runsCommands: boolean;
  /**
   * The names of the tools this graph binds, and the scope that says which of
   * them the model is shown: what a refusal may name. Absent, it names none.
   */
  readonly offered?: { readonly toolNames: readonly string[]; readonly scope: ToolScopeConfig };
}

/** The middleware; see the module header. */
export function createUnboundToolMiddleware(config: UnboundToolConfig): StigmerMiddleware {
  return {
    name: "UnboundToolMiddleware",

    wrapToolCall(request, handler) {
      const { id, name } = request.toolCall;
      const hidden = name === ENGINE_TOOL.execute && !config.runsCommands;
      if (request.tool !== undefined && !hidden) return handler(request);
      const message = unboundToolMessage(name, config.offered && mcpToolsByBareName(config.offered.scope, config.offered.toolNames, name));
      writeToolRefused(request, { message });
      return new ToolMessage({ content: message, tool_call_id: id ?? "", name, status: "error" });
    },
  };
}
