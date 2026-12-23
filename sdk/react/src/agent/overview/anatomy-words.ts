// The words of an agent's overview, drawn as its anatomy: six groups, each
// part's label, what an empty part says to its owner and to a reader, the
// one line a reader's empty parts fold into, the index's value for each
// group, and plain words for the tools an agent is limited to and the rules
// that watch it. Pure, so the page and its tests read the same sentences.
// The words are the approved design's (the "Agents" drawing's overview);
// a change here is a change to what the page says.

import { hookEventLabel } from "@stigmer/client";

/** The parts of an agent's anatomy, each drawn as one row of its group. */
export type AnatomyPart =
  | "instructions"
  | "skills"
  | "plugins"
  | "servers"
  | "subagents"
  | "tools"
  | "computer"
  | "environment"
  | "run"
  | "vars"
  | "hooks";

/** The six groups of an agent's anatomy. */
export type AnatomyGroupId =
  | "told"
  | "knows"
  | "uses"
  | "works"
  | "needs"
  | "checks";

/** One group: its index word, its title, what it is for, and its parts in order. */
export interface AnatomyGroup {
  readonly id: AnatomyGroupId;
  /** The index cell's word. */
  readonly short: string;
  readonly name: string;
  readonly purpose: string;
  readonly parts: readonly AnatomyPart[];
}

/** The six groups, in the page's order. */
export const ANATOMY_GROUPS: readonly AnatomyGroup[] = [
  {
    id: "told",
    short: "Told",
    name: "What it's told",
    purpose: "The words it works from.",
    parts: ["instructions"],
  },
  {
    id: "knows",
    short: "Knows",
    name: "What it knows",
    purpose: "Know-how it reads when a task calls for it.",
    parts: ["skills"],
  },
  {
    id: "uses",
    short: "Can use",
    name: "What it can use",
    purpose: "Packages, servers, other agents and tools it may call.",
    parts: ["plugins", "servers", "subagents", "tools"],
  },
  {
    id: "works",
    short: "Works",
    name: "Where it works",
    purpose:
      "The machine, the sandbox and the model a conversation starts with.",
    parts: ["computer", "environment", "run"],
  },
  {
    id: "needs",
    short: "Needs",
    name: "What it needs from you",
    purpose: "Keys and settings a run must find before it starts.",
    parts: ["vars"],
  },
  {
    id: "checks",
    short: "Watched by",
    name: "What watches it work",
    purpose: "Your rules and commands, before and after it uses a tool.",
    parts: ["hooks"],
  },
];

/** Each part's label, as its row and every comparison of two versions name it. */
export const PART_LABELS: Readonly<Record<AnatomyPart, string>> = {
  instructions: "Instructions",
  skills: "Skills",
  plugins: "Plugins",
  servers: "MCP servers",
  subagents: "Subagents",
  tools: "Tools",
  computer: "Computer",
  environment: "Environment",
  run: "Run defaults",
  vars: "Variables",
  hooks: "Hooks",
};

/** What an empty part says, and the word a reader's fold names it by. */
export interface EmptyPartWords {
  /** To its owner, beside the part's Add. */
  readonly owner: string;
  /** The owner's Add. */
  readonly add: string;
  /** To a reader. */
  readonly reader: string;
  /** Its name in a reader's "Not used: …" line. */
  readonly foldWord: string;
}

/** Whether the agent has a computer: the environment's words depend on it. */
export interface EmptyWordsContext {
  readonly computer: boolean;
}

