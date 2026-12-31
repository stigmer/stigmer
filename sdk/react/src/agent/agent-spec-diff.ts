// What changed between two versions of an agent, part by part, in the
// overview's order: the one comparison a Versions row, an opened version,
// Compare two versions and Go back all read, so they never disagree about
// what a version changed. Instructions are compared as lines (the kit's
// `computeDiff`); every other part as rows added, removed or changed, named
// as the overview names them (`anatomy-words.ts`, the hook rule's sentence,
// the run defaults' labels). A part whose target was deleted since keeps
// its place, named "deleted skill" as the overview's row names it.
//
// Pure, so the screens and their tests read the same changes.
// Pinned by `__tests__/agent-spec-diff.test.ts`.

import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ServiceTier } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ThinkingMode } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { isDeletedReference } from "@stigmer/client";
import { computeDiff, type DiffHunk } from "@stigmer/react-core";
import { HARNESS_META } from "@stigmer/react-core/internal";
import { agentHasComputer } from "./computer.js";
import { agentHookRules, hookRuleSentence } from "./editors/hook-model.js";
import {
  ANATOMY_GROUPS,
  PART_LABELS,
  plural,
  toolInPlainWords,
  type AnatomyPart,
} from "./overview/anatomy-words.js";
import { agentHarnessOf } from "./run-defaults.js";

/** How a row of a part changed: added, removed, or changed in place. */
export type ChangeMark = "add" | "del" | "chg";

/** One row of a part's change: what it is, and a detail drawn beside it. */
export interface ChangeLine {
  readonly mark: ChangeMark;
  readonly text: string;
  /** Drawn quieter beside the text: an address, an exact tool name, "runs version 2 → version 3". */
  readonly detail?: string;
  /** Whether the detail is an exact name, drawn in the code face. */
  readonly code?: boolean;
}

/** One part that changed: its short sentence and its rows. */
export interface PartChange {
  readonly part: AnatomyPart;
  /** What a Versions row says of it: "Skill added: month-end-close", "Instructions: 2 lines changed". */
  readonly short: string;
  /** The part's rows; empty for the instructions, which are compared as lines. */
  readonly lines: readonly ChangeLine[];
}

/** Words the comparison borrows from the page: how a subagent's pin and a model read. */
export interface CompareWords {
  /** A subagent's pin as a person reads it ("version 2", "stable"); its tag or short code when omitted. */
  readonly pin?: (ref: ApiResourceReference) => string;
  /** A model's name as the registry lists it; the stored name when omitted. */
  readonly model?: (name: string) => string;
}

/** Every part, in the overview's order. */
export const PART_ORDER: readonly AnatomyPart[] = ANATOMY_GROUPS.flatMap(
  (group) => group.parts,
);

/**
 * What changed from `before` to `after`, one entry per part that changed,
 * in the overview's order. Two equal definitions answer none.
 *
 * @example
 * ```ts
 * compareAgentSpecs(version7.specSnapshot, version8.specSnapshot);
 * // [{ part: "instructions", short: "Instructions: 1 line changed", lines: [] },
 * //  { part: "skills", short: "Skill added: month-end-close", lines: [{ mark: "add", text: "month-end-close" }] }]
 * ```
 */
export function compareAgentSpecs(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
  words: CompareWords = {},
): readonly PartChange[] {
  const changes: PartChange[] = [];
  const instructions = instructionsChange(before, after);
  if (instructions !== null) changes.push(instructions);
  for (const change of [
    referencesChange("skills", "skill", before?.skillRefs, after?.skillRefs),
    referencesChange("plugins", "plugin", before?.plugins, after?.plugins),
    serversChange(before, after),
    subagentsChange(before, after, words),
    toolsChange(before, after),
    computerChange(before, after),
    environmentChange(before, after),
    runChange(before, after, words),
    varsChange(before, after),
    hooksChange(before, after),
  ]) {
    if (change !== null) changes.push(change);
  }
  return changes;
}

/**
 * A Versions row's words for what changed: the first `shown` parts' short
 * sentences, then "and N more".
 */
export function changeSummary(
  changes: readonly PartChange[],
  shown = 3,
): string {
  if (changes.length === 0) return "Nothing in its definition changed.";
  const first = changes.slice(0, shown).map((change) => change.short);
  return changes.length > shown
    ? [...first, `and ${changes.length - shown} more`].join(" · ")
    : first.join(" · ");
}

