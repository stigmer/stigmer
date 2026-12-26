// Pins runCli, stigmer-ink's work: help exits 0 and a usage error exits 2
// with the usage; a message starts a conversation with an agent or sends into
// a session through runInTerminal and exits with its outcome's code, with the
// streams, signal and options passed through; a turn that could not start
// keeps its TerminalRunError's code without a second message, and any other
// failure is written once; watching a session off a terminal returns when
// the session has loaded and its newest turn ended, with that turn's code (or
// the load failure's, or the refusal's when the server refuses the session's
// events), and settles no ask (they belong to whoever answers that session);
// a stopped watch exits 130; and a watch closed on a live terminal leaves
// every file the turn changed on the screen.
import React from "react";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { Code, ConnectError } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { RunSchema, type Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { FileReviewSet, Stigmer, Turn } from "@stigmer/client";
import type { UseSessionConversationReturn, UseSessionUsageReturn } from "@stigmer/react-core";
import { samples } from "@stigmer/react-sdk/test";
import { runCli, type CliIo } from "../cli/main.js";
import { TerminalRunError, type TerminalOutcome } from "../run/run-in-terminal.js";
import { FakeStdin, FakeStdout, screenOf, settle } from "./fake-terminal.js";
import { reviewSet } from "./session-events.js";

let turns: readonly Turn[] = [];
let isLoading = false;
let runs: readonly Run[] = [];
let streamError: Error | null = null;
let redraw: (() => void) | undefined;
let loadError: Error | null = null;
let asks: readonly unknown[] = [];
let fileReviewSets: readonly FileReviewSet[] = [];
let usageReport = { hasUsage: false } as UseSessionUsageReturn;
const answered: unknown[][] = [];

vi.mock("@stigmer/react-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stigmer/react-core")>();
  const { useEffect, useReducer, useState } = await import("react");
  return {
    ...actual,
    useSessionConversation: () => {
      redraw = useReducer((count: number) => count + 1, 0)[1];
      return ({ isLoading, loadError, streamError, turns, runs, asks, answerToolUse: async (...args: unknown[]) => void answered.push(args), fileReviewSets, fileChangeCaptures: new Map(), answeringToolUseIds: new Set(), submittingFileDecisionKeys: new Set(), fileDecisionErrors: new Map(), queued: [], activePhase: null, canSendFollowUp: false }) as unknown as UseSessionConversationReturn;
    },
    useSessionUsage: () => {
      const [usage, setUsage] = useState({ hasUsage: false } as UseSessionUsageReturn);
      useEffect(() => {
        const timer = setTimeout(() => setUsage(usageReport), 10);
        return () => clearTimeout(timer);
      }, []);
      return usage;
    },
  };
});

class Out extends EventEmitter {
  readonly columns = 100;
  readonly text: string[] = [];
  constructor(readonly isTTY = false) {
    super();
  }
  write = (chunk: string, callback?: () => void) => {
    this.text.push(chunk);
    callback?.();
    return true;
  };
}

function io(signal = new AbortController().signal): CliIo & { out: Out; err: Out } {
  const out = new Out();
  const err = new Out();
  const stdin = Object.assign(new EventEmitter(), { isTTY: false, setEncoding() {}, setRawMode() {}, ref() {}, unref() {}, read: () => null });
  return { stdin: stdin as unknown as NodeJS.ReadStream, stdout: out as unknown as NodeJS.WriteStream, stderr: err as unknown as NodeJS.WriteStream, env: {}, signal, out, err };
}

const client = { baseUrl: "http://localhost:7234" } as unknown as Stigmer;

