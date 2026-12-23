/**
 * The Hooks editor's model. Each case pins a way a saved rule could mean
 * something other than what the form said: a matcher that holds a server
 * pattern must be anchored so `Edit` never matches `NotebookEdit`; a ready
 * answer must print exactly the decision Claude Code reads, its reason
 * quoted safely for bash, and be read back as that answer; a match must
 * become one `Tool(what)` condition per tool name; a rule the form can't say
 * must stay as stored, and a condition it can't show stays while its tools
 * and match are left as they were; a rule
 * opened before the hooks were read again is found where it is now; and
 * changing one rule must send every other rule, handler fields included,
 * as stored.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { HookSourceSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import {
  HookFormat,
  HookGroupSchema,
} from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import {
  canMatch,
  choicesOf,
  draftOf,
  groupOf,
  locateRule,
  matcherOf,
  NEW_RULE,
  readyAnswerOf,
  readyCommand,
  ruleProblem,
  storedRules,
  withRule,
} from "../hook-model";

describe("matcherOf and choicesOf", () => {
  it("writes names as an exact list, any tool as empty", () => {
    expect(matcherOf([])).toBe("");
    expect(matcherOf([{ kind: "write" }, { kind: "command" }])).toBe(
      "Write|Edit|Bash",
    );
    expect(
      matcherOf([
        { kind: "server", segment: "ledger", action: "post_adjustment" },
      ]),
    ).toBe("mcp__ledger__post_adjustment");
  });

  it("anchors a list that holds a whole server, and leaves a lone server pattern bare", () => {
    expect(
      matcherOf([{ kind: "server", segment: "ledger", action: null }]),
    ).toBe("mcp__ledger__.*");
    expect(
      matcherOf([
        { kind: "write" },
        { kind: "server", segment: "ledger", action: null },
      ]),
    ).toBe("^(?:Write|Edit|mcp__ledger__.*)$");
  });

  it("reads back what it writes", () => {
    for (const choices of [
      [],
      [{ kind: "web" as const }],
      [
        { kind: "write" as const },
        {
          kind: "server" as const,
          segment: "plugin_audit_trail",
          action: null,
        },
      ],
      [{ kind: "server" as const, segment: "ledger", action: "list_entries" }],
    ]) {
      expect(choicesOf(matcherOf(choices))).toEqual(choices);
    }
    expect(choicesOf("*")).toEqual([]);
  });

  it("says it can't read a matcher the form wouldn't write", () => {
    expect(choicesOf("Notebook.*")).toBeNull();
    expect(choicesOf("Edit|mcp__ledger__.*")).toBeNull();
    expect(choicesOf("Write")).toBeNull();
    expect(choicesOf("Bash|mcp__ledger__.*")).toBeNull();
  });

  it("offers a match for one built-in kind only", () => {
    expect(canMatch([{ kind: "command" }])).toBe(true);
    expect(canMatch([{ kind: "command" }, { kind: "read" }])).toBe(false);
    expect(
      canMatch([{ kind: "server", segment: "ledger", action: null }]),
    ).toBe(false);
    expect(canMatch([])).toBe(false);
    expect(canMatch(null)).toBe(false);
  });
});

describe("ready answers", () => {
  it("prints the decision Claude Code reads, its reason quoted for bash, and reads it back", () => {
    const command = readyCommand("deny", "It's after the 5th.");
    expect(command).toBe(
      `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"It'\\''s after the 5th."}}'`,
    );
    expect(readyAnswerOf(command)).toEqual({
      decision: "deny",
      why: "It's after the 5th.",
    });
    expect(readyAnswerOf(readyCommand("allow", ""))).toEqual({
      decision: "allow",
      why: "",
    });
  });

  it("reads any other command as someone's own", () => {
    expect(readyAnswerOf("./deny-push.sh")).toBeNull();
    expect(readyAnswerOf(`echo '{"decision":"block"}'`)).toBeNull();
    expect(readyAnswerOf(`echo 'not json'`)).toBeNull();
    expect(
      readyAnswerOf(
        `echo '{"hookSpecificOutput":{"hookEventName":"PostToolUse","permissionDecision":"deny"}}'`,
      ),
    ).toBeNull();
    expect(readyAnswerOf(`echo 'null'`)).toBeNull();
    expect(readyAnswerOf(`echo '42'`)).toBeNull();
    expect(
      readyAnswerOf(
        `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"block"}}'`,
      ),
    ).toBeNull();
  });
});

describe("groupOf", () => {
  it("writes a ready answer before a command, matching what was typed", () => {
    const group = groupOf({
      ...NEW_RULE,
      match: "git push *",
      why: "Pushing code needs a person.",
    });
    expect(group.event).toBe("PreToolUse");
    expect(group.matcher).toBe("Bash");
    expect(group.handlers).toEqual([
      {
        command: readyCommand("ask", "Pushing code needs a person."),
        condition: "Bash(git push *)",
      },
    ]);
  });

  it("writes one condition per tool name, and a command of one's own with its timeout", () => {
    const group = groupOf({
      ...NEW_RULE,
      when: "after",
      tools: [{ kind: "write" }],
      match: "reports/summary.md",
      command: "./check.sh",
      timeout: "30",
    });
    expect(group.event).toBe("PostToolUse");
    expect(group.handlers).toEqual([
      {
        command: "./check.sh",
        timeoutSeconds: 30,
        condition: "Write(reports/summary.md)",
      },
      {
        command: "./check.sh",
        timeoutSeconds: 30,
        condition: "Edit(reports/summary.md)",
      },
    ]);
  });

  it("keeps a matcher the form couldn't read", () => {
    expect(
      groupOf({
        ...NEW_RULE,
        tools: null,
        rawMatcher: "Notebook.*",
        then: "deny",
      }).matcher,
    ).toBe("Notebook.*");
  });

  it("says what stops a save", () => {
    expect(ruleProblem({ ...NEW_RULE, then: "command" })).toBe(
      "Write the command it runs.",
    );
    // After a tool the rule always runs a command of one's own.
    expect(ruleProblem({ ...NEW_RULE, when: "after" })).toBe(
      "Write the command it runs.",
    );
    expect(
      ruleProblem({ ...NEW_RULE, then: "command", command: "x", timeout: "0" }),
    ).toBe("Give up after takes a whole number of seconds.");
    expect(ruleProblem(NEW_RULE)).toBeNull();
  });
});

const GROUPS = [
  create(HookGroupSchema, {
    event: "PreToolUse",
    matcher: "Bash",
    handlers: [
      {
        command: readyCommand("deny", "No pushes."),
        condition: "Bash(git push *)",
      },
    ],
  }),
  create(HookGroupSchema, {
    event: "PostToolUse",
    matcher: "Write|Edit",
    handlers: [
      { command: "./a.sh", timeoutSeconds: 10 },
      { command: "./b.sh" },
    ],
  }),
];
const HOOKS = [
  create(HookSourceSchema, {
    source: {
      case: "inline",
      value: { format: HookFormat.CLAUDE_CODE, groups: GROUPS },
    },
  }),
];

describe("stored rules", () => {
  it("reads a rule into the form, and one with several commands as removable only", () => {
    const rules = storedRules(HOOKS);
    expect(rules).toHaveLength(2);
    expect(rules[0]?.draft).toMatchObject({
      when: "before",
      tools: [{ kind: "command" }],
      match: "git push *",
      then: "deny",
      why: "No pushes.",
    });
    expect(rules[1]?.draft).toBeNull();
    expect(
      draftOf(
        create(HookGroupSchema, {
          event: "SessionStart",
          handlers: [{ command: "x" }],
        }),
      ),
    ).toBeNull();
    expect(
      draftOf(
        create(HookGroupSchema, {
          event: "PreToolUse",
          matcher: "Bash",
          handlers: [
            { command: "./check.sh", condition: "Bash(git push *)" },
            { command: "./check.sh", condition: "Bash(rm *)" },
          ],
        }),
      ),
    ).toBeNull();
  });

  it("keeps a stored rule's conditions while its tools and match are left as they were", () => {
    const opened = (matcher: string, ...conditions: string[]) => {
      const draft = draftOf(
        create(HookGroupSchema, {
          event: "PreToolUse",
          matcher,
          handlers: conditions.map((condition) => ({
            command: readyCommand("ask", ""),
            condition,
          })),
        }),
      );
      if (draft === null) throw new Error(`no draft for ${matcher}`);
      return draft;
    };
    const saved = (draft: ReturnType<typeof opened>) => {
      const group = groupOf({ ...draft, then: "allow" });
      return {
        matcher: group.matcher,
        conditions: (group.handlers ?? []).map((h) => h.condition ?? ""),
      };
    };
    // Several kinds, tools kept as written, a server, some of a kind's
    // names: the form can't write these conditions, so they are kept.
    for (const [matcher, condition] of [
      ["Bash|Read", "Bash(git status)"],
      ["Write", "Write(closed-months/**)"],
      ["mcp__ledger__post_adjustment", "mcp__ledger__post_adjustment(x)"],
      ["Write|Edit", "Edit(src/**)"],
    ] as const)
      expect(saved(opened(matcher, condition))).toEqual({
        matcher,
        conditions: [condition],
      });
    // Another match, or other tools, writes the rule from the form.
    const partial = opened("Write|Edit", "Edit(src/**)");
    expect(saved({ ...partial, match: "lib/**" })).toEqual({
      matcher: "Write|Edit",
      conditions: ["Write(lib/**)", "Edit(lib/**)"],
    });
    expect(saved({ ...partial, tools: [{ kind: "command" }] })).toEqual({
      matcher: "Bash",
      conditions: ["Bash(src/**)"],
    });
  });

  it("finds an opened rule where it is now, or says it is gone", () => {
    const [first, second] = GROUPS;
    const shifted = [
      create(HookSourceSchema, {
        source: {
          case: "inline",
          value: { format: HookFormat.CLAUDE_CODE, groups: [second!] },
        },
      }),
    ];
    expect(locateRule(HOOKS, second!, { source: 0, group: 1 })).toEqual({
      source: 0,
      group: 1,
    });
    expect(locateRule(shifted, second!, { source: 0, group: 1 })).toEqual({
      source: 0,
      group: 0,
    });
    expect(locateRule(shifted, first!, { source: 0, group: 0 })).toBeNull();
    expect(
      locateRule([create(HookSourceSchema, {}), ...shifted], second!, {
        source: 0,
        group: 0,
      }),
    ).toEqual({ source: 1, group: 0 });
  });

  it("replaces one rule and sends the other as stored", () => {
    const next = withRule(HOOKS, { source: 0, group: 0 }, groupOf(NEW_RULE));
    expect(next[0]?.inline?.groups?.[0]?.handlers?.[0]?.command).toBe(
      readyCommand("ask", ""),
    );
    expect(next[0]?.inline?.groups?.[1]).toEqual({
      event: "PostToolUse",
      matcher: "Write|Edit",
      handlers: [
        { command: "./a.sh", timeoutSeconds: 10 },
        { command: "./b.sh" },
      ],
    });
  });

  it("removes a rule, and a source left empty with it", () => {
    expect(
      withRule(HOOKS, { source: 0, group: 1 }, null)[0]?.inline?.groups,
    ).toHaveLength(1);
    const one = withRule(HOOKS, { source: 0, group: 1 }, null);
    const lone = [
      create(HookSourceSchema, {
        source: {
          case: "inline",
          value: { format: HookFormat.CLAUDE_CODE, groups: [GROUPS[0]!] },
        },
      }),
    ];
    expect(withRule(lone, { source: 0, group: 0 }, null)).toEqual([]);
    expect(
      withRule([create(HookSourceSchema, {}), ...lone], null, null),
    ).toEqual(withRule(lone, null, null));
    expect(one).toHaveLength(1);
  });

  it("adds a rule after the rest, or in a new source", () => {
    expect(
      withRule(HOOKS, null, groupOf(NEW_RULE))[0]?.inline?.groups,
    ).toHaveLength(3);
    expect(withRule([], null, groupOf(NEW_RULE))).toEqual([
      {
        inline: { format: HookFormat.CLAUDE_CODE, groups: [groupOf(NEW_RULE)] },
      },
    ]);
  });
});
