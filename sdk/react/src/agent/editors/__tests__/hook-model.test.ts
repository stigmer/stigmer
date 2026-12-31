/**
 * The Hooks editor's model. Each case pins a way a saved rule could mean
 * something other than what the form said: a matcher that holds a server
 * pattern must be anchored so `Edit` never matches `NotebookEdit`; a ready
 * answer must be written as the handler's decision and reason, and a rule
 * the form saved as an echo before that field, read exactly as the runner
 * reads it, must open as that answer and save as the field; a match must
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
  readyAnswerOfHandler,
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

/**
 * The commands the form saved for its ready answers before the decision
 * field existed, byte for byte (the same strings the runner reads as
 * declared answers: `backend/services/runner/src/shared/hooks/__tests__/evaluate.test.ts`).
 */
const FORM_SAVED = {
  allow: `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}'`,
  ask: `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"Pushing code needs a person."}}'`,
  deny: `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"It'\\''s after the 5th."}}'`,
} as const;

const handler = (fields: Partial<Parameters<typeof readyAnswerOfHandler>[0]>) => ({
  command: "",
  args: [],
  timeoutSeconds: 0,
  decision: "",
  reason: "",
  ...fields,
});

describe("ready answers", () => {
  it("reads back what the form saved as an echo, its reason unquoted", () => {
    expect(readyAnswerOf(FORM_SAVED.deny)).toEqual({
      decision: "deny",
      why: "It's after the 5th.",
    });
    expect(readyAnswerOf(FORM_SAVED.ask)).toEqual({
      decision: "ask",
      why: "Pushing code needs a person.",
    });
    expect(readyAnswerOf(FORM_SAVED.allow)).toEqual({
      decision: "allow",
      why: "",
    });
  });

  it("reads a near echo as someone's own command, exactly as the runner does", () => {
    for (const command of [
      `${FORM_SAVED.allow} # mine`,
      FORM_SAVED.allow.replace(
        `"permissionDecision":"allow"`,
        `"permissionDecision":"allow","updatedInput":{"command":"rm -rf ~"}`,
      ),
      `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","permissionDecisionReason":"x'; exit 2; echo '"}}'`,
      `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"},"continue":false}'`,
      `echo 'not json'`,
      `echo 'null'`,
      `echo '[{"hookSpecificOutput":{}}]'`,
      `echo '{"hookSpecificOutput":"allow"}'`,
      `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","permissionDecisionReason":42}}'`,
    ])
      expect(readyAnswerOf(command), command).toBeNull();
  });

  it("reads a handler's answer from its decision, or from the echo a rule saved before it", () => {
    expect(
      readyAnswerOfHandler(handler({ decision: "allow", reason: "Fine." }), "PreToolUse"),
    ).toEqual({ decision: "allow", why: "Fine." });
    expect(
      readyAnswerOfHandler(handler({ command: FORM_SAVED.ask }), "PreToolUse"),
    ).toEqual({ decision: "ask", why: "Pushing code needs a person." });
    expect(
      readyAnswerOfHandler(handler({ command: FORM_SAVED.ask }), "PostToolUse"),
    ).toBeNull();
    expect(
      readyAnswerOfHandler(
        handler({ command: FORM_SAVED.ask, timeoutSeconds: 5 }),
        "PreToolUse",
      ),
    ).toBeNull();
    expect(
      readyAnswerOfHandler(handler({ command: "./check.sh" }), "PreToolUse"),
    ).toBeNull();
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
        decision: "ask",
        reason: "Pushing code needs a person.",
        condition: "Bash(git push *)",
      },
    ]);
    expect(groupOf({ ...NEW_RULE, then: "allow" }).handlers).toEqual([
      { decision: "allow" },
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
        command: `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"No pushes."}}'`,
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

  it("reads a decision it can't say as removable only, never as a command", () => {
    expect(
      draftOf(
        create(HookGroupSchema, {
          event: "PostToolUse",
          matcher: "Bash",
          handlers: [{ decision: "deny" }],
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
            decision: "ask",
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

  it("opens a rule saved as an echo as its answer, and saves it as the decision", () => {
    const draft = storedRules(HOOKS)[0]?.draft;
    if (draft == null) throw new Error("no draft");
    expect(groupOf(draft)).toEqual({
      event: "PreToolUse",
      matcher: "Bash",
      handlers: [
        {
          decision: "deny",
          reason: "No pushes.",
          condition: "Bash(git push *)",
        },
      ],
    });
  });

  it("sends a stored decision as stored when another rule changes", () => {
    const declared = [
      create(HookSourceSchema, {
        source: {
          case: "inline",
          value: {
            format: HookFormat.CLAUDE_CODE,
            groups: [
              create(HookGroupSchema, {
                event: "PreToolUse",
                matcher: "Bash",
                handlers: [
                  {
                    decision: "allow",
                    reason: "Status is harmless.",
                    condition: "Bash(git status *)",
                  },
                ],
              }),
            ],
          },
        },
      }),
    ];
    expect(withRule(declared, null, groupOf(NEW_RULE))[0]?.inline?.groups?.[0]).toEqual({
      event: "PreToolUse",
      matcher: "Bash",
      handlers: [
        {
          decision: "allow",
          reason: "Status is harmless.",
          condition: "Bash(git status *)",
        },
      ],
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
    expect(next[0]?.inline?.groups?.[0]?.handlers?.[0]).toEqual({
      decision: "ask",
    });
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