describe("runCli", () => {
  it("prints the usage for --help and exits 0", async () => {
    const proc = io();
    expect(await runCli(["--help"], proc)).toBe(0);
    expect(proc.out.text.join("")).toContain("stigmer-ink --agent <org/slug> --message <text>");
  });

  it("refuses a usage error with exit 2 and the usage", async () => {
    const proc = io();
    expect(await runCli(["--agent", "acme"], proc)).toBe(2);
    expect(proc.err.text.join("")).toMatch(/^stigmer-ink: --agent takes org\/slug/);
  });

  it("starts a conversation with an agent and exits with the turn's code", async () => {
    const proc = io();
    const run = vi.fn(async () => ({ exitCode: 1 }) as TerminalOutcome);
    const createClient = vi.fn(() => client);
    const code = await runCli(["--agent", "acme/reviewer", "-m", "Review", "--approve-default", "approve"], { ...proc, env: { STIGMER_API_KEY: "k" } }, { createClient, run });
    expect(code).toBe(1);
    expect(createClient).toHaveBeenCalledWith({ baseUrl: "http://localhost:7234", apiKey: "k" });
    expect(run).toHaveBeenCalledWith(
      client,
      { org: "acme", sessionSpec: { agentRef: { org: "acme", slug: "reviewer" } }, message: "Review" },
      expect.objectContaining({ until: "turn", approveDefault: "approve", approveSetting: "--approve-default approve", signal: proc.signal, stdout: proc.stdout }),
    );
  });

  it("says how to come back to the session in the bin's own words, after leaving", async () => {
    const run = vi.fn(async () => ({ exitCode: 0 }) as TerminalOutcome);
    await runCli(["--agent", "acme/reviewer", "-m", "Review", "--until", "exit"], io(), { createClient: () => client, run });
    const options = (run.mock.calls[0] as unknown[])[2] as { leaveHint: (id: string) => string };
    expect(options.leaveHint("ses_9")).toBe("Come back with: stigmer-ink --session ses_9 --org acme");
  });

  it("sends into a session", async () => {
    const run = vi.fn(async () => ({ exitCode: 0 }) as TerminalOutcome);
    expect(await runCli(["--session", "ses_1", "--org", "acme", "-m", "go on"], io(), { createClient: () => client, run })).toBe(0);
    expect(run).toHaveBeenCalledWith(client, { org: "acme", sessionId: "ses_1", message: "go on" }, expect.anything());
  });

  it("keeps a start failure's code without writing it twice, and writes any other failure once", async () => {
    const quiet = io();
    const refused = vi.fn(async () => {
      throw new TerminalRunError("Could not start the run.", 3, new Error("refused"));
    });
    expect(await runCli(["-a", "acme/r", "-m", "x"], quiet, { createClient: () => client, run: refused })).toBe(3);
    expect(quiet.err.text).toEqual([]);

    const loud = io();
    const broken = vi.fn(async () => {
      throw new Error("odd");
    });
    expect(await runCli(["-a", "acme/r", "-m", "x"], loud, { createClient: () => client, run: broken })).toBe(1);
    expect(loud.err.text.join("")).toBe("stigmer-ink: Error: odd\n");
  });

  it("watches a session off a terminal until its newest turn ended", async () => {
    turns = [samples.turn({ runId: "run_a", phase: "completed" })];
    const proc = io();
    expect(await runCli(["--session", "ses_1", "--org", "acme"], proc, { createClient: () => client, run: vi.fn() })).toBe(0);
    expect(proc.out.text.join("")).toContain(samples.turn({ runId: "run_a", phase: "completed" }).answer.slice(0, 20));
  });

  it.each([
    ["its newest turn's code", () => { turns = [samples.turn({ runId: "run_a", phase: "failed" })]; }, 1],
    ["0 when it has no turns", () => {}, 0],
    ["the load failure's code", () => { loadError = new ConnectError("no such session", Code.NotFound); }, 5],
  ] as const)("waits for a session still loading off a terminal, then exits with %s", async (_name, load, exitCode) => {
    turns = [];
    isLoading = true;
    redraw = undefined;
    const proc = io();
    try {
      const watching = runCli(["--session", "ses_1", "--org", "acme"], proc, { createClient: () => client, run: vi.fn() });
      await vi.waitFor(() => expect(redraw).toBeDefined());
      await settle();
      load();
      isLoading = false;
      redraw!();
      expect(await watching).toBe(exitCode);
      expect(proc.out.text.join("")).not.toContain("Loading session");
    } finally {
      isLoading = false;
      loadError = null;
    }
  });

  it.each([
    ["its newest turn's code once that turn arrives", () => { turns = [...turns, samples.turn({ runId: "run_b", phase: "failed" })]; }, 1],
    ["the refusal's code when the server refuses the rest", () => { streamError = new ConnectError("not allowed", Code.PermissionDenied); }, 4],
  ] as const)("waits off a terminal while the turns of a long session still arrive, then exits with %s", async (_name, arrive, exitCode) => {
    turns = [samples.turn({ runId: "run_a", phase: "completed", reply: "First." })];
    runs = ["run_a", "run_b"].map((id) => create(RunSchema, { metadata: { id } }));
    redraw = undefined;
    const proc = io();
    try {
      const watching = runCli(["--session", "ses_1", "--org", "acme"], proc, { createClient: () => client, run: vi.fn() });
      await vi.waitFor(() => expect(redraw).toBeDefined());
      await settle();
      arrive();
      redraw!();
      expect(await watching).toBe(exitCode);
      expect(proc.out.text.join("")).toContain("First.");
      expect(proc.out.text.join("").includes("not allowed")).toBe(exitCode === 4);
    } finally {
      runs = [];
      streamError = null;
    }
  });

  it.each([
    ["before any turn arrives", [], ["run_a"], 4],
    ["as a session with no runs loads", [], [], 4],
    ["while its newest turn still works", [samples.turn({ runId: "run_a", phase: "running" })], ["run_a"], 4],
    ["after its newest turn ended", [samples.turn({ runId: "run_a", phase: "completed" })], ["run_a"], 0],
  ] as const)("exits a watch off a terminal whose events are refused %s", async (_name, arrived, listed, exitCode) => {
    turns = arrived;
    runs = listed.map((id) => create(RunSchema, { metadata: { id } }));
    streamError = new ConnectError("not allowed", Code.PermissionDenied);
    const proc = io();
    try {
      expect(await runCli(["--session", "ses_1", "--org", "acme"], proc, { createClient: () => client, run: vi.fn() })).toBe(exitCode);
      expect(proc.out.text.join("")).toContain("not allowed");
    } finally {
      runs = [];
      streamError = null;
    }
  });

  const refused = new ConnectError("not allowed", Code.PermissionDenied);
  it.each([
    ["130 while its newest turn still arrives", null, "running", ["run_a", "run_b"], 130],
    ["the refusal's code when the server refused the rest of its turns", refused, "failed", ["run_a", "run_b"], 4],
    ["the refusal's code when its newest turn still worked", refused, "running", ["run_a"], 4],
    ["its newest turn's code when that turn had ended", refused, "completed", ["run_a"], 0],
  ] as const)("stays open on a live terminal until the person leaves, and exits with %s", async (_name, refusal, phase, listed, exitCode) => {
    const arrived = samples.turn({ runId: "run_a", phase });
    turns = [arrived];
    runs = listed.map((id) => create(RunSchema, { metadata: { id } }));
    streamError = refusal;
    const stdin = new FakeStdin();
    const stdout = new FakeStdout(100, 40);
    let closed = false;
    try {
      const watching = runCli(
        ["--session", "ses_1", "--org", "acme"],
        { ...io(), stdin: stdin as unknown as NodeJS.ReadStream, stdout: stdout as unknown as NodeJS.WriteStream },
        { createClient: () => client, run: vi.fn() },
      ).finally(() => { closed = true; });
      await vi.waitFor(() => expect(screenOf(stdout.output())).toContain(refusal === null ? arrived.answer.slice(0, 20) : "not allowed"));
      stdin.write("\u0003");
      await vi.waitFor(() => expect(screenOf(stdout.output())).toContain("Press Ctrl+C again to leave."));
      expect(closed).toBe(false);
      stdin.write("\u0003");
      expect(await watching).toBe(exitCode);
    } finally {
      runs = [];
      streamError = null;
    }
  });

  it("says why the server refused the events when they are refused before the session has loaded", async () => {
    turns = [];
    isLoading = true;
    streamError = new ConnectError("not allowed", Code.PermissionDenied);
    redraw = undefined;
    const proc = io();
    try {
      const watching = runCli(["--session", "ses_1", "--org", "acme"], proc, { createClient: () => client, run: vi.fn() });
      await vi.waitFor(() => expect(redraw).toBeDefined());
      await settle();
      isLoading = false;
      redraw!();
      expect(await watching).toBe(4);
      expect(proc.out.text.join("")).toContain("not allowed");
      expect(proc.out.text.join("")).not.toContain("Loading session");
    } finally {
      isLoading = false;
      streamError = null;
    }
  });

  it("exits 130 for a watch stopped while its newest turn still arrives", async () => {
    turns = [samples.turn({ runId: "run_a", phase: "completed" })];
    runs = ["run_a", "run_b"].map((id) => create(RunSchema, { metadata: { id } }));
    redraw = undefined;
    const controller = new AbortController();
    try {
      const watching = runCli(["--session", "ses_1", "--org", "acme"], io(controller.signal), { createClient: () => client, run: vi.fn() });
      await vi.waitFor(() => expect(redraw).toBeDefined());
      await settle();
      controller.abort();
      expect(await watching).toBe(130);
    } finally {
      runs = [];
    }
  });

  it("exits 130 for a watch stopped mid-turn, though the session fails to load while the last frame is written", async () => {
    turns = [samples.turn({ runId: "run_a", phase: "running" })];
    const controller = new AbortController();
    const watching = runCli(
      ["--session", "ses_1", "--org", "acme"],
      { ...io(controller.signal), stdin: new FakeStdin() as unknown as NodeJS.ReadStream, stdout: new FakeStdout(100, 40) as unknown as NodeJS.WriteStream },
      { createClient: () => client, run: vi.fn() },
    );
    await settle();
    controller.abort();
    loadError = new ConnectError("no such session", Code.NotFound);
    try {
      expect(await watching).toBe(130);
    } finally {
      loadError = null;
    }
  });

  it("exits 130 when a watch is stopped", async () => {
    turns = [samples.turn({ runId: "run_a", phase: "running" })];
    const controller = new AbortController();
    const watching = runCli(["--session", "ses_1", "--org", "acme"], io(controller.signal), { createClient: () => client, run: vi.fn() });
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    expect(await watching).toBe(130);
  });

  it.each(["the person leaves", "a signal stops it"] as const)("shows a watched turn's files five at a time until %s, then every one", async (how) => {
    const files = Array.from({ length: 8 }, (_, index) => ({ id: `f${index}`, path: `src/file-${index}.ts` }));
    turns = [samples.turn({ runId: "run_a", phase: "completed" })];
    fileReviewSets = [reviewSet(files)];
    usageReport = { hasUsage: true, totalTokens: 18_400, llmCallCount: 3, primaryModel: "m1" } as UseSessionUsageReturn;
    const controller = new AbortController();
    const stdin = new FakeStdin();
    const stdout = new FakeStdout(100, 40);
    try {
      const watching = runCli(
        ["--session", "ses_1", "--org", "acme"],
        { ...io(controller.signal), stdin: stdin as unknown as NodeJS.ReadStream, stdout: stdout as unknown as NodeJS.WriteStream },
        { createClient: () => client, run: vi.fn() },
      );
      await vi.waitFor(() => expect(screenOf(stdout.output())).toContain("18.4k tokens · 3 calls · m1"));
      expect(screenOf(stdout.output())).toContain("… and 3 more");
      expect(screenOf(stdout.output())).not.toContain("file-5.ts");
      if (how === "a signal stops it") controller.abort();
      else {
        stdin.write("\u0003");
        await settle();
        stdin.write("\u0003");
      }
      expect(await watching).toBe(0);
      const screen = screenOf(stdout.output());
      for (const { path } of files) expect(screen.split(path)).toHaveLength(2);
      expect(screen).not.toContain("more");
      expect(screen.split("18.4k tokens · 3 calls · m1")).toHaveLength(2);
      expect(screen.includes("Come back with: stigmer-ink --session ses_1 --org acme")).toBe(how === "the person leaves");
    } finally {
      fileReviewSets = [];
      usageReport = { hasUsage: false } as UseSessionUsageReturn;
    }
  });

  it("exits 130 for a watch stopped mid-turn, though the turn ends while the last frame is written", async () => {
    turns = [samples.turn({ runId: "run_a", phase: "running" })];
    const controller = new AbortController();
    const stdout = new FakeStdout(100, 40);
    const watching = runCli(
      ["--session", "ses_1", "--org", "acme"],
      { ...io(controller.signal), stdin: new FakeStdin() as unknown as NodeJS.ReadStream, stdout: stdout as unknown as NodeJS.WriteStream },
      { createClient: () => client, run: vi.fn() },
    );
    await settle();
    controller.abort();
    turns = [samples.turn({ runId: "run_a", phase: "completed" })];
    expect(await watching).toBe(130);
  });

  it("exits a watch with its newest turn's code, or the load failure's", async () => {
    const quiet = { createClient: () => client, run: vi.fn() };
    turns = [samples.turn({ runId: "run_a", phase: "failed" })];
    expect(await runCli(["--session", "ses_1", "--org", "acme"], io(), quiet)).toBe(1);
    turns = [];
    loadError = new ConnectError("no such session", Code.NotFound);
    expect(await runCli(["--session", "ses_1", "--org", "acme"], io(), quiet)).toBe(5);
    loadError = new Error("connect ECONNREFUSED 127.0.0.1:7234");
    expect(await runCli(["--session", "ses_1", "--org", "acme"], io(), quiet)).toBe(3);
    loadError = null;
  });

  it("settles no ask in a watched session: it belongs to whoever answers there", async () => {
    turns = [samples.turn({ runId: "run_a", phase: "completed" })];
    asks = [samples.toolUse("execute", undefined, { runId: "run_a" })];
    answered.length = 0;
    await runCli(["--session", "ses_1", "--org", "acme"], io(), { createClient: () => client, run: vi.fn() });
    expect(answered).toEqual([]);
    asks = [];
  });
});
