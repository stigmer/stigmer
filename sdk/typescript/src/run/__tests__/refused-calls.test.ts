// Proves how a turn's refusals read (../refused-calls.ts): only denied
// calls count, a sub-agent's included, in log order; an unattended skip and
// a deny carrying NO_ONE_COULD_ANSWER read as nobody; the caller's setting
// text reads as the setting, and only when the caller names it; any other
// deny reads as a person; a call is named by the agent's description of a
// command, else by the tool's name, never by the command line.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "@bufbuild/protobuf";
import type { ToolUse, ToolUseState, TurnItem } from "@stigmer/session-log";
import { NO_ONE_COULD_ANSWER, refusedCalls, toolUseLabel } from "../refused-calls";
import { toolUseOf } from "./tool-use";

const SETTING = "Denied by the setting.";

function call(
  id: string,
  opts: {
    name?: string;
    input?: JsonObject;
    state?: ToolUseState;
    permission?: string;
    deny?: string;
    thread?: TurnItem[];
  } = {},
): ToolUse {
  const base = toolUseOf({ id, name: opts.name ?? "execute", args: opts.input ?? { command: "git log" } });
  return {
    ...base,
    state: opts.state ?? "denied",
    evaluatedPermission: opts.permission ?? "",
    result: undefined,
    confirmation:
      opts.deny === undefined ? undefined : { id: `${base.id}.c`, result: "deny", denyMessage: opts.deny, processedAt: "" },
    thread:
      opts.thread === undefined
        ? undefined
        : { id: base.id, agentName: "reviewer", input: "", reply: "", state: "completed", items: opts.thread },
  };
}

describe("refusedCalls", () => {
  it("reads nothing from a turn that refused nothing, its messages passed over", () => {
    const said: TurnItem = { kind: "message", id: "m1", text: "Done.", live: false, processedAt: "" };
    expect(refusedCalls({ items: [said, call("a", { state: "completed", permission: "ask" })] })).toEqual([]);
  });

  it("tells nobody, the setting and a person apart", () => {
    const items = [
      call("skip", { permission: "deny" }),
      call("fallback", { permission: "ask", deny: NO_ONE_COULD_ANSWER }),
      call("setting", { permission: "ask", deny: SETTING }),
      call("person", { permission: "ask", deny: "not on main" }),
      call("ran", { state: "completed", permission: "ask" }),
    ];
    expect(refusedCalls({ items }, { settingReason: SETTING }).map((r) => [r.toolUse.id, r.by])).toEqual([
      ["run_1.skip", "nobody"],
      ["run_1.fallback", "nobody"],
      ["run_1.setting", "setting"],
      ["run_1.person", "person"],
    ]);
  });

  it("reads the setting's text as a person's when the caller names no setting", () => {
    expect(refusedCalls({ items: [call("setting", { deny: SETTING })] }).map((r) => r.by)).toEqual(["person"]);
  });

  it("counts a sub-agent's refusals, in log order", () => {
    const items = [
      call("first", { permission: "deny" }),
      call("task", { name: "task", state: "completed", input: {}, thread: [call("inner", { permission: "deny" })] }),
      call("last", { deny: "no" }),
    ];
    expect(refusedCalls({ items }).map((r) => r.toolUse.id)).toEqual(["run_1.first", "run_1.inner", "run_1.last"]);
  });

  it("names a call by the agent's description of a command, else by the tool, never by the command line", () => {
    const described = call("a", { input: { command: "TOKEN=secret deploy", description: "Deploy the site" } });
    const bare = call("b", { input: { command: "TOKEN=secret deploy" } });
    expect(refusedCalls({ items: [described, bare] }).map((r) => r.label)).toEqual(["Deploy the site", "execute"]);
    expect(toolUseLabel({ name: "create_issue", mcpServerName: "github", input: { description: "not a shell intent" } })).toBe(
      "create_issue",
    );
  });
});
