/**
 * Pins ValidatePluginList and ValidateHooks (domain/agent/steps.ts), the
 * steps that check an agent's plugins and hook sources where the proto's
 * rules cannot reach: each plugin listed once by slug in spec.plugins,
 * even across two organizations (the slug is what a run records as the
 * deciding hook and names a plugin's skills, agents and tools, so two
 * plugins sharing one would share them), compared by the names the
 * plugins hold now when the references hold ids, one inline block at most, and an inline block held to the rules a plugin's hooks are held to
 * at install, in either format. Claude Code's: the two tool-call events, a
 * matcher the library accepts, an `if` in a permission rule's shape, no
 * fail_closed, and `${user_config.*}` only in a handler with args (bash
 * would not substitute it). Cursor's: its five tool-call events, a matcher
 * the library accepts, fail_closed allowed, and no `if`, no args and no
 * `${user_config.*}`. A declared decision is held to PreToolUse in Claude
 * Code's format, and its handler's own shape (exactly one of command and
 * decision, no args or timeout beside a decision, a reason only with one) to
 * the proto's rules, which ValidateProto judges. An omitted format is filled
 * with Claude Code's; a valid block passes unchanged otherwise. The step is
 * driven directly over a request context; the chains that run it are pinned
 * in agent.test.ts.
 */
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { HookSource } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { HookFormat } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { testCallerIdentity } from "../../../pipeline/__tests__/support.js";
import { RequestContext } from "../../../pipeline/request-context.js";
import type { Store } from "../../../store/interface.js";
import { newValidateProtoStep } from "../../../pipeline/steps/validation.js";
import { newValidateHooksStep, newValidatePluginListStep } from "../steps.js";

type AgentInit = Parameters<typeof create<typeof AgentSchema>>[1];

interface PluginRef {
  kind: ApiResourceKind;
  org: string;
  slug: string;
  id?: string;
}

function contextWith(
  hooks: unknown[],
  plugins: PluginRef[] = [],
): RequestContext<typeof AgentSchema> {
  const init = {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Agent",
    metadata: { name: "Guarded", org: "acme" },
    spec: { instructions: "help the user with their tasks", hooks, plugins },
  } as AgentInit;
  return new RequestContext(
    AgentSchema,
    create(AgentSchema, init),
    testCallerIdentity(),
    ApiResourceKind.agent,
  );
}

const plugin = (slug: string, org = "acme"): PluginRef => ({
  kind: ApiResourceKind.plugin,
  org,
  slug,
});

interface GroupInit {
  event: string;
  matcher?: string;
  handlers?: Array<{
    command?: string;
    args?: string[];
    condition?: string;
    failClosed?: boolean;
    timeoutSeconds?: number;
    decision?: string;
    reason?: string;
  }>;
}

const inline = (groups: GroupInit[], format?: HookFormat) => ({
  source: {
    case: "inline",
    value: {
      ...(format !== undefined && { format }),
      groups: groups.map((g) => ({
        event: g.event,
        matcher: g.matcher ?? "",
        handlers: g.handlers ?? [{ command: "guard" }],
      })),
    },
  },
});

function refusal(hooks: unknown[], plugins: PluginRef[] = []): ConnectError {
  try {
    newValidateHooksStep().execute(contextWith(hooks, plugins));
  } catch (error) {
    if (error instanceof ConnectError) return error;
    throw error;
  }
  throw new Error("expected the step to refuse");
}

/** A name table that answers the given `org/id` names, recording how many holders each read asked for. */
function namesOf(held: Record<string, string>, asked: number[] = []): Store {
  return {
    resourceNames: {
      currentMany: (holders: ReadonlyArray<{ kind: string; org: string; id: string }>) => {
        asked.push(holders.length);
        return Promise.resolve(
          holders
            .filter((h) => held[`${h.org}/${h.id}`] !== undefined)
            .map((h) => ({ ...h, name: held[`${h.org}/${h.id}`]!, state: "current" as const, claimedAt: "", expiresAt: "" })),
        );
      },
    },
  } as unknown as Store;
}

async function pluginListRefusal(plugins: PluginRef[], store: Store = namesOf({})): Promise<ConnectError> {
  try {
    await newValidatePluginListStep(store).execute(contextWith([], plugins));
  } catch (error) {
    if (error instanceof ConnectError) return error;
    throw error;
  }
  throw new Error("expected the step to refuse");
}

function inlineOf(
  ctx: RequestContext<typeof AgentSchema>,
): HookSource["source"] {
  return ctx.newState.spec!.hooks[0]!.source;
}