/** What each part that can be empty says when it is. Instructions and Computer are never empty. */
export function emptyPartWords(
  part: Exclude<AnatomyPart, "instructions" | "computer">,
  context: EmptyWordsContext,
): EmptyPartWords {
  switch (part) {
    case "skills":
      return {
        owner:
          "No skills yet. A skill is know-how in a SKILL.md, such as your chart of accounts, that it reads when a task calls for it.",
        add: "Add a skill",
        reader: "No skills: it works from its instructions alone.",
        foldWord: "skills",
      };
    case "plugins":
      return {
        owner:
          "No plugins. A plugin brings skills, MCP servers, hooks and agents in one package, such as a Claude Code plugin your team already uses.",
        add: "Add a plugin",
        reader: "No plugins.",
        foldWord: "plugins",
      };
    case "servers":
      return {
        owner:
          "No MCP servers. Every conversation with this agent dials the servers listed here, beside its plugins' servers.",
        add: "Add a server",
        reader: "No MCP servers of its own.",
        foldWord: "MCP servers",
      };
    case "subagents":
      return {
        owner:
          "No subagents. An agent hands work to the saved agents listed here.",
        add: "Add a subagent",
        reader: "Hands no work to other agents.",
        foldWord: "subagents",
      };
    case "tools":
      return {
        owner:
          "It can use every tool it has. Turn off any it must never use, such as running commands.",
        add: "Choose tools",
        reader: "It can use every tool it has.",
        foldWord: "every tool on",
      };
    case "environment":
      return {
        owner: context.computer
          ? "None: it runs in the standard sandbox. Pick an Environment to fix what is installed and the hosts it may reach."
          : "Applies once it has a computer. Then, pick an Environment to fix what is installed and the hosts it may reach.",
        add: "Choose one",
        reader: context.computer
          ? "Runs in the standard sandbox."
          : "No computer, so no environment.",
        foldWord: "environment",
      };
    case "run":
      return {
        owner:
          "The conversation's choices: whoever starts one picks the engine and model. Set them here to fix them for every conversation, with a cost cap.",
        add: "Set defaults",
        reader: "Uses the engine and model each conversation picks.",
        foldWord: "run defaults",
      };
    case "vars":
      return {
        owner:
          "Nothing to fill in. When it needs a key or a setting, name it here: a secret is found in a vault when a run starts, never kept on the agent.",
        add: "Add a variable",
        reader: "Needs nothing from you to run.",
        foldWord: "variables",
      };
    case "hooks":
      return {
        owner:
          "No rules. A rule can stop a step, ask a person first, or run a command of yours, such as asking before it pushes code or checking each file it writes.",
        add: "Add a rule",
        reader: "No rules watch its steps.",
        foldWord: "hooks",
      };
  }
}

/** The parts that can be empty. */
export type EmptiablePart = Exclude<AnatomyPart, "instructions" | "computer">;

/**
 * The one line a reader's empty parts of a group fold into: up to two, each
 * part's own sentence; more, "Not used: …" naming them, tools last as
 * "every tool on".
 */
export function foldLine(
  folded: readonly EmptiablePart[],
  context: EmptyWordsContext,
): string {
  if (folded.length <= 2)
    return folded.map((part) => emptyPartWords(part, context).reader).join(" ");
  const named = folded
    .filter((part) => part !== "tools")
    .map((part) => emptyPartWords(part, context).foldWord);
  return `Not used: ${named.join(", ")}${folded.includes("tools") ? "; every tool on" : ""}.`;
}

/** "1 skill", "3 skills". */
export function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** What the index reads for each group, counted from what the page holds. */
export interface AnatomyCounts {
  readonly skills: number;
  readonly plugins: number;
  readonly servers: number;
  readonly subagents: number;
  readonly toolLimits: boolean;
  /** The run defaults' model, in words, when the agent fixes one. */
  readonly model: string | undefined;
  /** Whether the agent fixes any run default. */
  readonly runDefaults: boolean;
  readonly computer: boolean;
  readonly secrets: number;
  readonly settings: number;
  readonly hooks: number;
}

