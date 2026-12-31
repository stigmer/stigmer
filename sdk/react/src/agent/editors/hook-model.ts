/**
 * The Hooks editor's model, pure: one rule of the agent's own hooks read
 * into the Add rule form and written back, in Claude Code's hooks format.
 *
 * A rule is one hook group: its event (before a tool, `PreToolUse`, or
 * after, `PostToolUse`), its matcher (which tools, written from the form's
 * choices: names joined by `|` are an exact list, and a whole MCP server is
 * the pattern `mcp__<server>__.*`, so a list holding one is written anchored,
 * `^(?:…)$`, and an unanchored `Edit` never matches `NotebookEdit`;
 * `backend/services/runner/src/shared/hooks/matcher.ts`), and its handlers,
 * one per tool name of the one picked choice when it matches something
 * (Claude Code's `if`, here `condition`, is one `Tool(what)` rule each).
 *
 * The three ready answers write the handler's `decision` (`deny`, `ask` or
 * `allow`, as Claude Code's `permissionDecision` spells them) and its
 * `reason`, the reason the agent reads; the runner gives that answer itself,
 * and holds an allow to a shell line whose every command the rule names
 * (`backend/services/runner/src/shared/hooks/declared.ts`). Before the field
 * existed the form saved a ready answer as a one-line command printing
 * Claude Code's answer JSON; {@link readyAnswerOfHandler} reads both, and is
 * the one place a handler's ready answer is read, so a saved rule opens as
 * its answer and saves as the field. Run my own command saves the box as
 * written, run in bash; Give up after is its timeout, Claude Code's 600
 * seconds when unset.
 *
 * A stored rule with several commands, or an event the form doesn't write,
 * can only be removed. A rule opened in the form keeps its stored matcher
 * and conditions exactly while Which tool and the match are left as they
 * were (`RuleDraft.kept`), so a condition the form can't show (on tools
 * kept as written, on several kinds, on a server, on some of a kind's
 * names) is never dropped or widened by changing its answer; picking other
 * tools or another match writes the rule from the form. It is saved where
 * it is now (`locateRule`): the hooks may have been read again since.
 *
 * Pinned by `__tests__/hook-model.test.ts`.
 */

import { equals } from "@bufbuild/protobuf";
import type { HookSource } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import {
  HookFormat,
  HookGroupSchema,
} from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import type { HookGroup } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import type { HookSourceInput } from "@stigmer/client";
import { hookRuleInWords, type HookRule } from "../overview/anatomy-words.js";

/** One hook group as a save takes it. */
export type HookGroupInput = NonNullable<
  NonNullable<HookSourceInput["inline"]>["groups"]
>[number];

/** A built-in kind of tool the form names, and the Claude tool names it covers. */
export const HOOK_TOOL_KINDS = {
  command: { words: "Runs a command", names: ["Bash"] },
  read: { words: "Reads a file", names: ["Read"] },
  write: { words: "Writes or changes a file", names: ["Write", "Edit"] },
  web: { words: "Opens or searches the web", names: ["WebFetch", "WebSearch"] },
  agent: { words: "Hands work to another agent", names: ["Agent"] },
} as const;

export type HookToolKind = keyof typeof HOOK_TOOL_KINDS;

/** One choice in Which tool: a built-in kind, or an MCP server (every action, or one). */
export type HookToolChoice =
  | { readonly kind: HookToolKind }
  | {
      readonly kind: "server";
      readonly segment: string;
      readonly action: string | null;
    };

/** What a ready answer decides. */
export type HookDecision = "deny" | "ask" | "allow";

