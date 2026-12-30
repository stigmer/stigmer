// Tests for runEpilogue, the exit summary every run renderer ends with: a
// stream that failed before reaching a phase is re-raised as a CLI error;
// otherwise the final run and its usage report are read (the run by the id
// the stream followed) and a compact summary goes to stderr. In a session the
// summary names the outcome (completed with duration and tokens, never a
// price; failed with the best error the run and its turn hold, cancelled,
// stopped, or exited mid-phase) and the matching copy-paste `stigmer resume`
// line; without one it is a single completion line. The best error is the
// run's own, else the folded turn's status error, its last error event, the
// platform's last note, the first failed tool use's output (a subagent's
// included), never a background command's ending, which is the command's
// status and not a note; a turn the stream did not hand over is read from the run's
// events, only when the summary needs it. Tokens with no metered calls were
// counted from the runner's own report and carry a "~". A usage report the
// server will not give, or one that counted no tokens, drops the token part
// and fails nothing. The calls the turn refused are named under the outcome
// line, grouped by who refused them: nobody (an unattended skip, or the
// fallback deny saying so, with how to let them run, in the host's words
// when it passes them), the run's
// --approve-default deny, or the person, each without a hint; a sub-agent's
// count; repeats fold into a count and a group lists at most ten labels;
// after the live view the turn is read from the session's log, and a log
// that cannot be read leaves the summary without them. The client
// is a double recording what it was asked.

