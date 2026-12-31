// Pins the one comparison of two agent versions (agent-spec-diff.ts): each
// part's rows and short sentence in the drawing's words, the overview's
// order, a row's summary of its first three changes, the unchanged parts'
// line, and the deleted parts a Go back leaves out.

import { describe, expect, it } from "vitest";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  AgentSpecSchema,
  type AgentSpec,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import {
  ServiceTier,
  ThinkingMode,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import {
  Computer,
  Harness,
} from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import {
  changeSummary,
  compareAgentSpecs,
  deletedParts,
  instructionsDiff,
  unchangedParts,
  withoutDeleted,
} from "../agent-spec-diff";

const INSTRUCTIONS =
  "Review the ledger.\nFlag variances over 5%.\nWrite a summary.";

function spec(init: MessageInitShape<typeof AgentSpecSchema> = {}): AgentSpec {
  return create(AgentSpecSchema, {
    instructions: INSTRUCTIONS,
    computer: Computer.REQUIRED,
    ...init,
  });
}

const ref = (slug: string, id = `id-${slug}`, version = "") => ({
  org: "org_acme",
  slug,
  id,
  version,
});
const gone = (id: string) => ({ org: "org_acme", slug: "", id, version: "" });

describe("compareAgentSpecs", () => {
  it("answers nothing for two equal definitions, and a row's words say so", () => {
    expect(compareAgentSpecs(spec(), spec())).toEqual([]);
    expect(changeSummary([])).toBe("Nothing in its definition changed.");
  });

  it("counts the instructions' changed, added and removed lines, blank lines aside", () => {
    const short = (after: string) =>
      compareAgentSpecs(spec(), spec({ instructions: after }))[0]?.short;
    expect(
      short("Review the ledger.\nFlag variances over 10%.\nWrite a summary."),
    ).toBe("Instructions: 1 line changed");
    expect(short(`${INSTRUCTIONS}\nCite each entry.\nSign it.`)).toBe(
      "Instructions: 2 lines added",
    );
    expect(short("Review the ledger.")).toBe("Instructions: 2 lines removed");
    expect(short("Review the books.\nFlag variances over 5%.")).toBe(
      "Instructions: 1 line changed, 1 removed",
    );
    expect(
      short(
        "Review the books.\nFlag variances over 5%.\nWrite a summary.\nSign it.",
      ),
    ).toBe("Instructions: 1 line changed, 1 added");
    expect(short(`${INSTRUCTIONS}\n\n`)).toBe("Instructions: spacing changed");
  });

  it("names skills and plugins added and removed, a deleted one as the overview's row does", () => {
    const [skills] = compareAgentSpecs(
      spec({ skillRefs: [ref("old")] }),
      spec({ skillRefs: [ref("new")] }),
    );
    expect(skills).toEqual({
      part: "skills",
      short: "Skills: 1 added, 1 removed",
      lines: [
        { mark: "add", text: "new" },
        { mark: "del", text: "old" },
      ],
    });
    expect(
      compareAgentSpecs(spec(), spec({ skillRefs: [ref("a"), ref("b")] }))[0]
        ?.short,
    ).toBe("Skills added: a, b");
    expect(
      compareAgentSpecs(spec({ skillRefs: [gone("skl_1")] }), spec())[0]?.short,
    ).toBe("Skill removed: deleted skill");
    expect(
      compareAgentSpecs(spec(), spec({ plugins: [ref("ledger-tools")] }))[0]
        ?.short,
    ).toBe("Plugin added: ledger-tools");
    // A rename is no change: the reference keeps its id.
    expect(
      compareAgentSpecs(
        spec({ skillRefs: [ref("a", "skl_1")] }),
        spec({ skillRefs: [ref("b", "skl_1")] }),
      ),
    ).toEqual([]);
    // A reference with no id is keyed by what it names.
    expect(
      compareAgentSpecs(
        spec({ skillRefs: [ref("a", "")] }),
        spec({ skillRefs: [ref("a", "")] }),
      ),
    ).toEqual([]);
  });

  it("reads an MCP server's headers by name, not by the order they were written in", () => {
    const bank = (headers: Record<string, string>) => ({
      name: "bank",
      url: "https://bank.test/mcp",
      headers,
    });
    const before = spec({
      mcpServers: [bank({ "X-Key": "1", Accept: "json" })],
    });
    expect(
      compareAgentSpecs(
        before,
        spec({ mcpServers: [bank({ Accept: "json", "X-Key": "1" })] }),
      ),
    ).toEqual([]);
    expect(
      compareAgentSpecs(
        before,
        spec({ mcpServers: [bank({ Accept: "json", "X-Key": "2" })] }),
      )[0]?.short,
    ).toBe("MCP server changed: bank");
  });

  it("names MCP servers added, removed and changed, with their addresses", () => {
    const server = (
      name: string,
      url: string,
      headers: Record<string, string> = {},
    ) => ({ name, url, headers });
    const before = spec({
      mcpServers: [
        server("bank", "https://bank.test/mcp"),
        server("erp", "https://erp.test/mcp"),
      ],
    });
    expect(compareAgentSpecs(spec(), before)[0]).toMatchObject({
      short: "MCP servers added: bank, erp",
      lines: [
        {
          mark: "add",
          text: "bank",
          detail: "https://bank.test/mcp",
          code: true,
        },
        { mark: "add" },
      ],
    });
    expect(
      compareAgentSpecs(
        before,
        spec({ mcpServers: [server("erp", "https://erp.test/mcp")] }),
      )[0]?.short,
    ).toBe("MCP server removed: bank");
    expect(
      compareAgentSpecs(
        before,
        spec({
          mcpServers: [
            server("bank", "https://bank2.test/mcp"),
            server("erp", "https://erp.test/mcp"),
          ],
        }),
      )[0],
    ).toMatchObject({
      short: "MCP server changed: bank",
      lines: [
        {
          mark: "chg",
          text: "bank",
          detail: "https://bank.test/mcp → https://bank2.test/mcp",
          code: true,
        },
      ],
    });
    expect(
      compareAgentSpecs(
        before,
        spec({
          mcpServers: [
            server("bank", "https://bank.test/mcp", { "X-Key": "1" }),
            server("erp", "https://erp.test/mcp"),
          ],
        }),
      )[0]?.lines,
    ).toEqual([
      { mark: "chg", text: "bank", detail: "its headers changed", code: false },
    ]);
    expect(
      compareAgentSpecs(
        before,
        spec({
          mcpServers: [
            server("bank", "https://bank2.test/mcp"),
            server("crm", "https://crm.test/mcp"),
          ],
        }),
      )[0]?.short,
    ).toBe("MCP servers: 3 changes");
  });

  it("names subagents added, removed and moved to another version, in the page's words for a pin", () => {
    const HASH = "a".repeat(64);
    const pinned = spec({ subagents: [ref("receipt-matcher", "agt_1", HASH)] });
    expect(compareAgentSpecs(spec(), pinned)[0]).toMatchObject({
      short: "Subagent added: receipt-matcher",
      lines: [
        {
          mark: "add",
          text: "receipt-matcher",
          detail: `runs ${HASH.slice(0, 12)}`,
        },
      ],
    });
    expect(compareAgentSpecs(pinned, spec())[0]?.short).toBe(
      "Subagent removed: receipt-matcher",
    );
    const moved = spec({
      subagents: [ref("receipt-matcher", "agt_1", "stable")],
    });
    expect(compareAgentSpecs(pinned, moved)[0]?.short).toBe(
      `Subagent receipt-matcher: ${HASH.slice(0, 12)} → stable`,
    );
    const words = {
      pin: (r: { version: string }) =>
        r.version === HASH ? "version 2" : "version 3",
    };
    expect(compareAgentSpecs(pinned, moved, words)[0]).toMatchObject({
      // The subagent's own numbers, never this agent's: "its version 2".
      short: "Subagent receipt-matcher: its version 2 → its version 3",
      lines: [{ mark: "chg", detail: "runs its version 2 → its version 3" }],
    });
    expect(
      compareAgentSpecs(
        spec(),
        spec({ subagents: [ref("helper", "agt_2", "latest")] }),
      )[0]?.lines[0]?.detail,
    ).toBe("runs latest");
    expect(
      compareAgentSpecs(
        pinned,
        spec({
          subagents: [
            ref("receipt-matcher", "agt_1", "stable"),
            ref("helper", "agt_2"),
          ],
        }),
      )[0]?.short,
    ).toBe("Subagents: 2 changes");
  });

  it("names tools allowed and blocked in plain words, the exact name beside", () => {
    const one = (
      before: MessageInitShape<typeof AgentSpecSchema>,
      after: MessageInitShape<typeof AgentSpecSchema>,
    ) => compareAgentSpecs(spec(before), spec(after))[0];
    expect(one({ disallowedTools: ["Bash"] }, {})).toMatchObject({
      short: "Unblocked: Run commands",
      lines: [
        {
          mark: "del",
          text: "Blocked: Run commands",
          detail: "Bash",
          code: true,
        },
      ],
    });
    expect(one({}, { disallowedTools: ["Bash"] })?.short).toBe(
      "Blocked: Run commands",
    );
    expect(one({}, { tools: ["Read"] })?.short).toMatch(/^Allowed: /);
    expect(one({ tools: ["Read"] }, {})?.short).toMatch(/^No longer allowed: /);
    expect(
      one({ tools: ["Read"] }, { tools: ["Grep"], disallowedTools: ["Bash"] })
        ?.short,
    ).toBe("Tools: 3 changes");
  });

  it("says the computer turned on or off, the environment chosen or dropped", () => {
    expect(
      compareAgentSpecs(spec(), spec({ computer: Computer.NONE }))[0],
    ).toEqual({
      part: "computer",
      short: "Computer: turned off",
      lines: [{ mark: "del", text: "Give this agent a computer" }],
    });
    expect(
      compareAgentSpecs(spec({ computer: Computer.NONE }), spec())[0]?.short,
    ).toBe("Computer: turned on");
    const env = (slug: string) => ({ environmentRef: ref(slug) });
    expect(
      compareAgentSpecs(spec(), spec(env("finance-tools")))[0],
    ).toMatchObject({
      short: "Environment: finance-tools",
      lines: [{ mark: "add", text: "finance-tools" }],
    });
    expect(
      compareAgentSpecs(spec(env("finance-tools")), spec())[0]?.short,
    ).toBe("Environment: back to the standard sandbox");
    expect(compareAgentSpecs(spec(env("a")), spec(env("b")))[0]?.lines).toEqual(
      [{ mark: "chg", text: "b", detail: "was a" }],
    );
    expect(compareAgentSpecs(spec(env("a")), spec(env("a")))).toEqual([]);
  });

  it("names each run default set, changed or unset, by the part's labels", () => {
    const run = (
      init: MessageInitShape<typeof AgentSpecSchema>["runConfig"],
      harness = Harness.STIGMER,
    ) => spec({ harness, runConfig: init });
    const sonnet = run({ modelName: "claude-sonnet-4.6" });
    expect(
      compareAgentSpecs(sonnet, run({ modelName: "claude-opus-4.7" }))[0]
        ?.short,
    ).toBe("Model: claude-sonnet-4.6 → claude-opus-4.7");
    expect(
      compareAgentSpecs(sonnet, run({ modelName: "claude-opus-4.7" }), {
        model: (name) => name.replace("claude-", ""),
      })[0]?.short,
    ).toBe("Model: sonnet-4.6 → opus-4.7");
    expect(
      compareAgentSpecs(
        sonnet,
        run({
          modelName: "claude-sonnet-4.6",
          serviceTier: ServiceTier.FAST,
          thinkingMode: ThinkingMode.ENABLED,
        }),
      )[0]?.short,
    ).toBe("Run defaults: Speed Standard → Fast, Thinking Off → On");
    const capped = run({
      modelName: "claude-sonnet-4.6",
      maxCostUsd: 2,
      maxToolRounds: 20,
    });
    expect(compareAgentSpecs(sonnet, capped)[0]?.lines).toEqual([
      { mark: "add", text: "Cost cap", detail: "$2.00 a message" },
      { mark: "add", text: "Tool rounds", detail: "At most 20 per message" },
    ]);
    // A cap that moves says "a message" once, by the label: "$2.00 → $0.50".
    expect(
      compareAgentSpecs(
        capped,
        run({
          modelName: "claude-sonnet-4.6",
          maxCostUsd: 0.5,
          maxToolRounds: 20,
        }),
      )[0]?.short,
    ).toBe("Cost cap: $2.00 → $0.50");
    expect(compareAgentSpecs(capped, spec())[0]).toMatchObject({
      short: "Run defaults: 6 set or changed",
      lines: expect.arrayContaining([
        { mark: "del", text: "Model", detail: "claude-sonnet-4.6, unset" },
      ]),
    });
  });

  it("names variables added and removed", () => {
    const vars = (...keys: string[]) =>
      spec({ env: Object.fromEntries(keys.map((key) => [key, {}])) });
    expect(compareAgentSpecs(vars("ERP_TOKEN"), vars("BANK_KEY"))[0]).toEqual({
      part: "vars",
      short: "Variables: BANK_KEY added, ERP_TOKEN removed",
      lines: [
        { mark: "add", text: "BANK_KEY", code: true },
        { mark: "del", text: "ERP_TOKEN", code: true },
      ],
    });
  });

  it("names hook rules by their sentence", () => {
    const hooks = (matcher: string) =>
      spec({
        hooks: [
          {
            source: {
              case: "inline",
              value: {
                groups: [
                  {
                    event: "PreToolUse",
                    matcher,
                    handlers: [{ command: "./check.sh" }],
                  },
                ],
              },
            },
          },
        ],
      });
    expect(compareAgentSpecs(spec(), hooks("Write"))[0]).toEqual({
      part: "hooks",
      short: "Hook: 1 added",
      lines: [
        { mark: "add", text: "Before it writes a new file: runs your command" },
      ],
    });
    expect(compareAgentSpecs(hooks("Write"), hooks("Bash"))[0]?.short).toBe(
      "Hooks: 1 added, 1 removed",
    );
  });

  it("sees a ready answer re-saved as a decision as no change, and a changed reason as one", () => {
    const rule = (handler: { command?: string; decision?: string; reason?: string }) =>
      spec({
        hooks: [
          {
            source: {
              case: "inline",
              value: {
                groups: [
                  {
                    event: "PreToolUse",
                    matcher: "Bash",
                    handlers: [{ ...handler, condition: "Bash(git push *)" }],
                  },
                ],
              },
            },
          },
        ],
      });
    const savedAsEcho = rule({
      command: `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"Pushing code needs a person."}}'`,
    });
    const savedAsDecision = rule({ decision: "ask", reason: "Pushing code needs a person." });
    expect(compareAgentSpecs(savedAsEcho, savedAsDecision)).toEqual([]);
    expect(
      compareAgentSpecs(savedAsDecision, rule({ decision: "ask", reason: "Pushes need a person." }))[0]?.short,
    ).toBe("Hooks: 1 added, 1 removed");
  });

  it("lists parts in the overview's order, sums up the first three, and names what didn't change", () => {
    const changes = compareAgentSpecs(
      spec({ skillRefs: [ref("a")] }),
      spec({
        instructions: `${INSTRUCTIONS}\nSign it.`,
        computer: Computer.NONE,
        env: { KEY: {} },
        skillRefs: [],
      }),
    );
    expect(changes.map((change) => change.part)).toEqual([
      "instructions",
      "skills",
      "computer",
      "vars",
    ]);
    expect(changeSummary(changes)).toBe(
      "Instructions: 1 line added · Skill removed: a · Computer: turned off · and 1 more",
    );
    expect(changeSummary(changes.slice(0, 2))).toBe(
      "Instructions: 1 line added · Skill removed: a",
    );
    expect(unchangedParts(changes)).toEqual([
      "plugins",
      "MCP servers",
      "subagents",
      "tools",
      "environment",
      "run defaults",
      "hooks",
    ]);
  });
});

describe("instructionsDiff", () => {
  it("compares the lines whether or not either version ends with a newline", () => {
    const [hunk] = instructionsDiff(
      spec(),
      spec({ instructions: `${INSTRUCTIONS}\n` }),
    );
    expect(hunk).toBeUndefined();
    const lines = instructionsDiff(
      spec(),
      spec({ instructions: "Review the ledger." }),
    ).flatMap((h) => h.lines);
    expect(
      lines
        .filter((line) => line.type === "removed")
        .map((line) => line.content),
    ).toEqual(["Flag variances over 5%.", "Write a summary."]);
    expect(instructionsDiff(undefined, spec({ instructions: "" }))).toEqual([]);
  });
});

describe("deletedParts and withoutDeleted", () => {
  it("counts the parts deleted since and saves the definition without them", () => {
    const withGone = spec({
      skillRefs: [ref("live"), gone("skl_1"), gone("skl_2")],
      plugins: [gone("plg_1")],
      subagents: [ref("helper")],
    });
    expect(deletedParts(withGone)).toEqual([
      { part: "skills", count: 2 },
      { part: "plugins", count: 1 },
    ]);
    expect(deletedParts(undefined)).toEqual([]);
    const kept = withoutDeleted(withGone);
    expect(kept.skillRefs.map((r) => r.slug)).toEqual(["live"]);
    expect(kept.plugins).toEqual([]);
    expect(kept.subagents.map((r) => r.slug)).toEqual(["helper"]);
    expect(kept.instructions).toBe(INSTRUCTIONS);
  });
});