/** A group's index value, and whether it reads as empty (muted). */
export function indexValue(
  group: AnatomyGroupId,
  counts: AnatomyCounts,
): { readonly value: string; readonly empty: boolean } {
  switch (group) {
    case "told":
      return { value: "Its instructions", empty: false };
    case "knows":
      return counts.skills > 0
        ? { value: plural(counts.skills, "skill"), empty: false }
        : { value: "No skills yet", empty: true };
    case "uses": {
      const parts = [
        counts.plugins > 0 ? plural(counts.plugins, "plugin") : "",
        counts.servers > 0 ? plural(counts.servers, "server") : "",
        counts.subagents > 0 ? plural(counts.subagents, "agent") : "",
      ].filter((part) => part !== "");
      if (parts.length > 0) return { value: parts.join(" · "), empty: false };
      return counts.toolLimits
        ? { value: "Tool limits only", empty: false }
        : { value: "Nothing added", empty: true };
    }
    case "works":
      if (counts.model !== undefined)
        return {
          value: `${counts.model.replace(/^Claude /, "")}${counts.computer ? " · computer" : ""}`,
          empty: false,
        };
      if (counts.computer)
        return { value: "Conversation's model · computer", empty: false };
      return { value: "No computer", empty: true };
    case "needs": {
      if (counts.secrets + counts.settings === 0)
        return { value: "Nothing", empty: true };
      const parts = [
        counts.secrets > 0 ? plural(counts.secrets, "secret") : "",
        counts.settings > 0 ? plural(counts.settings, "setting") : "",
      ];
      return {
        value: parts.filter((part) => part !== "").join(" · "),
        empty: false,
      };
    }
    case "checks":
      return counts.hooks > 0
        ? { value: plural(counts.hooks, "hook"), empty: false }
        : { value: "No hooks", empty: true };
  }
}

/** Claude Code's built-in tools, in plain words. */
const TOOL_WORDS: Readonly<Record<string, string>> = {
  Read: "Read files",
  Grep: "Search inside files",
  Glob: "Find files by name",
  Edit: "Change files",
  Write: "Write new files",
  Bash: "Run commands",
  WebFetch: "Open web pages",
  WebSearch: "Search the web",
};

/**
 * A tool list entry in plain words, shown beside its exact name: a built-in
 * tool by what it does, an MCP server's tool by server and action, a
 * plugin's server as "Every erp action (from ledger-tools)", a pattern as
 * "Run commands matching git push *".
 */
export function toolInPlainWords(entry: string): string {
  const pluginServer = /^mcp__plugin_(.+)_([a-z0-9-]+)$/.exec(entry);
  if (pluginServer)
    return `Every ${pluginServer[2]} action (from ${pluginServer[1]})`;
  const server = /^mcp__([a-z0-9-]+)__(.*)$/.exec(entry);
  if (server) {
    const [, name, action] = server as unknown as [string, string, string];
    if (action === "*" || action === ".*") return `Every ${name} action`;
    if (action.endsWith("*"))
      return `${name} actions starting ${action.replace(/\*$/, "")}`;
    return `${name}: ${action}`;
  }
  const pattern = /^([A-Za-z]+)\((.+)\)$/.exec(entry);
  if (pattern) {
    const [, tool, rule] = pattern as unknown as [string, string, string];
    return `${TOOL_WORDS[tool] ?? tool} matching ${rule}`;
  }
  return TOOL_WORDS[entry] ?? entry;
}

/** The tool a rule watches, as its sentence says it: "it writes a new file", "it calls ledger: propose_adjustment". */
function hookToolInWords(tool: string): string {
  const server = /^mcp__([a-z0-9-]+)__(.*)$/.exec(tool);
  if (server) return `it calls ${server[1]}: ${server[2]}`;
  const own: Readonly<Record<string, string>> = {
    Write: "it writes a new file",
    Edit: "it writes or changes a file",
    Bash: "it runs a command",
  };
  return own[tool] ?? toolInPlainWords(tool);
}