/** The Add rule form's fields. */
export interface RuleDraft {
  readonly when: "before" | "after";
  /** The tools it watches; empty is any tool. `null`: the stored matcher, kept as written. */
  readonly tools: readonly HookToolChoice[] | null;
  /** The stored matcher, when `tools` is `null`. */
  readonly rawMatcher: string;
  /** What the one picked tool must match (`git push *`); empty is every use. */
  readonly match: string;
  /** Before a tool: a ready answer, or `command`. After: always `command`. */
  readonly then: HookDecision | "command";
  readonly command: string;
  /** Give up after, in seconds, as typed; empty is the default. */
  readonly timeout: string;
  /** Tell the agent why: a ready answer's reason. */
  readonly why: string;
  /** A stored rule's tools and match as read, and what it held, written back while they are unchanged. */
  readonly kept?: {
    readonly tools: readonly HookToolChoice[] | null;
    readonly match: string;
    readonly matcher: string;
    readonly conditions: readonly string[];
  };
}

/** A new rule's form: before a command, ask a person first. */
export const NEW_RULE: RuleDraft = {
  when: "before",
  tools: [{ kind: "command" }],
  rawMatcher: "",
  match: "",
  then: "ask",
  command: "",
  timeout: "",
  why: "",
};

/** Claude Code's timeout for a hook command left unset, in seconds. */
export const DEFAULT_HOOK_TIMEOUT_SECONDS = 600;

const EXACT = /^[A-Za-z0-9_-]+$/;

function choiceNames(choice: HookToolChoice): readonly string[] {
  if (choice.kind === "server")
    return [
      choice.action === null
        ? `mcp__${choice.segment}__.*`
        : `mcp__${choice.segment}__${choice.action}`,
    ];
  return HOOK_TOOL_KINDS[choice.kind].names;
}

/** The matcher the choices write: empty for any tool. */
export function matcherOf(choices: readonly HookToolChoice[]): string {
  const names = choices.flatMap(choiceNames);
  if (names.length === 0) return "";
  if (names.every((name) => EXACT.test(name))) return names.join("|");
  return names.length === 1 ? (names[0] ?? "") : `^(?:${names.join("|")})$`;
}

/** The choices a stored matcher reads as, or `null` when the form can't say it. */
export function choicesOf(matcher: string): HookToolChoice[] | null {
  const trimmed = matcher.trim();
  if (trimmed === "" || trimmed === "*") return [];
  const anchored = /^\^\(\?:(.*)\)\$$/.exec(trimmed);
  const parts = (anchored ? (anchored[1] ?? "") : trimmed)
    .split("|")
    .map((part) => part.trim());
  const left = new Set(parts);
  const choices: HookToolChoice[] = [];
  for (const kind of Object.keys(HOOK_TOOL_KINDS) as HookToolKind[]) {
    const names = HOOK_TOOL_KINDS[kind].names;
    if (names.every((name) => left.has(name))) {
      choices.push({ kind });
      for (const name of names) left.delete(name);
    }
  }
  for (const part of [...left]) {
    const whole = /^mcp__([A-Za-z0-9_-]+?)__\.\*$/.exec(part);
    const one = /^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_-]+)$/.exec(part);
    if (whole)
      choices.push({ kind: "server", segment: whole[1] ?? "", action: null });
    else if (one)
      choices.push({
        kind: "server",
        segment: one[1] ?? "",
        action: one[2] ?? "",
      });
    else return null;
    left.delete(part);
  }
  // A pattern unanchored, or a server pattern beside names unanchored, means
  // more than the form would write: kept as written.
  if (
    !anchored &&
    choices.some(
      (choice) => choice.kind === "server" && choice.action === null,
    ) &&
    parts.length > 1
  )
    return null;
  return choices;
}

/** Whether the form offers Only when it matches: one built-in kind is picked. */
export function canMatch(tools: readonly HookToolChoice[] | null): boolean {
  return tools !== null && tools.length === 1 && tools[0]?.kind !== "server";
}

/** A ready answer: what it decides, and the reason the agent reads. */
export interface ReadyAnswer {
  readonly decision: HookDecision;
  readonly why: string;
}

function isDecision(value: unknown): value is HookDecision {
  return value === "deny" || value === "ask" || value === "allow";
}