/** The parts that didn't change, named for one line: "skills, plugins, MCP servers". */
export function unchangedParts(
  changes: readonly PartChange[],
): readonly string[] {
  return PART_ORDER.filter(
    (part) => !changes.some((change) => change.part === part),
  ).map((part) =>
    part === "servers" ? PART_LABELS[part] : PART_LABELS[part].toLowerCase(),
  );
}

/**
 * The instructions' lines from one version to the other, for a line diff,
 * with `context` unchanged lines around each change.
 */
export function instructionsDiff(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
  context = 3,
): readonly DiffHunk[] {
  return computeDiff(
    withFinalNewline(before?.instructions ?? ""),
    withFinalNewline(after?.instructions ?? ""),
    context,
  );
}

/** The parts a definition names whose target was deleted since, and how many of each. */
export function deletedParts(spec: AgentSpec | undefined): readonly {
  readonly part: "skills" | "plugins" | "subagents";
  readonly count: number;
}[] {
  return (
    [
      ["skills", spec?.skillRefs],
      ["plugins", spec?.plugins],
      ["subagents", spec?.subagents],
    ] as const
  ).flatMap(([part, refs]) => {
    const count = (refs ?? []).filter((ref) => isDeletedReference(ref)).length;
    return count > 0 ? [{ part, count }] : [];
  });
}

/**
 * A definition without the parts deleted since. The server refuses a save
 * that names a deleted skill, plugin or subagent, so going back to a
 * version that names one saves it without them.
 */
export function withoutDeleted(spec: AgentSpec): AgentSpec {
  const keep = (refs: readonly ApiResourceReference[]) =>
    refs.filter((ref) => !isDeletedReference(ref));
  return {
    ...spec,
    skillRefs: keep(spec.skillRefs),
    plugins: keep(spec.plugins),
    subagents: keep(spec.subagents),
  };
}

// ---------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------

/**
 * Instructions end without a newline as often as with one; diffing them as
 * written would mark an unchanged last line as removed and re-added.
 */
function withFinalNewline(text: string): string {
  return text === "" || text.endsWith("\n") ? text : `${text}\n`;
}

function instructionsChange(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
): PartChange | null {
  if ((before?.instructions ?? "") === (after?.instructions ?? "")) return null;
  let added = 0;
  let removed = 0;
  for (const hunk of instructionsDiff(before, after)) {
    for (const line of hunk.lines) {
      if (line.content.trim() === "") continue;
      if (line.type === "added") added += 1;
      if (line.type === "removed") removed += 1;
    }
  }
  const changed = Math.min(added, removed);
  const parts = [
    changed > 0 ? `${plural(changed, "line")} changed` : "",
    added - changed > 0 ? `${added - changed} added` : "",
    removed - changed > 0 ? `${removed - changed} removed` : "",
  ].filter((part) => part !== "");
  const lone = /^(\d+) (added|removed)$/.exec(parts.join(", "));
  const said = lone
    ? `${plural(Number(lone[1]), "line")} ${lone[2]}`
    : parts.length > 0
      ? parts.join(", ")
      : "spacing changed";
  return { part: "instructions", short: `Instructions: ${said}`, lines: [] };
}

/** A reference's key across a rename: its id, else what it names. */
function keyOf(ref: ApiResourceReference): string {
  return ref.id !== "" ? ref.id : `${ref.org}/${ref.slug}`;
}

/** A reference's name as the overview's row says it. */
function nameOf(ref: ApiResourceReference, kind: string): string {
  return isDeletedReference(ref) ? `deleted ${kind}` : ref.slug;
}

/** The references in `after` but not `before`, and in `before` but not `after`. */
function referenceSets(
  before: readonly ApiResourceReference[] | undefined,
  after: readonly ApiResourceReference[] | undefined,
): readonly [readonly ApiResourceReference[], readonly ApiResourceReference[]] {
  const was = new Set((before ?? []).map(keyOf));
  const now = new Set((after ?? []).map(keyOf));
  return [
    (after ?? []).filter((ref) => !was.has(keyOf(ref))),
    (before ?? []).filter((ref) => !now.has(keyOf(ref))),
  ];
}

