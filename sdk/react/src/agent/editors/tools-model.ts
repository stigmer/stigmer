/**
 * The tools editor's model, pure: the agent's two stored lists read as one
 * On or Off per tool, and written back as one list.
 *
 * Reading follows the runner (`backend/services/runner/src/shared/tool-lists.ts`):
 * `disallowed_tools` first, then `tools` over what is left, an empty `tools`
 * meaning every tool; an entry's `(…)` specifier governs the whole tool, so
 * `Bash(git push *)` reads as Run commands, off. An MCP entry names a whole
 * server (`mcp__<server>`), one of its actions (`mcp__<server>__<action>`),
 * or every server (`mcp__*`); a plugin's server is named
 * `plugin_<plugin>_<server>` (`toolServerSegment`).
 *
 * Writing asks one question, what a new tool does: on, so the editor writes
 * `disallowed_tools` with what is off; off until someone turns it on, so it
 * writes `tools` with what is on. Each action of a server that answered is
 * written by name, so a new action follows the question too; a server that
 * hasn't answered keeps its stored entries until its one switch is touched.
 * A built-in left as it was, with the question unchanged, keeps its stored
 * entries in the list the editor writes exactly, so a specifier the runner
 * reads more finely (`Agent(researcher)` in `tools`, only that subagent
 * type) is never widened to the whole tool.
 * An entry the editor doesn't show (`Skill`, a server the agent no longer
 * has, a name no engine knows) stays in the list it was in. The shell never
 * goes into `tools` on an agent with no computer, which the server refuses.
 *
 * Pinned by `__tests__/tools-model.test.ts`.
 */

import { builtinToolOf, type ClaudeTool } from "@stigmer/tool-vocabulary";

/** The built-in tools the editor shows, in its groups, each in plain words. */
export const TOOL_GROUPS: readonly {
  readonly group: string;
  readonly tools: readonly (readonly [ClaudeTool, string])[];
}[] = [
  {
    group: "Files",
    tools: [
      ["Read", "Read files"],
      ["Grep", "Search inside files"],
      ["Glob", "Find files by name"],
      ["Edit", "Change files"],
      ["Write", "Write new files"],
      ["NotebookEdit", "Change notebooks"],
    ],
  },
  { group: "Commands", tools: [["Bash", "Run commands"]] },
  {
    group: "The web",
    tools: [
      ["WebFetch", "Open web pages"],
      ["WebSearch", "Search the web"],
    ],
  },
  {
    group: "Planning and subagents",
    tools: [
      ["TodoWrite", "Keep a to-do list"],
      ["Agent", "Hand work to its subagents"],
    ],
  },
];

const SHOWN: ReadonlySet<ClaudeTool> = new Set(
  TOOL_GROUPS.flatMap(({ tools }) => tools.map(([tool]) => tool)),
);

/** One MCP server the agent can use: its own, or one a plugin brings. */
export interface ToolServer {
  /** The server part of its tools' names: its name, or `plugin_<plugin>_<server>`. */
  readonly segment: string;
  /** Its actions as it listed them, or `null` until it answers. */
  readonly actions: readonly string[] | null;
}

/** What the editor shows: each tool On or Off, and the question. */
export interface ToolsDraft {
  /** `on`: a new tool is on (writes `disallowed_tools`); `off`: it waits (writes `tools`). */
  readonly newTools: "on" | "off";
  readonly builtin: Readonly<Partial<Record<ClaudeTool, boolean>>>;
  /** `segment` → action → on, for a server that answered. */
  readonly actions: Readonly<Record<string, Readonly<Record<string, boolean>>>>;
  /** `segment` → on, for a server that hasn't answered and whose switch was touched. */
  readonly wholeServers: Readonly<Record<string, boolean>>;
}

/** The stored lists. */
export interface ToolLists {
  readonly tools: readonly string[];
  readonly disallowedTools: readonly string[];
}

type Subject =
  | { readonly kind: "builtin"; readonly tool: ClaudeTool }
  | {
      readonly kind: "mcp";
      readonly server: string;
      readonly action: string | null;
    };

/** Whether a stored entry speaks to `subject`, by the runner's rule. */
function matches(entry: string, subject: Subject): boolean {
  if (entry.startsWith("mcp__")) {
    if (subject.kind !== "mcp") return false;
    const rest = entry.slice(5);
    if (rest === "*") return true;
    const sep = rest.indexOf("__");
    const server = sep === -1 ? rest : rest.slice(0, sep);
    const action = sep === -1 ? null : rest.slice(sep + 2);
    if (server !== subject.server) return false;
    // A tool-level entry never speaks for the whole server.
    return action === null || action === "*" || action === subject.action;
  }
  return subject.kind === "builtin" && builtinToolOf(entry) === subject.tool;
}

/** Whether the stored lists leave `subject` on. */
function storedOn(lists: ToolLists, subject: Subject): boolean {
  if (lists.disallowedTools.some((entry) => matches(entry, subject)))
    return false;
  return (
    lists.tools.length === 0 ||
    lists.tools.some((entry) => matches(entry, subject))
  );
}