/** The keys a saved ready answer's `hookSpecificOutput` may hold. */
const READY_KEYS = new Set([
  "hookEventName",
  "permissionDecision",
  "permissionDecisionReason",
]);

/**
 * The ready answer a command the form saved before the `decision` field
 * existed prints, or `null` for a command of someone's own. Read exactly as
 * the runner reads it (`declared.ts`): `echo` and one single-quoted word,
 * a quote inside it only as `'\''`, holding Claude Code's answer JSON with
 * nothing beside the event, the decision and its reason.
 */
export function readyAnswerOf(command: string): ReadyAnswer | null {
  const quoted = /^echo '([\s\S]*)'$/.exec(command.trim());
  if (!quoted) return null;
  const word = quoted[1] ?? "";
  if (word.replace(/'\\''/g, "").includes("'")) return null;
  try {
    const parsed: unknown = JSON.parse(word.replace(/'\\''/g, "'"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
      return null;
    const keys = Object.keys(parsed);
    if (keys.length !== 1 || keys[0] !== "hookSpecificOutput") return null;
    const specific = (parsed as { hookSpecificOutput: unknown })
      .hookSpecificOutput;
    if (
      typeof specific !== "object" ||
      specific === null ||
      Array.isArray(specific) ||
      Object.keys(specific).some((key) => !READY_KEYS.has(key))
    )
      return null;
    const { hookEventName, permissionDecision, permissionDecisionReason } =
      specific as Record<string, unknown>;
    if (hookEventName !== "PreToolUse" || !isDecision(permissionDecision))
      return null;
    if (
      permissionDecisionReason !== undefined &&
      typeof permissionDecisionReason !== "string"
    )
      return null;
    return { decision: permissionDecision, why: permissionDecisionReason ?? "" };
  } catch {
    return null;
  }
}

/** The fields of a stored handler a ready answer is read from. */
export interface HandlerAnswerFields {
  readonly command: string;
  readonly args: readonly string[];
  readonly timeoutSeconds: number;
  readonly decision: string;
  readonly reason: string;
}

/**
 * A stored handler's ready answer, or `null` for a command of someone's
 * own: its `decision` field, or, for a rule the form saved before the field
 * existed, the answer its echo prints. Only before a tool.
 */
export function readyAnswerOfHandler(
  handler: HandlerAnswerFields,
  event: string,
): ReadyAnswer | null {
  if (event !== "PreToolUse") return null;
  if (handler.decision !== "")
    return isDecision(handler.decision)
      ? { decision: handler.decision, why: handler.reason }
      : null;
  if (handler.args.length > 0 || handler.timeoutSeconds !== 0) return null;
  return readyAnswerOf(handler.command);
}

/** What a ready answer does, as a rule's sentence ends: "stops it". */
export const DECISION_WORDS: Readonly<Record<HookDecision, string>> = {
  deny: "stops it",
  ask: "asks a person first",
  allow: "lets it run without asking",
};

/** Whether the form can be saved as it stands, and if not, the line that says why. */
export function ruleProblem(draft: RuleDraft): string | null {
  const own = draft.when === "after" || draft.then === "command";
  if (own && draft.command.trim() === "") return "Write the command it runs.";
  if (
    draft.timeout.trim() !== "" &&
    !/^[1-9][0-9]*$/.test(draft.timeout.trim())
  )
    return "Give up after takes a whole number of seconds.";
  return null;
}

/** The hook group the form writes. */
export function groupOf(draft: RuleDraft): HookGroupInput {
  const own = draft.when === "after" || draft.then === "command";
  const why = draft.why.trim();
  const answer = own
    ? { command: draft.command }
    : {
        decision: draft.then as HookDecision,
        ...(why !== "" ? { reason: why } : {}),
      };
  const timeout =
    own && draft.timeout.trim() !== ""
      ? Number.parseInt(draft.timeout.trim(), 10)
      : 0;
  const match = draft.match.trim();
  // A stored rule whose tools and match were left as they were keeps what
  // it held, the conditions the form can't show included.
  const kept =
    draft.kept !== undefined &&
    match === draft.kept.match &&
    JSON.stringify(draft.tools) === JSON.stringify(draft.kept.tools)
      ? draft.kept
      : null;
  const picked = draft.tools?.[0];
  const names =
    canMatch(draft.tools) && picked !== undefined && picked.kind !== "server"
      ? HOOK_TOOL_KINDS[picked.kind].names
      : [];
  const matcher =
    kept !== null
      ? kept.matcher
      : draft.tools === null
        ? draft.rawMatcher
        : matcherOf(draft.tools);
  const conditions =
    kept !== null
      ? kept.conditions
      : match !== "" && names.length > 0
        ? names.map((name) => `${name}(${match})`)
        : [""];
  return {
    event: draft.when === "before" ? "PreToolUse" : "PostToolUse",
    matcher,
    handlers: conditions.map((condition) => ({
      ...answer,
      ...(timeout > 0 ? { timeoutSeconds: timeout } : {}),
      ...(condition !== "" ? { condition } : {}),
    })),
  };
}

/** One rule the agent's hooks hold: where it is, and its form when the form can say it. */
export interface StoredRule {
  readonly source: number;
  readonly group: number;
  readonly stored: HookGroup;
  /** The form it reads as; `null` when it can only be removed (several commands, or an event the form doesn't write). */
  readonly draft: RuleDraft | null;
}

/** The form a stored group reads as, or `null`. */
export function draftOf(group: HookGroup): RuleDraft | null {
  const when =
    group.event === "PreToolUse"
      ? "before"
      : group.event === "PostToolUse"
        ? "after"
        : null;
  const first = group.handlers[0];
  if (when === null || first === undefined || first.args.length > 0)
    return null;
  if (
    group.handlers.some(
      (handler) =>
        handler.command !== first.command ||
        handler.timeoutSeconds !== first.timeoutSeconds ||
        handler.decision !== first.decision ||
        handler.reason !== first.reason ||
        handler.args.length > 0,
    )
  )
    return null;
  const specs = group.handlers.map(
    (handler) =>
      /^[A-Za-z_]+\((.*)\)$/.exec(handler.condition)?.[1] ??
      (handler.condition === "" ? "" : null),
  );
  if (specs.some((spec) => spec === null || spec !== specs[0])) return null;
  const tools = choicesOf(group.matcher);
  const ready = readyAnswerOfHandler(first, group.event);
  // A decision the form can't read (after a tool, say) is not a command.
  if (ready === null && first.decision !== "") return null;
  return {
    when,
    tools,
    rawMatcher: group.matcher,
    match: specs[0] ?? "",
    then: ready?.decision ?? "command",
    command: ready === null ? first.command : "",
    timeout: first.timeoutSeconds > 0 ? String(first.timeoutSeconds) : "",
    why: ready?.why ?? "",
    kept: {
      tools,
      match: specs[0] ?? "",
      matcher: group.matcher,
      conditions: group.handlers.map((handler) => handler.condition),
    },
  };
}

/**
 * Where a rule opened from `was` is in `hooks` now, found by what it holds:
 * the hooks may have been read again since (a save that met someone else's).
 * `null` when no rule holds it any more.
 */
export function locateRule(
  hooks: readonly HookSource[],
  stored: HookGroup,
  was: { readonly source: number; readonly group: number },
): { readonly source: number; readonly group: number } | null {
  const holds = (source: number, group: number): boolean => {
    const value = hooks[source]?.source;
    const found =
      value?.case === "inline" ? value.value.groups[group] : undefined;
    return found !== undefined && equals(HookGroupSchema, found, stored);
  };
  if (holds(was.source, was.group)) return was;
  for (const [source, entry] of hooks.entries()) {
    if (entry.source.case !== "inline") continue;
    for (const group of entry.source.value.groups.keys())
      if (holds(source, group)) return { source, group };
  }
  return null;
}

/** Every rule of the agent's own hooks, in order. */
export function storedRules(hooks: readonly HookSource[]): StoredRule[] {
  return hooks.flatMap((source, sourceIndex) =>
    source.source.case === "inline"
      ? source.source.value.groups.map((group, groupIndex) => ({
          source: sourceIndex,
          group: groupIndex,
          stored: group,
          draft: draftOf(group),
        }))
      : [],
  );
}

function groupInput(group: HookGroup): HookGroupInput {
  return {
    event: group.event,
    matcher: group.matcher,
    handlers: group.handlers.map((handler) => ({
      ...(handler.command !== "" ? { command: handler.command } : {}),
      ...(handler.decision !== "" ? { decision: handler.decision } : {}),
      ...(handler.reason !== "" ? { reason: handler.reason } : {}),
      ...(handler.args.length > 0 ? { args: [...handler.args] } : {}),
      ...(handler.timeoutSeconds > 0
        ? { timeoutSeconds: handler.timeoutSeconds }
        : {}),
      ...(handler.condition !== "" ? { condition: handler.condition } : {}),
      ...(handler.failClosed ? { failClosed: true } : {}),
    })),
  };
}

/**
 * The hooks written back with one rule changed: `at` replaced by `group`,
 * removed when `group` is `null`, or `group` added after the rest when `at`
 * is `null`. A source left with no group goes; every other one is sent as
 * stored.
 */
export function withRule(
  hooks: readonly HookSource[],
  at: { readonly source: number; readonly group: number } | null,
  group: HookGroupInput | null,
): HookSourceInput[] {
  const sources = hooks.map((source, sourceIndex) => {
    if (source.source.case !== "inline") return null;
    const config = source.source.value;
    const groups = config.groups.flatMap(
      (stored, groupIndex): HookGroupInput[] => {
        if (at === null || at.source !== sourceIndex || at.group !== groupIndex)
          return [groupInput(stored)];
        return group === null ? [] : [group];
      },
    );
    return { inline: { format: config.format, groups } };
  });
  const kept = sources.filter(
    (
      source,
    ): source is { inline: { format: HookFormat; groups: HookGroupInput[] } } =>
      source !== null && source.inline.groups.length > 0,
  );
  if (at === null && group !== null) {
    const last = kept.at(-1);
    if (last !== undefined && last.inline.format === HookFormat.CLAUDE_CODE)
      last.inline.groups.push(group);
    else
      kept.push({
        inline: { format: HookFormat.CLAUDE_CODE, groups: [group] },
      });
  }
  return kept;
}

/**
 * One rule's whole sentence, as the Hooks part and a comparison of two
 * versions say it: "Before it writes a new file, matching closed-months/**:
 * stops it", or "…: runs your command" for a command the form didn't write.
 */
export function hookRuleSentence(rule: HookRule & { readonly answer: ReadyAnswer | null }): string {
  return `${hookRuleInWords(rule)}: ${rule.answer ? DECISION_WORDS[rule.answer.decision] : "runs your command"}`;
}

/** One rule: one handler of one hook group, as the page reads it. */
export interface HookCommandRule {
  readonly event: string;
  readonly matcher: string;
  readonly condition: string;
  /** The command it runs, with its arguments; `""` for a ready answer given as a decision. */
  readonly command: string;
  /** Its ready answer ({@link readyAnswerOfHandler}); `null` for a command of someone's own. */
  readonly answer: ReadyAnswer | null;
}

/** Every handler of the agent's own hooks, one rule each, in order. */
export function agentHookRules(hooks: readonly HookSource[]): readonly HookCommandRule[] {
  return hooks.flatMap((source) =>
    source.source.case === "inline"
      ? source.source.value.groups.flatMap((group) =>
          group.handlers.map((handler) => ({
            event: group.event,
            matcher: group.matcher,
            condition: handler.condition,
            command: [handler.command, ...handler.args].join(" "),
            answer: readyAnswerOfHandler(handler, group.event),
          })),
        )
      : [],
  );
}
