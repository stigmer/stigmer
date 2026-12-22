// Pins runInTerminal (INK-06): it starts the turn, shows it, and returns when
// that turn ends with the turn's phase and the shared exit code (completed 0;
// failed, cancelled or terminated 1); `signal` and Ctrl+C return at once with
// the phase at that moment and 130; `until: "exit"` keeps the conversation
// open on a terminal until the person quits, and returns at the turn's end off
// one; however it ends on a live terminal, what stays on the screen names
// every file the turn changed; the bell is opt-in and rings on a live
// terminal; a start failure is written for a person and rejects with its exit
// code (3 with no server), and so does a session that cannot load. The view's
// conversation is a scripted store; the client is a double that creates the
// run; the streams are fakes with the TTY flags under test.
import React from "react";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { Stigmer, Turn } from "@stigmer/client";
import type { UseSessionConversationReturn, UseSessionUsageReturn } from "@stigmer/react-core";
import { samples } from "@stigmer/react-sdk/test";
import { runInTerminal, TerminalRunError } from "../run/run-in-terminal.js";
import { reviewSet } from "./session-events.js";

const RUN = "run_terminal";

const NO_USAGE = { hasUsage: false } as UseSessionUsageReturn;

/** The scripted conversation the view renders, with the store's listeners. */
const store = {
  state: {} as UseSessionConversationReturn,
  usage: NO_USAGE,
  listeners: new Set<() => void>(),
  set(next: Partial<UseSessionConversationReturn>) {
    store.state = { ...store.state, ...next };
    for (const listener of store.listeners) listener();
  },
};

vi.mock("@stigmer/react-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stigmer/react-core")>();
  const { useEffect, useState, useSyncExternalStore } = await import("react");
  return {
    ...actual,
    useSessionConversation: () =>
      useSyncExternalStore(
        (listener) => {
          store.listeners.add(listener);
          return () => store.listeners.delete(listener);
        },
        () => store.state,
      ),
    useSessionUsage: () => {
      const [usage, setUsage] = useState(NO_USAGE);
      useEffect(() => {
        const timer = setTimeout(() => setUsage(store.usage), 10);
        return () => clearTimeout(timer);
      }, []);
      return usage;
    },
  };
});

function conversation(turns: readonly Turn[], overrides: Partial<UseSessionConversationReturn> = {}): UseSessionConversationReturn {
  return {
    session: undefined,
    isLoading: false,
    loadError: null,
    turns,
    runs: [],
    activeTurn: null,
    activeRun: null,
    activePhase: null,
    isConnecting: false,
    isReconnecting: false,
    streamError: null,
    sendFollowUp: async () => {},
    canSendFollowUp: true,
    isSending: false,
    sendError: null,
    pendingUserMessage: null,
    queued: [],
    asks: [],
    answerToolUse: async () => {},
    answeringToolUseIds: new Set<string>(),
    answerError: null,
    fileReviewSets: [],
    fileChangeCaptures: new Map(),
    fileChangeProgress: undefined,
    reviewFileChanges: async () => {},
    submittingFileDecisionKeys: new Set<string>(),
    fileDecisionErrors: new Map<string, Error>(),
    fileReviewError: null,
    ...overrides,
  } as unknown as UseSessionConversationReturn;
}

class FakeStdout extends EventEmitter {
  readonly columns = 100;
  readonly rows = 40;
  readonly frames: string[] = [];
  constructor(readonly isTTY: boolean) {
    super();
  }
  write = (frame: string, callback?: () => void) => {
    this.frames.push(frame);
    callback?.();
    return true;
  };
}

class FakeStdin extends EventEmitter {
  private data: string | null = null;
  constructor(readonly isTTY: boolean) {
    super();
  }
  press(data: string) {
    this.data = data;
    this.emit("readable");
  }
  read = () => {
    const { data } = this;
    this.data = null;
    return data;
  };
  setEncoding() {}
  setRawMode() {}
  resume() {}
  pause() {}
  ref() {}
  unref() {}
}

