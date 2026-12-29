// Tests for how an ask is answered: `--approve-default` parses its three
// words (any case, with the allow-all spellings) and refuses anything else;
// each choice maps to its answer, deny to a deny carrying the flag's reason
// and an unset flag to one saying nobody could answer; the live view settles
// by the flag's allow, else deny, and denies with the flag's reason only when
// it chose deny; each answer has its status word; an answer
// goes out as confirmToolUse (allow, or deny with its reason) or as
// grantPermission, naming the session and the tool use; and who answers a
// run's asks is decided once: a person at the terminal can answer (never on
// JSON output), flag or not, and with neither a person nor the flag, nobody,
// unless the run is detached or auto-approves.

import type { ConfirmToolUseInput, GrantPermissionInput } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { NO_ONE_COULD_ANSWER } from "@stigmer/client";
import { describe, expect, it } from "vitest";
import { UsageError } from "../../../errors/index.js";
import { answerFor, answerWord, parseApproveDefault, DENY_REASON, submitAnswer, viewApproveDefault, viewDenyReason, whoAnswers, type AskContext } from "../answer.js";

describe("parseApproveDefault", () => {
  it("parses each choice, case-insensitively, and empty as unset", () => {
    expect(parseApproveDefault("")).toBe("");
    expect(parseApproveDefault("  ")).toBe("");
    expect(parseApproveDefault("allow")).toBe("allow");
    expect(parseApproveDefault("DENY")).toBe("deny");
    expect(parseApproveDefault("allow-all")).toBe("allow-all");
    expect(parseApproveDefault("allow_all")).toBe("allow-all");
    expect(parseApproveDefault("AllowAll")).toBe("allow-all");
  });

  it("refuses any other word as a usage error", () => {
    expect(() => parseApproveDefault("maybe")).toThrow(UsageError);
    expect(() => parseApproveDefault("maybe")).toThrow('invalid --approve-default value "maybe": must be one of: allow, deny, allow-all');
  });
});

describe("answerFor and answerWord", () => {
  it("maps each choice to its answer and names it", () => {
    expect(answerFor("allow")).toEqual({ kind: "allow" });
    expect(answerFor("allow-all")).toEqual({ kind: "grant" });
    expect(answerFor("deny")).toEqual({ kind: "deny", reason: DENY_REASON });
    expect(answerFor("")).toEqual({ kind: "deny", reason: NO_ONE_COULD_ANSWER });

    expect(answerWord(answerFor("allow"))).toBe("allowed");
    expect(answerWord(answerFor("deny"))).toBe("denied");
    expect(answerWord(answerFor(""))).toBe("denied");
    expect(answerWord(answerFor("allow-all"))).toBe("allowed for the rest of the turn");
  });
});

describe("viewApproveDefault", () => {
  it("settles the live view's asks by the flag's allow, else deny", () => {
    expect(["allow", "allow-all", "deny", ""].map((choice) => viewApproveDefault(choice as "allow"))).toEqual([
      "approve",
      "approve",
      "deny",
      "deny",
    ]);
  });

  it("tells the agent the flag's reason when it chose deny, else that nobody could answer", () => {
    expect(viewDenyReason("deny")).toBe(DENY_REASON);
    expect(viewDenyReason("")).toBe(NO_ONE_COULD_ANSWER);
  });
});

describe("whoAnswers", () => {
  const base: AskContext = { approveDefault: "", autoApprove: false, detach: false, output: "inline", personAtTerminal: false };
  it.each([
    { what: "a person at the terminal, no flag", context: { personAtTerminal: true }, want: { personCanAnswer: true, nobody: false } },
    { what: "a person at the terminal, a flag", context: { personAtTerminal: true, approveDefault: "allow" }, want: { personCanAnswer: true, nobody: false } },
    { what: "JSON output on a terminal, no flag", context: { personAtTerminal: true, output: "json" }, want: { personCanAnswer: false, nobody: true } },
    { what: "no terminal (piped or CI), no flag", context: {}, want: { personCanAnswer: false, nobody: true } },
    { what: "no terminal, --approve-default deny", context: { approveDefault: "deny" }, want: { personCanAnswer: false, nobody: false } },
    { what: "no terminal, --approve-default allow-all", context: { approveDefault: "allow-all" }, want: { personCanAnswer: false, nobody: false } },
    { what: "no terminal, --auto-approve", context: { autoApprove: true }, want: { personCanAnswer: false, nobody: false } },
    { what: "no terminal, --detach", context: { detach: true }, want: { personCanAnswer: false, nobody: false } },
  ] as const)("$what", ({ context, want }) => {
    expect(whoAnswers({ ...base, ...context })).toEqual(want);
  });
});

describe("submitAnswer", () => {
  function double() {
    const confirms: ConfirmToolUseInput[] = [];
    const grants: GrantPermissionInput[] = [];
    const client = {
      session: {
        confirmToolUse: async (input: ConfirmToolUseInput) => void confirms.push(input),
        grantPermission: async (input: GrantPermissionInput) => void grants.push(input),
      },
    };
    return { client, confirms, grants };
  }

  it("allows through confirmToolUse with no reason", async () => {
    const d = double();
    await submitAnswer(d.client, "ses_1", "run_1.c1", { kind: "allow" });
    expect(d.confirms.map((c) => [c.sessionId, c.toolUseId, c.result, c.denyMessage])).toEqual([
      ["ses_1", "run_1.c1", "allow", ""],
    ]);
    expect(d.grants).toEqual([]);
  });

  it("denies through confirmToolUse with the reason", async () => {
    const d = double();
    await submitAnswer(d.client, "ses_1", "run_1.c1", { kind: "deny", reason: "unsafe" });
    expect(d.confirms.map((c) => [c.result, c.denyMessage])).toEqual([["deny", "unsafe"]]);
  });

  it("grants through grantPermission", async () => {
    const d = double();
    await submitAnswer(d.client, "ses_1", "run_1.c1", { kind: "grant" });
    expect(d.grants.map((g) => [g.sessionId, g.toolUseId])).toEqual([["ses_1", "run_1.c1"]]);
    expect(d.confirms).toEqual([]);
  });
});