/** "Skill added: a", "Skills removed: a, b", "Skills: 1 added, 2 removed". */
function addedRemoved(
  noun: string,
  nouns: string,
  added: readonly string[],
  removed: readonly string[],
): string {
  if (removed.length === 0)
    return `${added.length === 1 ? noun : nouns} added: ${added.join(", ")}`;
  if (added.length === 0)
    return `${removed.length === 1 ? noun : nouns} removed: ${removed.join(", ")}`;
  return `${nouns}: ${added.length} added, ${removed.length} removed`;
}

function referencesChange(
  part: "skills" | "plugins",
  kind: "skill" | "plugin",
  before: readonly ApiResourceReference[] | undefined,
  after: readonly ApiResourceReference[] | undefined,
): PartChange | null {
  const [added, removed] = referenceSets(before, after);
  if (added.length + removed.length === 0) return null;
  const noun = kind === "skill" ? "Skill" : "Plugin";
  const addedNames = added.map((ref) => nameOf(ref, kind));
  const removedNames = removed.map((ref) => nameOf(ref, kind));
  return {
    part,
    short: addedRemoved(noun, `${noun}s`, addedNames, removedNames),
    lines: [
      ...addedNames.map((text): ChangeLine => ({ mark: "add", text })),
      ...removedNames.map((text): ChangeLine => ({ mark: "del", text })),
    ],
  };
}