/** Whether the agent was written with both lists: the editor says saving writes one. */
export function hasBothLists(lists: ToolLists): boolean {
  return lists.tools.length > 0 && lists.disallowedTools.length > 0;
}

/** The draft the stored lists read as, for these servers. */
export function readTools(
  lists: ToolLists,
  servers: readonly ToolServer[],
): ToolsDraft {
  const builtin: Partial<Record<ClaudeTool, boolean>> = {};
  for (const tool of SHOWN)
    builtin[tool] = storedOn(lists, { kind: "builtin", tool });
  const actions: Record<string, Record<string, boolean>> = {};
  for (const server of servers) {
    if (server.actions === null) continue;
    actions[server.segment] = Object.fromEntries(
      server.actions.map((action) => [
        action,
        storedOn(lists, { kind: "mcp", server: server.segment, action }),
      ]),
    );
  }
  return {
    newTools: lists.tools.length > 0 ? "off" : "on",
    builtin,
    actions,
    wholeServers: {},
  };
}

/** Whether a server that hasn't answered reads as on: nothing turns it off, and an only-these list names it. */
export function serverOn(lists: ToolLists, segment: string): boolean {
  if (
    lists.disallowedTools.some((entry) =>
      matches(entry, { kind: "mcp", server: segment, action: null }),
    )
  )
    return false;
  return (
    lists.tools.length === 0 ||
    lists.tools.some(
      (entry) =>
        entry === "mcp__*" ||
        entry === `mcp__${segment}` ||
        entry.startsWith(`mcp__${segment}__`),
    )
  );
}

/** The server segment a stored MCP entry names, or `null` for a built-in (`mcp__*` is the caller's to read first). */
function segmentOf(entry: string): string | null {
  if (!entry.startsWith("mcp__")) return null;
  const rest = entry.slice(5);
  const sep = rest.indexOf("__");
  return sep === -1 ? rest : rest.slice(0, sep);
}

/** The two lists the draft writes. */
export function writeTools(
  draft: ToolsDraft,
  stored: ToolLists,
  servers: readonly ToolServer[],
  computer: boolean,
): ToolLists {
  const onAgent = new Set(servers.map((server) => server.segment));
  const answered = new Set(Object.keys(draft.actions));
  const touched = new Set(Object.keys(draft.wholeServers));
  const modeChanged =
    draft.newTools !== (stored.tools.length > 0 ? "off" : "on");
  const star = [...stored.tools, ...stored.disallowedTools].includes("mcp__*");
  // A server that hasn't answered keeps its stored entries exactly, while
  // nothing about it or the question changed; otherwise it is written whole.
  const keptExactly = (segment: string): boolean =>
    !answered.has(segment) && !touched.has(segment) && !modeChanged && !star;
  // A built-in left as it was, in the state the written list records (on
  // in `tools`, off in `disallowed_tools`), keeps its entries there.
  const wanted = draft.newTools === "off";
  const builtinKept = (tool: ClaudeTool): boolean => {
    const now = draft.builtin[tool] ?? true;
    return (
      !modeChanged &&
      now === wanted &&
      now === storedOn(stored, { kind: "builtin", tool })
    );
  };
  // What the editor rewrites: the shown built-ins, `mcp__*`, and the entries
  // of every server on the agent not kept exactly. Everything else is kept.
  const rewritten = (entry: string, inWritten: boolean): boolean => {
    const tool = builtinToolOf(entry);
    if (tool !== undefined)
      return SHOWN.has(tool) && !(inWritten && builtinKept(tool));
    if (entry === "mcp__*") return servers.length > 0;
    const segment = segmentOf(entry);
    return segment !== null && onAgent.has(segment) && !keptExactly(segment);
  };
  const isShell = (entry: string): boolean => builtinToolOf(entry) === "Bash";
  // Without a computer the shell is off whatever the lists say: a "never"
  // entry for it is kept, and it is never listed among "only these".
  const keptTools = stored.tools.filter(
    (entry) => !rewritten(entry, wanted) && !(isShell(entry) && !computer),
  );
  const keptNever = stored.disallowedTools.filter(
    (entry) => !rewritten(entry, !wanted) || (isShell(entry) && !computer),
  );

  const written: string[] = [];
  for (const { tools } of TOOL_GROUPS) {
    for (const [tool] of tools) {
      if (tool === "Bash" && !computer) continue;
      if (builtinKept(tool)) continue;
      if ((draft.builtin[tool] ?? true) === wanted) written.push(tool);
    }
  }
  for (const server of servers) {
    const acts = draft.actions[server.segment];
    if (acts !== undefined) {
      for (const [action, on] of Object.entries(acts))
        if (on === wanted) written.push(`mcp__${server.segment}__${action}`);
    } else if (!keptExactly(server.segment)) {
      const on = touched.has(server.segment)
        ? draft.wholeServers[server.segment]
        : serverOn(stored, server.segment);
      if (on === wanted) written.push(`mcp__${server.segment}`);
    }
  }
  return wanted
    ? { tools: [...keptTools, ...written], disallowedTools: keptNever }
    : { tools: keptTools, disallowedTools: [...keptNever, ...written] };
}