import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { RunSchema, type Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { GetRunUsageReportInput } from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import type { SessionEvent } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import type { ListSessionEventsRequest } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { foldSession, NO_ONE_COULD_ANSWER, type Stigmer, type Turn } from "@stigmer/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CliExitError, ExitCode } from "../../../errors/index.js";
import { background, customUse, ev, failure, note, phase, result, said, threadRunning, use, user } from "../../__test-utils__/session-events.js";
import { DENY_REASON } from "../../stream/answer.js";
import type { HeadlessResult } from "../../stream/headless.js";
import { runEpilogue } from "../epilogue.js";

const STARTED = "2026-06-12T10:00:00Z";

function finalRun(status: MessageInitShape<typeof RunSchema>["status"]): Run {
  return create(RunSchema, { metadata: { id: "run_1" }, status });
}

interface Double {
  readonly client: Stigmer;
  readonly gets: string[];
  readonly usageRequests: GetRunUsageReportInput[];
  readonly eventRequests: ListSessionEventsRequest[];
}

interface Usage {
  readonly totalTokens: bigint;
  readonly llmCallCount: number;
}

const NO_USAGE: Usage = { totalTokens: 0n, llmCallCount: 0 };

/**
 * A client whose final Get answers `run`, whose usage report holds `usage`
 * (or fails), and whose session lists `events`.
 */
function double(run: Run, usage: Usage | "fails" = NO_USAGE, events: SessionEvent[] = []): Double {
  const gets: string[] = [];
  const usageRequests: GetRunUsageReportInput[] = [];
  const eventRequests: ListSessionEventsRequest[] = [];
  const client = {
    session: {
      listEvents: async (req: ListSessionEventsRequest) => {
        eventRequests.push(req);
        return { events, nextPageToken: "" };
      },
    },
    run: {
      get: async (id: string) => {
        gets.push(id);
        return run;
      },
      getRunUsageReport: async (req: GetRunUsageReportInput) => {
        usageRequests.push(req);
        if (usage === "fails") throw new Error("usage service down");
        return { aggregate: usage };
      },
    },
  } as unknown as Stigmer;
  return { client, gets, usageRequests, eventRequests };
}

/** The turn of `events`, folded, as the headless stream hands it over. */
function folded(events: SessionEvent[]): HeadlessResult {
  const turn = foldSession(events).turns[0] as Turn;
  return { phase: turn.status?.phase ?? "", error: "", turn, waitingOnHost: [] };
}

/** A deny of the tool use `<run>.<call>` with the reason the agent reads. */
function denied(runId: string, call: string, denyMessage: string): SessionEvent {
  const toolUseId = `${runId}.${call}`;
  return ev(runId, { case: "userToolConfirmation", value: { id: `${toolUseId}.c`, toolUseId, result: "deny", denyMessage } });
}

let stderr: string[];
let stdout: string[];

beforeEach(() => {
  vi.stubEnv("NO_COLOR", "1");
  stderr = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr.push(String(chunk));
    return true;
  });
  stdout = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const ok: HeadlessResult = { phase: "completed", error: "", turn: undefined, waitingOnHost: [] };

describe("runEpilogue", () => {
  it("re-raises a stream that failed before any phase, reading nothing", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    const raised = runEpilogue(d.client, "ses_1", "run_1", { phase: "", error: "stream reset", turn: undefined, waitingOnHost: [] });
    await expect(raised).rejects.toBeInstanceOf(CliExitError);
    await expect(raised).rejects.toMatchObject({ message: "stream reset", exitCode: ExitCode.General });
    expect(d.gets).toEqual([]);
  });

  it("summarises a completed session turn with duration and metered tokens, and returns the final run", async () => {
    const run = finalRun({ phase: RunPhase.RUN_COMPLETED, startedAt: STARTED, completedAt: "2026-06-12T10:01:30Z" });
    const d = double(run, { totalTokens: 18_400n, llmCallCount: 3 });
    const result = await runEpilogue(d.client, "ses_1", "run_1", ok);

    expect(result).toBe(run);
    expect(d.gets).toEqual(["run_1"]);
    expect(d.usageRequests.map((r) => r.runId)).toEqual(["run_1"]);
    expect(stderr).toEqual(["\n", "✓ Completed (1m 30s · 18.4k tokens)\n", "\n", "  To continue:  stigmer resume ses_1\n"]);
    expect(d.eventRequests).toEqual([]);
  });

  it("CLI-06 names the calls nobody could approve above the resume line, and how to let them run", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    const history = { command: "git log --oneline -20", description: "Read recent commits" };
    await runEpilogue(
      d.client,
      "ses_1",
      "run_1",
      folded([
        user("run_1", "review"),
        use("run_1", "c1", "execute", { permission: "deny", input: history }),
        use("run_1", "c2", "execute", { permission: "deny", input: history }),
        said("run_1", 1, "I could not read the history."),
        phase("run_1", "completed"),
      ]),
    );
    expect(stderr).toEqual([
      "\n",
      "✓ Completed\n",
      "⊘ 2 calls did not run: nobody could approve them.\n",
      "    Read recent commits  (2×)\n",
      "  To let them run, add --approve-default allow (or allow-all).\n",
      "\n",
      "  To continue:  stigmer resume ses_1\n",
    ]);
  });

  it("tells the run's own deny and a person's no apart from nobody, with no hint, a sub-agent's included", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    const threadId = "run_1.t1";
    await runEpilogue(
      d.client,
      "ses_1",
      "run_1",
      folded([
        user("run_1", "review"),
        use("run_1", "a", "execute", { permission: "ask", input: { command: "npm test", description: "Run the tests" } }),
        denied("run_1", "a", DENY_REASON),
        use("run_1", "b", "write_file", { permission: "ask" }),
        denied("run_1", "b", "not on main"),
        use("run_1", "t1", "task"),
        threadRunning("run_1", threadId, "reviewer"),
        use("run_1", "s1", "execute", { threadId, permission: "ask", input: { command: "git log", description: "Read recent commits" } }),
        denied("run_1", "s1", NO_ONE_COULD_ANSWER),
        phase("run_1", "completed"),
      ]),
    );
    expect(stderr).toEqual([
      "\n",
      "✓ Completed\n",
      "⊘ 1 call did not run: nobody could approve it.\n",
      "    Read recent commits\n",
      "  To let it run, add --approve-default allow (or allow-all).\n",
      "⊘ 1 call did not run: --approve-default deny.\n",
      "    Run the tests\n",
      "⊘ You denied 1 call.\n",
      "    write_file\n",
      "\n",
      "  To continue:  stigmer resume ses_1\n",
    ]);
  });

  it("lists at most ten labels of a group and counts the rest", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    const calls = Array.from({ length: 13 }, (_, i) => use("run_1", `c${i}`, `tool_${i}`, { permission: "deny" }));
    await runEpilogue(d.client, "ses_1", "run_1", folded([user("run_1", "go"), ...calls, phase("run_1", "completed")]));
    expect(stderr.slice(2, 14)).toEqual([
      "⊘ 13 calls did not run: nobody could approve them.\n",
      ...Array.from({ length: 10 }, (_, i) => `    tool_${i}\n`),
      "    and 3 more\n",
    ]);
  });

  it("after the live view, reads the turn from the session's log to name its refusals", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }), NO_USAGE, [
      user("run_1", "review"),
      use("run_1", "c1", "execute", { permission: "deny", input: { command: "git log", description: "Read recent commits" } }),
      phase("run_1", "completed"),
    ]);
    await runEpilogue(d.client, "ses_1", "run_1", ok, { readTurn: true });
    expect(d.eventRequests).toHaveLength(1);
    expect(stderr).toContain("⊘ 1 call did not run: nobody could approve it.\n");
  });

  it("still prints the summary when the session's log cannot be read after the live view", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    const failing = { ...d.client, session: { listEvents: async () => Promise.reject(new Error("log unavailable")) } } as unknown as Stigmer;
    await runEpilogue(failing, "ses_1", "run_1", ok, { readTurn: true });
    expect(stderr).toEqual(["\n", "✓ Completed\n", "\n", "  To continue:  stigmer resume ses_1\n"]);
  });

  it("names the command's own way to let a call run when the host passes one", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    await runEpilogue(
      d.client,
      "ses_1",
      "run_1",
      folded([user("run_1", "go"), use("run_1", "c1", "execute", { permission: "deny" }), phase("run_1", "completed")]),
      { allowHint: "start the run with stigmer run --approve-default allow" },
    );
    expect(stderr).toContain("  To let it run, start the run with stigmer run --approve-default allow.\n");
  });

  it("names each call a turn left waiting on the host app above the resume line", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_WAITING_FOR_APPROVAL }));
    const turn = foldSession([user("run_1", "register"), customUse("run_1", "c1", "show_registration_form")]).turns[0] as Turn;
    await runEpilogue(d.client, "ses_1", "run_1", { phase: "waiting", error: "", turn, waitingOnHost: turn.customToolUses });
    expect(stderr).toEqual([
      "\n",
      "Waiting on the host app to answer its tool:\n",
      "  show_registration_form  run_1.c1\n",
      "The app answers these itself (answerCustomToolUse); the turn goes on once it has.\n",
      "Exited (awaiting-approval)\n",
      "\n",
      "  To resume:    stigmer resume ses_1\n",
    ]);
  });

  it("marks tokens counted from the runner's own report, with no metered calls, as estimated", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED, startedAt: STARTED, completedAt: "2026-06-12T10:00:42Z" }), {
      totalTokens: 1_234_567n,
      llmCallCount: 0,
    });
    await runEpilogue(d.client, "ses_1", "run_1", ok);
    expect(stderr).toContain("✓ Completed (42s · ~1.2M tokens)\n");
  });

  it("drops the token part when the report counted none", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED, startedAt: STARTED, completedAt: "2026-06-12T10:00:45Z" }));
    await runEpilogue(d.client, "ses_1", "run_1", ok);
    expect(stderr).toContain("✓ Completed (45s)\n");
  });

  it("names only the tokens when the run has no duration", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }), { totalTokens: 900n, llmCallCount: 1 });
    await runEpilogue(d.client, "ses_1", "run_1", ok);
    expect(stderr).toContain("✓ Completed (900 tokens)\n");
  });

  it("drops the tokens when the usage report fails, without failing the run", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED, startedAt: STARTED, completedAt: "2026-06-12T10:00:45Z" }), "fails");
    await runEpilogue(d.client, "ses_1", "run_1", ok);
    expect(stderr).toContain("✓ Completed (45s)\n");
  });

  it("offers a retry for a failed session turn, naming the run's error", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_FAILED, error: "model refused" }));
    await runEpilogue(d.client, "ses_1", "run_1", ok);
    expect(stderr).toContain("✗ Failed: model refused\n");
    expect(stderr).toContain("  To retry:     stigmer resume ses_1\n");
    expect(d.eventRequests).toEqual([]);
  });

  it("names the turn's status error when the run holds none", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_FAILED }));
    await runEpilogue(d.client, "ses_1", "run_1", folded([user("run_1", "go"), phase("run_1", "failed", "budget exceeded")]));
    expect(stderr).toContain("✗ Failed: budget exceeded\n");
  });

  it("names the turn's last error event", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_FAILED }));
    await runEpilogue(
      d.client,
      "ses_1",
      "run_1",
      folded([user("run_1", "go"), failure("run_1", "e1", "first"), failure("run_1", "e2", "model overloaded"), phase("run_1", "failed")]),
    );
    expect(stderr).toContain("✗ Failed: model overloaded\n");
  });

  it("reads the turn from the run's events when the stream handed none over", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_FAILED }), NO_USAGE, [
      user("run_1", "go"),
      failure("run_1", "e1", "model overloaded"),
      phase("run_1", "failed"),
    ]);
    await runEpilogue(d.client, "ses_1", "run_1", ok);
    expect(stderr).toContain("✗ Failed: model overloaded\n");
    expect(d.eventRequests.map((r) => [r.sessionId, r.runId])).toEqual([["ses_1", "run_1"]]);
  });

  it("reports a cancelled session turn and offers to resume it", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_CANCELLED }));
    await runEpilogue(d.client, "ses_1", "run_1", ok);
    expect(stderr).toContain("Cancelled\n");
    expect(stderr).toContain("  To resume:    stigmer resume ses_1\n");
  });

  it("reports a terminated session turn with the platform's last note", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_TERMINATED }));
    await runEpilogue(
      d.client,
      "ses_1",
      "run_1",
      folded([user("run_1", "go"), note("run_1", "n0", "first notice"), note("run_1", "n1", "cost cap reached"), phase("run_1", "terminated")]),
    );
    expect(stderr).toContain("Stopped: cost cap reached\n");
  });

  it("never gives a background command's ending as why a turn failed", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_FAILED }));
    await runEpilogue(
      d.client,
      "ses_1",
      "run_1",
      folded([
        user("run_1", "go"),
        use("run_1", "bg1", "execute", { input: { command: "npm test", background: true } }),
        result("run_1", "bg1", "Started in the background (id bg1)."),
        background("run_1", "bg1"),
        background("run_1", "bg1", { ending: "exited", exitCode: 1 }),
        failure("run_1", "err1", "model overloaded"),
        phase("run_1", "failed"),
      ]),
    );
    expect(stderr).toContain("✗ Failed: model overloaded\n");
    expect(stderr.join("")).not.toContain("Background command");
  });

  it("reports a session turn that exited mid-phase", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_WAITING_FOR_APPROVAL }));
    await runEpilogue(d.client, "ses_1", "run_1", ok);
    expect(stderr).toContain("Exited (awaiting-approval)\n");
    expect(stderr).toContain("  To resume:    stigmer resume ses_1\n");
  });

  it("says a session left while its turn works keeps working, and how to come back", async () => {
    for (const phase of [RunPhase.RUN_IN_PROGRESS, RunPhase.RUN_PENDING]) {
      stderr.length = 0;
      const d = double(finalRun({ phase }));
      await runEpilogue(d.client, "ses_1", "run_1", ok);
      expect(stderr.join("")).toMatch(/Left the session\. The agent keeps working \(\w+\)\.\n/);
      expect(stderr).toContain("  To come back:  stigmer resume ses_1\n");
    }
  });

  it("prints one completion line outside a session", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    await runEpilogue(d.client, "", "run_1", ok);
    expect(stderr).toEqual(["\n", "✓ Run completed\n"]);
  });

  it("names the refused calls under the completion line outside a session", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    await runEpilogue(
      d.client,
      "",
      "run_1",
      folded([user("run_1", "go"), use("run_1", "c1", "execute", { permission: "deny" }), phase("run_1", "completed")]),
    );
    expect(stderr).toEqual([
      "\n",
      "✓ Run completed\n",
      "⊘ 1 call did not run: nobody could approve it.\n",
      "    execute\n",
      "  To let it run, add --approve-default allow (or allow-all).\n",
    ]);
  });

  it("names the first failed tool use's output for a failed run outside a session", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_FAILED }));
    await runEpilogue(
      d.client,
      "",
      "run_1",
      folded([
        user("run_1", "go"),
        said("run_1", 0, "Fetching."),
        use("run_1", "c1", "Bash"),
        result("run_1", "c1", "ok"),
        use("run_1", "c2", "Fetch"),
        result("run_1", "c2", "", true),
        use("run_1", "c3", "Fetch"),
        result("run_1", "c3", "connection refused", true),
        phase("run_1", "failed"),
      ]),
    );
    expect(stderr).toEqual(["\n", "✗ Run failed: connection refused\n"]);
  });

  it("finds a failed tool use inside a subagent", async () => {
    const thread = "run_1.t1";
    const d = double(finalRun({ phase: RunPhase.RUN_FAILED }));
    await runEpilogue(
      d.client,
      "",
      "run_1",
      folded([
        user("run_1", "go"),
        use("run_1", "t1", "task"),
        threadRunning("run_1", thread, "researcher"),
        use("run_1", "s1", "read", { threadId: thread }),
        result("run_1", "s1", "no such file", true, thread),
        phase("run_1", "failed"),
      ]),
    );
    expect(stderr).toEqual(["\n", "✗ Run failed: no such file\n"]);
  });

  it("falls back to the generic pointer when a failed run and its turn hold no error", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_FAILED }));
    await runEpilogue(d.client, "", "run_1", folded([user("run_1", "go"), phase("run_1", "failed")]));
    expect(stderr).toContain("✗ Run failed: Run failed (error details unavailable — check run logs)\n");
  });

  it("falls back to the generic pointer outside a session with no turn, reading no events", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_FAILED }));
    await runEpilogue(d.client, "", "run_1", ok);
    expect(stderr).toContain("✗ Run failed: Run failed (error details unavailable — check run logs)\n");
    expect(d.eventRequests).toEqual([]);
  });

  it("prints the structured output as JSON to stdout when asked, summary still on stderr", async () => {
    const d = double(finalRun({ phase: RunPhase.RUN_COMPLETED, startedAt: STARTED, completedAt: "2026-06-12T10:01:30Z" }));
    await runEpilogue(
      d.client,
      "ses_1",
      "run_1",
      folded([
        user("run_1", "go"),
        ev("run_1", { case: "stigmerAgentStructuredOutput", value: { id: "run_1.so", output: { answer: 42 } } }),
        phase("run_1", "completed"),
      ]),
      { printStructuredOutput: true },
    );
    expect(stdout).toEqual(['{\n  "answer": 42\n}\n']);
    expect(stderr.join("")).toContain("✓ Completed");
    expect(stderr.join("")).not.toContain("answer");
  });

  it("prints no structured output when not asked, when none came, or when the turn failed", async () => {
    const structured = folded([
      user("run_1", "go"),
      ev("run_1", { case: "stigmerAgentStructuredOutput", value: { id: "run_1.so", output: { answer: 42 } } }),
      phase("run_1", "completed"),
    ]);
    const done = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    await runEpilogue(done.client, "ses_1", "run_1", structured);
    expect(stdout).toEqual([]);

    const plain = double(finalRun({ phase: RunPhase.RUN_COMPLETED }));
    await runEpilogue(plain.client, "ses_1", "run_1", folded([user("run_1", "go"), phase("run_1", "completed")]), {
      printStructuredOutput: true,
    });
    expect(stdout).toEqual([]);

    const failed = double(finalRun({ phase: RunPhase.RUN_FAILED }));
    await runEpilogue(failed.client, "ses_1", "run_1", structured, { printStructuredOutput: true });
    expect(stdout).toEqual([]);
  });
});