describe("ValidateHooks", () => {
  it("passes user_config in a handler with args", () => {
    expect(() =>
      newValidateHooksStep().execute(
        contextWith([
          inline([
            {
              event: "PreToolUse",
              handlers: [{ command: "check", args: ["${user_config.API_TOKEN}"] }],
            },
          ]),
        ]),
      ),
    ).not.toThrow();
  });

  it("passes plugins with distinct slugs and one valid inline block, filling Claude Code's format", () => {
    const ctx = contextWith(
      [
        inline([
          {
            event: "PreToolUse",
            matcher: "Bash|Write",
            handlers: [{ command: "guard", condition: "Bash(git push *)" }],
          },
          { event: "PostToolUse", matcher: "mcp__github__.*" },
        ]),
      ],
      [plugin("safety"), plugin("audit", "globex")],
    );
    newValidateHooksStep().execute(ctx);
    const source = inlineOf(ctx);
    expect(source.case).toBe("inline");
    expect(source.case === "inline" && source.value.format).toBe(
      HookFormat.CLAUDE_CODE,
    );
  });

  it("keeps an explicit Claude Code format, and passes an agent with no hooks", () => {
    const ctx = contextWith([
      inline([{ event: "PreToolUse" }], HookFormat.CLAUDE_CODE),
    ]);
    newValidateHooksStep().execute(ctx);
    const source = inlineOf(ctx);
    expect(source.case === "inline" && source.value.format).toBe(
      HookFormat.CLAUDE_CODE,
    );
    expect(() => newValidateHooksStep().execute(contextWith([]))).not.toThrow();
  });

  it("passes a block in Cursor's format with every event Stigmer runs, keeping the format and fail_closed", () => {
    const ctx = contextWith([
      inline(
        [
          { event: "preToolUse", matcher: "Shell|Write", handlers: [{ command: "guard", failClosed: true }] },
          { event: "beforeShellExecution", matcher: "rm -rf" },
          { event: "beforeMCPExecution", matcher: "MCP:.*" },
          { event: "postToolUse" },
          { event: "afterMCPExecution" },
        ],
        HookFormat.CURSOR,
      ),
    ]);
    newValidateHooksStep().execute(ctx);
    const source = inlineOf(ctx);
    expect(source.case === "inline" && source.value.format).toBe(HookFormat.CURSOR);
    expect(source.case === "inline" && source.value.groups[0]!.handlers[0]!.failClosed).toBe(true);
  });

  it("passes a declared decision before a tool, with its reason and condition", () => {
    const ctx = contextWith([
      inline([
        {
          event: "PreToolUse",
          matcher: "Bash",
          handlers: [{ decision: "allow", reason: "Status is harmless.", condition: "Bash(git status *)" }],
        },
      ]),
    ]);
    expect(() => newValidateProtoStep({ of: "state" }).execute(ctx)).not.toThrow();
    expect(() => newValidateHooksStep().execute(ctx)).not.toThrow();
  });

  it.each([
    ["neither a command nor a decision", { reason: "" }, "a hook handler sets exactly one of command and decision"],
    ["both a command and a decision", { command: "check", decision: "allow" }, "a hook handler sets exactly one of command and decision"],
    ["a decision with args", { decision: "deny", args: ["x"] }, "a hook handler with a decision runs no command, so it takes no args and no timeout_seconds"],
    ["a decision with a timeout", { decision: "deny", timeoutSeconds: 5 }, "a hook handler with a decision runs no command, so it takes no args and no timeout_seconds"],
    ["a reason without a decision", { command: "check", reason: "why" }, "reason is the reason a decision gives: set it only with a decision"],
    ["a decision Claude Code does not spell", { decision: "block" }, "decision"],
  ])("ValidateProto refuses a handler with %s", (_case, handler, message) => {
    const ctx = contextWith([inline([{ event: "PreToolUse", handlers: [handler] }])]);
    let error: unknown;
    try {
      newValidateProtoStep({ of: "state" }).execute(ctx);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConnectError);
    expect((error as ConnectError).code).toBe(Code.InvalidArgument);
    expect((error as ConnectError).rawMessage).toContain(message);
  });

  it("leaves a source that names nothing to the proto's own oneof rule", () => {
    expect(() => newValidateHooksStep().execute(contextWith([{}]))).not.toThrow();
  });

  it("ValidatePluginList refuses two plugins with one slug, even from two organizations, with InvalidArgument", async () => {
    const error = await pluginListRefusal([plugin("safety"), plugin("safety", "globex")]);
    expect(error.code).toBe(Code.InvalidArgument);
    expect(error.rawMessage).toBe(
      "plugins lists 'safety' more than once; list each plugin once, and never two plugins that share a slug",
    );
  });

  it("ValidatePluginList compares references that hold ids by the names their plugins hold now, in one read", async () => {
    const asked: number[] = [];
    const names = namesOf({ "acme/plg_a": "safety", "globex/plg_b": "safety", "acme/plg_c": "audit" }, asked);
    const twice = await pluginListRefusal(
      [
        { kind: ApiResourceKind.plugin, org: "acme", slug: "", id: "plg_a" },
        { kind: ApiResourceKind.plugin, org: "globex", slug: "", id: "plg_b" },
      ],
      names,
    );
    expect(twice.rawMessage).toBe(
      "plugins lists 'safety' more than once; list each plugin once, and never two plugins that share a slug",
    );
    await expect(
      newValidatePluginListStep(names).execute(
        contextWith([], [
          { kind: ApiResourceKind.plugin, org: "acme", slug: "", id: "plg_a" },
          { kind: ApiResourceKind.plugin, org: "acme", slug: "", id: "plg_c" },
        ]),
      ),
    ).resolves.toBeUndefined();
    expect(asked).toEqual([2, 2]);
  });

  it.each([
    [
      "a second inline block",
      [inline([{ event: "PreToolUse" }]), inline([{ event: "PostToolUse" }])],
      "hooks carries more than one inline block; write the agent's own hooks in one block",
    ],
    [
      "an event Stigmer does not run",
      [inline([{ event: "Stop" }])],
      "the agent's hooks block names event 'Stop', which Stigmer does not run in Claude Code's format; use PreToolUse, PostToolUse",
    ],
    [
      "a Cursor event in a block that does not name Cursor's format",
      [inline([{ event: "preToolUse" }])],
      "the agent's hooks block names event 'preToolUse', which Stigmer does not run in Claude Code's format; use PreToolUse, PostToolUse",
    ],
    [
      "a Cursor event Stigmer does not run",
      [inline([{ event: "beforeReadFile" }], HookFormat.CURSOR)],
      "the agent's hooks block names event 'beforeReadFile', which Stigmer does not run in Cursor's format; use preToolUse, beforeShellExecution, beforeMCPExecution, postToolUse, afterMCPExecution",
    ],
    [
      "a Claude Code event in a Cursor block",
      [inline([{ event: "PreToolUse" }], HookFormat.CURSOR)],
      "the agent's hooks block names event 'PreToolUse', which Stigmer does not run in Cursor's format; use preToolUse, beforeShellExecution, beforeMCPExecution, postToolUse, afterMCPExecution",
    ],
    [
      "a Cursor matcher that is not a regular expression",
      [inline([{ event: "preToolUse", matcher: "[a-" }], HookFormat.CURSOR)],
      "the agent's preToolUse hook has matcher '[a-', which is not '*' or a regular expression",
    ],
    [
      "a condition on a Cursor handler",
      [inline([{ event: "preToolUse", handlers: [{ command: "g", condition: "Shell" }] }], HookFormat.CURSOR)],
      "the agent's preToolUse hook sets a condition, which Cursor's hook format does not have; narrow it with the matcher",
    ],
    [
      "args on a Cursor handler",
      [inline([{ event: "preToolUse", handlers: [{ command: "g", args: ["x"] }] }], HookFormat.CURSOR)],
      "the agent's preToolUse hook sets args, which Cursor's hook format does not have; a Cursor hook's command runs in bash",
    ],
    [
      "user_config in a Cursor handler",
      [inline([{ event: "postToolUse", handlers: [{ command: "check ${user_config.API_TOKEN}" }] }], HookFormat.CURSOR)],
      "the agent's postToolUse hook reads ${user_config.*}, which Cursor's hook format does not substitute",
    ],
    [
      "a matcher that is not a list or a regular expression",
      [inline([{ event: "PreToolUse", matcher: "[a-" }])],
      "the agent's PreToolUse hook has matcher '[a-', which is not '*', a list of tool names or a regular expression",
    ],
    [
      "a condition that is not a permission rule",
      [
        inline([
          {
            event: "PreToolUse",
            handlers: [{ command: "g", condition: "git push" }],
          },
        ]),
      ],
      "the agent's PreToolUse hook has condition 'git push', which is not a permission rule such as 'Bash' or 'Bash(git push *)'",
    ],
    [
      "fail_closed on a Claude Code handler",
      [
        inline([
          {
            event: "PostToolUse",
            handlers: [{ command: "g", failClosed: true }],
          },
        ]),
      ],
      "the agent's PostToolUse hook sets fail_closed, which Claude Code hooks do not have: a Claude Code hook that fails lets the call through",
    ],
    [
      "a decision after a tool",
      [inline([{ event: "PostToolUse", handlers: [{ decision: "deny" }] }])],
      "the agent's PostToolUse hook sets a decision, which answers a call before it runs; give it on a PreToolUse hook",
    ],
    [
      "a decision in a Cursor block",
      [inline([{ event: "preToolUse", handlers: [{ decision: "allow" }] }], HookFormat.CURSOR)],
      "the agent's preToolUse hook sets a decision, which Cursor's hook format does not have; a Cursor hook answers from its command",
    ],
    [
      "user_config in a command without args",
      [
        inline([
          {
            event: "PreToolUse",
            handlers: [{ command: "check ${user_config.API_TOKEN}" }],
          },
        ]),
      ],
      "the agent's PreToolUse hook reads ${user_config.*} in a command without args, which runs in bash where the value is not substituted; pass it in args",
    ],
  ])("refuses %s with InvalidArgument", (_case, hooks, message) => {
    const error = refusal(hooks);
    expect(error.code).toBe(Code.InvalidArgument);
    expect(error.rawMessage).toBe(message);
  });
});
