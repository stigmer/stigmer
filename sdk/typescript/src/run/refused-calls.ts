// What a turn refused, and who refused it: one reading for every surface
// that sums a turn up (the CLI's closing lines; the terminal kit's answer
// when nobody can answer shares its text).
//
// A refused call is a tool use the fold marks `denied`, a sub-agent's
// included. Three kinds, told apart by what the log says about it:
//   - nobody: an unattended skip (the turn ran APPROVAL_MODE_UNATTENDED, so
//     the call carries evaluated_permission "deny" and no answer; the runner
//     writes "deny" for nothing else, harness/events/emitter.ts
//     `permissionOf`), or a deny whose reason is NO_ONE_COULD_ANSWER: the
//     answer a client sends when nobody can answer and the server ran the
//     turn interactive anyway (a server older than RunSpec.approval_mode);
//   - setting: a deny whose reason is the caller's own setting's text (the
//     CLI's `--approve-default deny`), passed in by the caller that wrote it;
//   - person: any other deny, a person's own no.
//
// Trade-off: "nobody" on the fallback path is read from an exact reason
// text, so a person who typed that sentence as their own reason reads as
// nobody here. It changes only how a summary words the refusal, never what
// ran, and the unattended path that replaces it carries no text at all.
//
// A call is named by `toolUseLabel`: the agent's own description of a
// command when it gave one, else the tool's name. The command line itself
// is never shown, since it can carry a secret.

import type { ToolUse, Turn, TurnItem } from "@stigmer/session-log";
import { extractShellIntent } from "./tool-view.js";

/**
 * The reason sent with a deny when nobody can answer an ask: no terminal to
 * ask and no setting that answers. Shared by every client that answers on
 * nobody's behalf, and what `refusedCalls` reads as "nobody".
 */
export const NO_ONE_COULD_ANSWER = "No one was present to approve this call, so it did not run. Say in your answer what you could not do.";

/** Who refused a call: nobody could answer, the caller's setting, or a person. */
export type RefusedBy = "nobody" | "setting" | "person";

/** One refused call: the tool use, how it is named, and who refused it. */
export interface RefusedCall {
  readonly toolUse: ToolUse;
  readonly label: string;
  readonly by: RefusedBy;
}

/** What `refusedCalls` reads beyond the turn. */
export interface RefusedCallsOptions {
  /** The deny reason the caller's own setting sends (the CLI's `--approve-default deny`); unset, none is read. */
  readonly settingReason?: string;
}

/**
 * Every call the turn refused, a sub-agent's included, in log order, each
 * with its label and who refused it. Empty for a turn that refused nothing.
 */
export function refusedCalls(turn: Pick<Turn, "items">, options: RefusedCallsOptions = {}): RefusedCall[] {
  const refused: RefusedCall[] = [];
  for (const toolUse of toolUsesOf(turn.items)) {
    if (toolUse.state !== "denied") continue;
    refused.push({ toolUse, label: toolUseLabel(toolUse), by: refusedBy(toolUse, options.settingReason ?? "") });
  }
  return refused;
}

/** How a tool use is named in a line: the agent's description of a command when it gave one, else the tool's name. */
export function toolUseLabel(toolUse: Pick<ToolUse, "name" | "mcpServerName" | "input">): string {
  return extractShellIntent(toolUse) ?? toolUse.name;
}

function refusedBy(toolUse: ToolUse, settingReason: string): RefusedBy {
  const reason = toolUse.confirmation?.denyMessage;
  if (reason === undefined) return toolUse.evaluatedPermission === "deny" ? "nobody" : "person";
  if (reason === NO_ONE_COULD_ANSWER) return "nobody";
  if (settingReason !== "" && reason === settingReason) return "setting";
  return "person";
}

function* toolUsesOf(items: ReadonlyArray<TurnItem>): Generator<ToolUse> {
  for (const item of items) {
    if (item.kind !== "tool_use") continue;
    yield item;
    if (item.thread !== undefined) yield* toolUsesOf(item.thread.items);
  }
}