/** One rule an agent's own hooks set, as the page reads it. */
export interface HookRule {
  /** The hook event: PreToolUse, PostToolUse, or another of Claude Code's. */
  readonly event: string;
  /** The group's matcher: a tool name, `a|b`, or empty for any tool. */
  readonly matcher: string;
  /** The handler's `if` condition, such as `Write(closed-months/**)`, when set. */
  readonly condition: string;
}

/**
 * A rule's sentence, up to its colon: "Before it writes a new file, matching
 * closed-months/**". A tool event names its tool (any tool when the matcher
 * is empty or `*`); what the condition's parentheses hold is what it
 * matches. Any other event says its own words.
 */
export function hookRuleInWords(rule: HookRule): string {
  const when =
    rule.event === "PreToolUse"
      ? "Before"
      : rule.event === "PostToolUse"
        ? "After"
        : null;
  if (when === null) return hookEventLabel(rule.event) ?? rule.event;
  const tools =
    rule.matcher === "" || rule.matcher === "*"
      ? ["it uses any tool"]
      : rule.matcher.split("|").map((tool) => hookToolInWords(tool.trim()));
  const match = /^[A-Za-z_]+\((.+)\)$/.exec(rule.condition);
  return `${when} ${tools.join(" or ")}${match ? `, matching ${match[1]}` : ""}`;
}

/** The kinds of part a row can say is gone or out of view. */
export type PartKind = "skill" | "plugin" | "agent";

/** A part deleted since it was listed: its row's name and line. */
export function goneWords(
  kind: PartKind,
  fromOtherOrg: boolean,
): { readonly name: string; readonly line: string } {
  const name = `deleted ${kind}`;
  if (kind === "plugin" && fromOtherOrg)
    return {
      name,
      line: "Listed from another organization, which deleted it. Conversations run without it.",
    };
  return {
    name,
    line: "Deleted since it was added. Conversations run without it.",
  };
}

/** Who can see a resource, widest last; 0 when not known. */
export type VisibilityRank = 0 | 1 | 3 | 4;

/**
 * Words for a part the viewer can't see: its read answered not found, which
 * is also the answer for one it may not see. A skill is left out of the
 * conversations; any other part makes them fail when they reach it.
 */
export function hiddenWords(kind: PartKind): {
  readonly lead: string;
  readonly line: string;
} {
  return kind === "skill"
    ? {
        lead: "Your conversations run without it.",
        line: "Ask its owner to share it.",
      }
    : {
        lead: "Conversations you start fail when they reach it.",
        line: "Ask its owner to share it, or ask this agent's owner to remove it.",
      };
}

/**
 * Words for a part seen by fewer people than the agent is, said to whoever
 * may edit the agent: some people's conversations run without it, or fail.
 * `part` and `agent` are visibility ranks (private 1, organization 3, child
 * organizations 4).
 */
export function narrowerWords(
  kind: PartKind,
  part: 1 | 3,
  agent: 3 | 4,
): { readonly lead: string; readonly line: string } {
  const lead =
    kind === "skill"
      ? "Some people's conversations run without it."
      : "Fails for some people.";
  const who =
    part === 1 ? "Private to you" : "Visible to your organization only";
  const reach =
    agent === 3
      ? "visible to your organization"
      : "visible to your organization's child organizations";
  const members = part === 1 ? "members it isn't shared with" : "their members";
  const then =
    kind === "skill"
      ? "run it without this skill"
      : "have their conversations fail when they reach it";
  return {
    lead,
    line: `${who}, but this agent is ${reach}: ${members} ${then}.`,
  };
}

/** Whether a part seen at `part` reaches fewer people than an agent seen at `agent`. */
export function isNarrower(
  part: VisibilityRank,
  agent: VisibilityRank,
): part is 1 | 3 {
  return part !== 0 && agent !== 0 && part < agent;
}

/** The index's alert under "Can use": how many of its parts fail, for some people (an editor) or for you. */
export function failingWords(n: number, editor: boolean): string {
  return `${n} fail${n === 1 ? "s" : ""} for ${editor ? "some people" : "you"}`;
}