function headersKey(headers: Readonly<Record<string, string>>): string {
  return JSON.stringify(
    Object.entries(headers).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function serversChange(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
): PartChange | null {
  const was = new Map(
    (before?.mcpServers ?? []).map((server) => [server.name, server]),
  );
  const now = new Map(
    (after?.mcpServers ?? []).map((server) => [server.name, server]),
  );
  const lines: ChangeLine[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  for (const [name, server] of now) {
    const old = was.get(name);
    if (old === undefined) {
      added.push(name);
      lines.push({ mark: "add", text: name, detail: server.url, code: true });
    } else if (
      old.url !== server.url ||
      headersKey(old.headers) !== headersKey(server.headers)
    ) {
      changed.push(name);
      lines.push({
        mark: "chg",
        text: name,
        detail:
          old.url !== server.url
            ? `${old.url} → ${server.url}`
            : "its headers changed",
        code: old.url !== server.url,
      });
    }
  }
  for (const name of was.keys()) {
    if (!now.has(name)) {
      removed.push(name);
      lines.push({ mark: "del", text: name });
    }
  }
  if (lines.length === 0) return null;
  const short =
    changed.length === 0
      ? addedRemoved("MCP server", "MCP servers", added, removed)
      : added.length + removed.length === 0
        ? `${changed.length === 1 ? "MCP server" : "MCP servers"} changed: ${changed.join(", ")}`
        : `MCP servers: ${plural(lines.length, "change")}`;
  return { part: "servers", short, lines };
}

/**
 * A subagent's pin in words: "its version 2" (the subagent's own number,
 * never this agent's) when the caller knows it, else its tag or short code,
 * "latest" when it names none.
 */
export function subagentPinWords(
  ref: ApiResourceReference,
  words: CompareWords,
): string {
  if (words.pin !== undefined) {
    const said = words.pin(ref);
    return /^version \d+$/.test(said) ? `its ${said}` : said;
  }
  const version = ref.version.trim();
  if (version === "" || version === "latest") return "latest";
  return /^[a-f0-9]{64}$/.test(version) ? version.slice(0, 12) : version;
}

function subagentsChange(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
  words: CompareWords,
): PartChange | null {
  const [added, removed] = referenceSets(before?.subagents, after?.subagents);
  const was = new Map(
    (before?.subagents ?? []).map((ref) => [keyOf(ref), ref]),
  );
  const moved = (after?.subagents ?? []).filter((ref) => {
    const old = was.get(keyOf(ref));
    return old !== undefined && old.version.trim() !== ref.version.trim();
  });
  if (added.length + removed.length + moved.length === 0) return null;
  const lines: ChangeLine[] = [
    ...added.map(
      (ref): ChangeLine => ({
        mark: "add",
        text: nameOf(ref, "agent"),
        detail: `runs ${subagentPinWords(ref, words)}`,
      }),
    ),
    ...removed.map(
      (ref): ChangeLine => ({ mark: "del", text: nameOf(ref, "agent") }),
    ),
    ...moved.map(
      (ref): ChangeLine => ({
        mark: "chg",
        text: nameOf(ref, "agent"),
        detail: `runs ${subagentPinWords(was.get(keyOf(ref))!, words)} → ${subagentPinWords(ref, words)}`,
      }),
    ),
  ];
  const short =
    moved.length === 0
      ? addedRemoved(
          "Subagent",
          "Subagents",
          added.map((ref) => nameOf(ref, "agent")),
          removed.map((ref) => nameOf(ref, "agent")),
        )
      : lines.length === 1
        ? `Subagent ${nameOf(moved[0]!, "agent")}: ${subagentPinWords(was.get(keyOf(moved[0]!))!, words)} → ${subagentPinWords(moved[0]!, words)}`
        : `Subagents: ${plural(lines.length, "change")}`;
  return { part: "subagents", short, lines };
}

function toolsChange(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
): PartChange | null {
  const diff = (a: readonly string[], b: readonly string[]) => [
    b.filter((tool) => !a.includes(tool)),
    a.filter((tool) => !b.includes(tool)),
  ];
  const [allowAdded = [], allowRemoved = []] = diff(
    before?.tools ?? [],
    after?.tools ?? [],
  );
  const [blockAdded = [], blockRemoved = []] = diff(
    before?.disallowedTools ?? [],
    after?.disallowedTools ?? [],
  );
  const line = (mark: ChangeMark, list: string, tool: string): ChangeLine => ({
    mark,
    text: `${list}: ${toolInPlainWords(tool)}`,
    detail: tool,
    code: true,
  });
  const lines = [
    ...allowAdded.map((tool) => line("add", "Allowed", tool)),
    ...allowRemoved.map((tool) => line("del", "Allowed", tool)),
    ...blockAdded.map((tool) => line("add", "Blocked", tool)),
    ...blockRemoved.map((tool) => line("del", "Blocked", tool)),
  ];
  if (lines.length === 0) return null;
  const short =
    lines.length > 1
      ? `Tools: ${plural(lines.length, "change")}`
      : blockRemoved[0] !== undefined
        ? `Unblocked: ${toolInPlainWords(blockRemoved[0])}`
        : blockAdded[0] !== undefined
          ? `Blocked: ${toolInPlainWords(blockAdded[0])}`
          : allowAdded[0] !== undefined
            ? `Allowed: ${toolInPlainWords(allowAdded[0])}`
            : `No longer allowed: ${toolInPlainWords(allowRemoved[0]!)}`;
  return { part: "tools", short, lines };
}

function computerChange(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
): PartChange | null {
  const was = agentHasComputer(before);
  const now = agentHasComputer(after);
  if (was === now) return null;
  return {
    part: "computer",
    short: `Computer: turned ${now ? "on" : "off"}`,
    lines: [{ mark: now ? "add" : "del", text: "Give this agent a computer" }],
  };
}

function environmentChange(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
): PartChange | null {
  const was = before?.environmentRef;
  const now = after?.environmentRef;
  const set = (
    ref: ApiResourceReference | undefined,
  ): ref is ApiResourceReference =>
    ref !== undefined && (ref.id !== "" || ref.slug !== "");
  if (!set(was) && !set(now)) return null;
  if (set(was) && set(now) && keyOf(was) === keyOf(now)) return null;
  if (!set(now)) {
    return {
      part: "environment",
      short: "Environment: back to the standard sandbox",
      lines: [{ mark: "del", text: nameOf(was!, "environment") }],
    };
  }
  return {
    part: "environment",
    short: `Environment: ${nameOf(now, "environment")}`,
    lines: set(was)
      ? [
          {
            mark: "chg",
            text: nameOf(now, "environment"),
            detail: `was ${nameOf(was, "environment")}`,
          },
        ]
      : [{ mark: "add", text: nameOf(now, "environment") }],
  };
}

/** The run defaults as the part's read view labels them; an unset one is absent. */
function runWords(
  spec: AgentSpec | undefined,
  words: CompareWords,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const engine = agentHarnessOf(spec);
  if (engine !== undefined) out.set("Engine", HARNESS_META[engine].label);
  const config = spec?.runConfig;
  const model = config?.modelName.trim() ?? "";
  if (model !== "") {
    out.set("Model", words.model?.(model) ?? model);
    out.set(
      "Speed",
      config?.serviceTier === ServiceTier.FAST ? "Fast" : "Standard",
    );
    out.set(
      "Thinking",
      config?.thinkingMode === ThinkingMode.ENABLED ? "On" : "Off",
    );
  }
  if (config !== undefined && config.maxCostUsd > 0)
    out.set("Cost cap", `$${config.maxCostUsd.toFixed(2)} a message`);
  if (config !== undefined && config.maxToolRounds > 0)
    out.set("Tool rounds", `At most ${config.maxToolRounds} per message`);
  return out;
}

const RUN_LABELS = [
  "Engine",
  "Model",
  "Speed",
  "Thinking",
  "Cost cap",
  "Tool rounds",
];

function runChange(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
  words: CompareWords,
): PartChange | null {
  const was = runWords(before, words);
  const now = runWords(after, words);
  const keys = RUN_LABELS.filter((key) => was.get(key) !== now.get(key));
  if (keys.length === 0) return null;
  const value = (key: string): string => {
    const a = was.get(key);
    const b = now.get(key);
    if (a === undefined || b === undefined) return b ?? `${a!}, unset`;
    // Both are "a message": the change reads "$2.00 → $0.50".
    const unit = " a message";
    return a.endsWith(unit) && b.endsWith(unit)
      ? `${a.slice(0, -unit.length)} → ${b.slice(0, -unit.length)}`
      : `${a} → ${b}`;
  };
  const short =
    keys.length === 1
      ? `${keys[0]!}: ${value(keys[0]!)}`
      : keys.length === 2
        ? `Run defaults: ${keys.map((key) => `${key} ${value(key)}`).join(", ")}`
        : `Run defaults: ${keys.length} set or changed`;
  return {
    part: "run",
    short,
    lines: keys.map(
      (key): ChangeLine => ({
        mark:
          was.has(key) && now.has(key) ? "chg" : now.has(key) ? "add" : "del",
        text: key,
        detail: value(key),
      }),
    ),
  };
}

function varsChange(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
): PartChange | null {
  const was = Object.keys(before?.env ?? {});
  const now = Object.keys(after?.env ?? {});
  const added = now.filter((key) => !was.includes(key));
  const removed = was.filter((key) => !now.includes(key));
  if (added.length + removed.length === 0) return null;
  const said = [
    added.length > 0 ? `${added.join(", ")} added` : "",
    removed.length > 0 ? `${removed.join(", ")} removed` : "",
  ].filter((part) => part !== "");
  return {
    part: "vars",
    short: `Variables: ${said.join(", ")}`,
    lines: [
      ...added.map((text): ChangeLine => ({ mark: "add", text, code: true })),
      ...removed.map((text): ChangeLine => ({ mark: "del", text, code: true })),
    ],
  };
}

function hooksChange(
  before: AgentSpec | undefined,
  after: AgentSpec | undefined,
): PartChange | null {
  // A rule is the same between versions when it says the same and does
  // the same: a ready answer by its answer, saved as a decision or as the
  // older echo alike, so re-saving a rule unchanged shows no change.
  const sentences = (spec: AgentSpec | undefined) =>
    agentHookRules(spec?.hooks ?? []).map(
      (rule) =>
        `${hookRuleSentence(rule)}\u0000${rule.answer ? `${rule.answer.decision}\u0000${rule.answer.why}` : rule.command}`,
    );
  const was = sentences(before);
  const now = sentences(after);
  const added = now.filter((rule) => !was.includes(rule));
  const removed = was.filter((rule) => !now.includes(rule));
  if (added.length + removed.length === 0) return null;
  const text = (rule: string) => rule.split("\u0000")[0]!;
  const said = [
    added.length > 0 ? `${added.length} added` : "",
    removed.length > 0 ? `${removed.length} removed` : "",
  ].filter((part) => part !== "");
  return {
    part: "hooks",
    short: `${added.length + removed.length === 1 ? "Hook" : "Hooks"}: ${said.join(", ")}`,
    lines: [
      ...added.map((rule): ChangeLine => ({ mark: "add", text: text(rule) })),
      ...removed.map((rule): ChangeLine => ({ mark: "del", text: text(rule) })),
    ],
  };
}