function streams(tty: boolean) {
  return {
    stdin: new FakeStdin(tty) as unknown as NodeJS.ReadStream,
    stdout: new FakeStdout(tty) as unknown as NodeJS.WriteStream,
    stderr: new FakeStdout(false) as unknown as NodeJS.WriteStream,
    env: {},
  };
}

function clientThat(create_: () => Promise<unknown>): Stigmer {
  return {
    baseUrl: "http://localhost:7234",
    run: { create: create_ },
    session: { listEvents: async () => ({ events: [] }) },
  } as unknown as Stigmer;
}

const startsRun = () =>
  clientThat(async () => create(RunSchema, { metadata: { id: RUN }, spec: { target: { case: "sessionId", value: "ses_1" } } }));

const INPUT = { org: "acme", sessionSpec: { agentRef: { org: "acme", slug: "reviewer" } }, message: "Review this diff" };

function screenOf(stdout: NodeJS.WriteStream): string {
  const lines = [""];
  let row = 0;
  let column = 0;
  for (const [token, count, move] of (stdout as unknown as FakeStdout).frames.join("").matchAll(/\u001b\[\??([\d;]*)([A-Za-z])|\n|[^\u001b\n]+/g)) {
    if (token === "\n") {
      row += 1;
      column = 0;
      lines[row] ??= "";
    } else if (move === undefined) {
      lines[row] = lines[row]!.slice(0, column).padEnd(column) + token + lines[row]!.slice(column + token.length);
      column += token.length;
    } else if (move === "A") row -= Number(count || 1);
    else if (move === "B") row = Math.min(row + Number(count || 1), lines.length - 1);
    else if (move === "G") column = Number(count || 1) - 1;
    else if (move === "K") lines[row] = "";
    else if (!"mhlu".includes(move)) throw new Error(`screenOf does not know ${JSON.stringify(token)}`);
  }
  return lines.map((line) => line.trimEnd()).join("\n");
}

/** Lets the view render and its effects run. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

afterEach(() => {
  store.listeners.clear();
  store.usage = NO_USAGE;
});

describe("INK-06 runInTerminal returns when the turn ends", () => {
  it.each([
    ["a live terminal", true, true, {}, "false", true],
    ["the default", undefined, true, {}, "false", false],
    ["a pipe", true, false, {}, "false", false],
    ["CI", true, true, { CI: "1" }, "false", false],
    ["an explicit live environment", true, true, { CI: "false", TERM: "xterm" }, "1", true],
  ] as const)("uses the bell option for %s", async (_name, bell, tty, env, processCi, rings) => {
    vi.stubEnv("CI", processCi);
    vi.stubEnv("CONTINUOUS_INTEGRATION", "false");
    vi.stubEnv("TERM", "xterm");
    const openedAt = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(openedAt);
    try {
      const terminal = streams(tty);
      const working = samples.turn({ runId: RUN, phase: "running" });
      store.state = conversation([working]);
      const run = runInTerminal(startsRun(), INPUT, { ...terminal, bell, env });
      await tick();
      const completed = samples.turn({ runId: RUN, phase: "completed" });
      clock.mockReturnValue(openedAt + 1);
      const processedAt = new Date(openedAt + 1).toISOString();
      const startedAt = new Date(openedAt - 10_000).toISOString();
      store.set({ turns: [{
        ...completed,
        userMessage: { ...completed.userMessage!, processedAt: startedAt },
        status: { ...completed.status!, processedAt },
      }] });
      await run;
      expect((terminal.stdout as unknown as FakeStdout).frames.filter((frame) => frame.includes("\u0007")))
        .toEqual(rings ? ["\u0007"] : []);
    } finally {
      clock.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    ["completed", 0],
    ["failed", 1],
    ["cancelled", 1],
    ["terminated", 1],
  ] as const)("a %s turn returns with exit code %i", async (phase, exitCode) => {
    store.state = conversation([samples.turn({ runId: RUN, phase: "running" })]);
    const run = runInTerminal(startsRun(), INPUT, streams(true));
    await tick();
    store.set({ turns: [samples.turn({ runId: RUN, phase, reply: "Looks safe to ship." })] });
    const outcome = await run;
    expect([outcome.phase, outcome.exitCode, outcome.runId, outcome.sessionId]).toEqual([phase, exitCode, RUN, "ses_1"]);
    expect(outcome.answer).toBe("Looks safe to ship.");
  });

  it("waits for its own run's turn, not another run's that already ended", async () => {
    const earlier = samples.turn({ runId: "run_earlier", phase: "completed" });
    store.state = conversation([earlier, samples.turn({ runId: RUN, phase: "running" })]);
    const controller = new AbortController();
    const run = runInTerminal(startsRun(), INPUT, { ...streams(true), signal: controller.signal });
    await tick();
    controller.abort();
    expect(await run).toMatchObject({ runId: RUN, phase: "running", exitCode: 130 });
  });

  it("does not return for a turn marked ended before its status says how", async () => {
    store.state = conversation([{ ...samples.turn({ runId: RUN, phase: "running" }), status: undefined, ended: true } as Turn]);
    const controller = new AbortController();
    let settled = false;
    const run = runInTerminal(startsRun(), INPUT, { ...streams(true), signal: controller.signal }).then((outcome) => {
      settled = true;
      return outcome;
    });
    await tick();
    expect(settled).toBe(false);
    controller.abort();
    expect(await run).toMatchObject({ phase: "pending", exitCode: 130 });
  });

  it("returns at once when the host's signal fires, with the phase then and 130", async () => {
    store.state = conversation([samples.turn({ runId: RUN, phase: "running" })]);
    const controller = new AbortController();
    const run = runInTerminal(startsRun(), INPUT, { ...streams(true), signal: controller.signal });
    await tick();
    controller.abort();
    const outcome = await run;
    expect([outcome.phase, outcome.exitCode]).toEqual(["running", 130]);
  });

  it("detects the terminal's background for a host theme that follows it, and draws by it", async () => {
    store.state = conversation([samples.turn({ runId: RUN, phase: "running" })]);
    const seen: string[] = [];
    const theme = (background: string) => {
      seen.push(background);
      return { accent: "magenta" };
    };
    const controller = new AbortController();
    // Off a terminal nothing is asked: COLORFGBG answers.
    const run = runInTerminal(startsRun(), INPUT, { ...streams(false), env: { COLORFGBG: "0;15" }, theme, signal: controller.signal });
    await tick();
    controller.abort();
    await run;
    expect(new Set(seen)).toEqual(new Set(["light"]));
  });

  it("returns on Ctrl+C on a terminal with 130", async () => {
    store.state = conversation([samples.turn({ runId: RUN, phase: "running" })]);
    const io = streams(true);
    let settled = false;
    const run = runInTerminal(startsRun(), INPUT, { ...io, leaveHint: (id) => `Come back with: mycli resume ${id}` }).then((outcome) => {
      settled = true;
      return outcome;
    });
    await tick();
    // The first press says what leaving means and how to come back; the second leaves.
    (io.stdin as unknown as FakeStdin).press("\u0003");
    await tick();
    expect(settled).toBe(false);
    expect((io.stdout as unknown as FakeStdout).frames.join("")).toContain("Press Ctrl+C again to leave. Come back with: mycli resume ses_1");
    (io.stdin as unknown as FakeStdin).press("\u0003");
    expect((await run).exitCode).toBe(130);
  });

  it("with until exit keeps the conversation open past the turn's end on a terminal", async () => {
    store.state = conversation([samples.turn({ runId: RUN, phase: "completed" })]);
    const io = streams(true);
    let settled = false;
    const run = runInTerminal(startsRun(), INPUT, { ...io, until: "exit" }).then((outcome) => {
      settled = true;
      return outcome;
    });
    await tick();
    expect(settled).toBe(false);
    (io.stdin as unknown as FakeStdin).press("\u0003");
    await tick();
    (io.stdin as unknown as FakeStdin).press("\u0003");
    expect(await run).toMatchObject({ phase: "completed", exitCode: 0 });
  });

  const EIGHT_FILES = Array.from({ length: 8 }, (_, index) => ({ id: `f${index}`, path: `src/file-${index}.ts` }));
  const eightChanged = () => ({
    turns: [samples.turn({ runId: RUN, phase: "completed", reply: "Rounded once, at the total." })],
    fileReviewSets: [reviewSet(EIGHT_FILES)],
  });

  it("leaves a screen that names every file the turn changed when the turn ends", async () => {
    store.state = conversation([samples.turn({ runId: RUN, phase: "running", reply: "" })]);
    const io = streams(true);
    const run = runInTerminal(startsRun(), INPUT, io);
    await tick();
    store.set(eightChanged());
    expect(await run).toMatchObject({ phase: "completed", exitCode: 0, answer: "Rounded once, at the total." });
    const screen = screenOf(io.stdout);
    for (const { path } of EIGHT_FILES) expect(screen.split(path)).toHaveLength(2);
    expect(screen).toContain("8 files changed");
    expect(screen).not.toContain("more");
    expect(screen.split("Rounded once, at the total.")).toHaveLength(2);
  });

  it.each(["the person leaves", "the host's signal fires"] as const)("shows five files at a time until %s, then every one", async (how) => {
    store.state = conversation([], eightChanged());
    const io = streams(true);
    const controller = new AbortController();
    const run = runInTerminal(startsRun(), INPUT, {
      ...io,
      until: "exit",
      signal: controller.signal,
      leaveHint: (id) => `Come back with: mycli resume ${id}`,
    });
    await tick();
    expect(screenOf(io.stdout)).toContain("… and 3 more");
    expect(screenOf(io.stdout)).not.toContain("file-5.ts");
    if (how === "the host's signal fires") controller.abort();
    else {
      (io.stdin as unknown as FakeStdin).press("\u0003");
      await tick();
      (io.stdin as unknown as FakeStdin).press("\u0003");
    }
    expect(await run).toMatchObject({ phase: "completed", exitCode: 0 });
    const screen = screenOf(io.stdout);
    for (const { path } of EIGHT_FILES) expect(screen.split(path)).toHaveLength(2);
    expect(screen).not.toContain("more");
    expect(screen.includes("Come back with: mycli resume ses_1")).toBe(how === "the person leaves");
  });

  it("leaves the token usage line on the screen, though a line drawn afresh would have no count yet", async () => {
    store.state = conversation([samples.turn({ runId: RUN, phase: "running", reply: "" })]);
    store.usage = { hasUsage: true, totalTokens: 18_400, llmCallCount: 3, primaryModel: "m1" } as UseSessionUsageReturn;
    const io = streams(true);
    const run = runInTerminal(startsRun(), INPUT, io);
    await vi.waitFor(() => expect(screenOf(io.stdout)).toContain("18.4k tokens · 3 calls · m1"));
    store.set(eightChanged());
    await run;
    expect(screenOf(io.stdout).split("18.4k tokens · 3 calls · m1")).toHaveLength(2);
  });

  it("answers with the phase when the signal fired, whatever the turn does while the last frame is written", async () => {
    store.state = conversation([samples.turn({ runId: RUN, phase: "running" })]);
    const controller = new AbortController();
    const run = runInTerminal(startsRun(), INPUT, { ...streams(true), signal: controller.signal });
    await tick();
    controller.abort();
    store.set({ turns: [samples.turn({ runId: RUN, phase: "completed" })] });
    expect(await run).toMatchObject({ phase: "running", exitCode: 130 });
  });

  it("off a terminal returns at the turn's end even with until exit, writing the final frame", async () => {
    const io = streams(false);
    store.state = conversation(
      [samples.turn({ runId: "run_earlier", phase: "completed", reply: "Earlier." }), samples.turn({ runId: RUN, phase: "completed", reply: "Done." })],
      { session: { spec: { subject: "Release check" } } as never },
    );
    const outcome = await runInTerminal(startsRun(), INPUT, { ...io, until: "exit" });
    expect(outcome.exitCode).toBe(0);
    // One frame, in order: the subject, then each turn once.
    const written = (io.stdout as unknown as FakeStdout).frames.join("");
    expect(written.split("Done.").length - 1).toBe(1);
    expect(written.split("Earlier.").length - 1).toBe(1);
    expect(written.indexOf("Release check")).toBeLessThan(written.indexOf("Earlier."));
  });

  it("off a terminal settles an ask by approveDefault through the view, naming the host's setting", async () => {
    const answers: unknown[][] = [];
    const ask = samples.toolUse("execute", undefined, { runId: RUN });
    store.state = conversation([samples.turn({ runId: RUN, phase: "running" })], {
      asks: [ask],
      answerToolUse: async (...args: unknown[]) => void answers.push(args),
    });
    const io = streams(false);
    const run = runInTerminal(startsRun(), INPUT, { ...io, approveDefault: "approve", approveSetting: "--yes" });
    await tick();
    store.set({ asks: [], turns: [samples.turn({ runId: RUN, phase: "completed" })] });
    await run;
    expect(answers).toEqual([[ask.id, "allow", undefined]]);
    expect((io.stdout as unknown as FakeStdout).frames.join("")).toContain("Approved execute without asking (--yes).");
  });

  it("a turn that cannot start is written for a person and rejects with its exit code", async () => {
    const io = streams(true);
    const refused = clientThat(async () => {
      throw new ConnectError("connect ECONNREFUSED 127.0.0.1:7234", Code.Unavailable);
    });
    const error = await runInTerminal(refused, INPUT, io).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TerminalRunError);
    expect((error as TerminalRunError).exitCode).toBe(3);
    expect((error as TerminalRunError).name).toBe("TerminalRunError");
    expect((error as TerminalRunError).message).toBe("Could not start the run at http://localhost:7234. Unable to connect to the server.");
    expect((error as TerminalRunError).cause).toBeInstanceOf(ConnectError);
    const written = (io.stderr as unknown as FakeStdout).frames.join("");
    expect(written).toContain("Could not start the run at http://localhost:7234.");
    expect(written).toContain("Is the server running?");
  });

  it("a start that fails at the socket, before any RPC status, exits 3 as its words say", async () => {
    const refused = clientThat(async () => {
      throw new TypeError("fetch failed");
    });
    const error = await runInTerminal(refused, INPUT, streams(true)).catch((e: unknown) => e);
    expect((error as TerminalRunError).exitCode).toBe(3);
  });

  it("a session that cannot load rejects with its exit code", async () => {
    store.state = conversation([], { loadError: new ConnectError("no such session", Code.NotFound) });
    const error = await runInTerminal(startsRun(), INPUT, streams(false)).catch((e: unknown) => e);
    expect((error as TerminalRunError).exitCode).toBe(5);
    expect((error as TerminalRunError).message).toMatch(/^Could not load the session from http:\/\/localhost:7234\. /);
  });

  it("a session that cannot load leaves the failure on a live terminal's screen, once", async () => {
    store.state = conversation([], { loadError: new ConnectError("no such session", Code.NotFound) });
    const io = streams(true);
    await expect(runInTerminal(startsRun(), INPUT, io)).rejects.toMatchObject({ exitCode: 5 });
    expect(screenOf(io.stdout).split("Could not load the session from http://localhost:7234.")).toHaveLength(2);
  });

  it("a wait stopped before the turn's first event returns pending with 130", async () => {
    store.state = conversation([]);
    const controller = new AbortController();
    controller.abort();
    const outcome = await runInTerminal(startsRun(), INPUT, { ...streams(true), signal: controller.signal });
    expect(outcome).toMatchObject({ phase: "pending", turn: undefined, exitCode: 130, answer: "", stopCause: "", error: "", asks: [] });
  });
});
