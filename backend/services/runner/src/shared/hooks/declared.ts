/**
 * Declared answers: the handlers that answer a call without reading it.
 *
 * A Claude Code `PreToolUse` handler may carry a `decision` (`allow`, `ask`
 * or `deny`, with a `reason`) in place of a command: the agent editor's Add
 * rule form writes its ready answers so. The evaluator gives such an answer
 * itself, with no process (`evaluate.ts`), and holds its allow to a line its
 * `if` names whole (`condition.ts`, `part`): an answer that never reads the
 * call cannot judge the rest of a chained line, the way a script that reads
 * it can, so `Bash(git status *)` with a declared allow lets `git status`
 * run and leaves `git status && rm -rf build` to the default.
 *
 * Before the field existed the form saved a ready answer as a one-line
 * command that prints it, `echo '<Claude Code's answer JSON>'`, always in
 * the agent's own hooks block. A handler there whose command is exactly that
 * shape is read here as the same declared answer, so every rule the form
 * saved is held to the whole line without a migration. A plugin's hooks are
 * never read so: a plugin is written for Claude Code and keeps its meaning,
 * whatever its command prints. The shape is read strictly, and anything else
 * stays a command with Claude Code's meaning:
 *  - `echo` and one single-quoted word, the quote inside it written only as
 *    `'\''` (as the form wrote it), so bash would print exactly the text read
 *    here and run nothing else;
 *  - JSON with `hookSpecificOutput` alone, holding `hookEventName`
 *    `PreToolUse`, a `permissionDecision` of `allow`, `ask` or `deny`, and
 *    at most a string `permissionDecisionReason`: an answer that also
 *    rewrites the call or adds context is a command's.
 * The agent editor reads the same shape back (`sdk/react`
 * `src/agent/editors/hook-model.ts` `readyAnswerOf`); both pin the strings
 * the form wrote.
 *
 * This is the runner's one place that knows a handler answers without
 * running; `HookSet` records its reading once per handler (`hook-set.ts`).
 */

import type { HookHandler } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";

/** What a declared answer decides, as Claude Code's `permissionDecision` spells it. */
export type DeclaredDecision = "allow" | "ask" | "deny";

/** A handler's declared answer. */
export interface DeclaredAnswer {
  readonly decision: DeclaredDecision;
  /** The reason the agent reads; `""` when none was given. */
  readonly reason: string;
}

const DECISIONS: ReadonlySet<string> = new Set<DeclaredDecision>(["allow", "ask", "deny"]);

/** The one event a declared answer is read on. */
const DECLARED_EVENT = "PreToolUse";

/** The form's saved command: `echo` and one single-quoted word. */
const FORM_SAVED = /^echo '([\s\S]*)'$/;

/** How the form wrote a quote inside its single-quoted word. */
const ESCAPED_QUOTE = /'\\''/g;

/** The keys a ready answer's `hookSpecificOutput` may hold. */
const READY_KEYS: ReadonlySet<string> = new Set(["hookEventName", "permissionDecision", "permissionDecisionReason"]);

function isDecision(value: unknown): value is DeclaredDecision {
  return typeof value === "string" && DECISIONS.has(value);
}

/** Where a handler is written. */
export interface HandlerPlace {
  readonly format: "claude-code" | "cursor";
  readonly event: string;
  /** In the agent's (or a subagent's) own hooks block, where the form writes; false for a plugin's. */
  readonly ownBlock: boolean;
}

/**
 * The answer a handler gives without running, or `null` for a handler that
 * runs a command. Only a Claude Code `PreToolUse` handler declares one.
 */
export function declaredAnswerOf(handler: HookHandler, place: HandlerPlace): DeclaredAnswer | null {
  if (place.format !== "claude-code" || place.event !== DECLARED_EVENT) return null;
  if (handler.decision !== "") return isDecision(handler.decision) ? { decision: handler.decision, reason: handler.reason } : null;
  return place.ownBlock ? formSavedAnswer(handler) : null;
}

/** The ready answer a command the form saved before the field existed prints, or `null`. */
function formSavedAnswer(handler: HookHandler): DeclaredAnswer | null {
  if (handler.args.length > 0 || handler.timeoutSeconds !== 0) return null;
  const quoted = FORM_SAVED.exec(handler.command.trim());
  if (quoted === null) return null;
  const word = quoted[1] ?? "";
  // A quote written any other way ends the word in bash, and the rest of
  // the line would run: not the form's.
  if (word.replace(ESCAPED_QUOTE, "").includes("'")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(word.replace(ESCAPED_QUOTE, "'"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== "hookSpecificOutput") return null;
  const specific = (parsed as { hookSpecificOutput: unknown }).hookSpecificOutput;
  if (typeof specific !== "object" || specific === null || Array.isArray(specific)) return null;
  if (Object.keys(specific).some((key) => !READY_KEYS.has(key))) return null;
  const { hookEventName, permissionDecision, permissionDecisionReason } = specific as Record<string, unknown>;
  if (hookEventName !== DECLARED_EVENT || !isDecision(permissionDecision)) return null;
  if (permissionDecisionReason !== undefined && typeof permissionDecisionReason !== "string") return null;
  return { decision: permissionDecision, reason: permissionDecisionReason ?? "" };
}
