// The `--json-schema` stdout contract, end to end over the real stream
// dispatch and epilogue (only the headless driver, the terminal probe and
// the download are doubles): off a terminal the agent's messages go to
// stderr and stdout holds the structured output alone, so redirecting
// stdout to a file captures JSON a script can parse. Without the flag the
// messages stay on stdout, as they always have. In json mode nothing
// moves: the structured output is the stigmer.agent.structured_output
// NDJSON line among the other events, and it is not printed a second time.

import { create } from "@bufbuild/protobuf";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { SessionEvent } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import { foldSession, type Stigmer } from "@stigmer/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ev, phase, said, user } from "../../__test-utils__/session-events.js";
import type { HeadlessStreamDeps } from "../../stream/headless.js";
import type { StreamDeps } from "../stream.js";

const headless = vi.hoisted(() => ({ runHeadlessStream: vi.fn() }));
const download = vi.hoisted(() => ({ downloadRunOutputs: vi.fn() }));

vi.mock("../../stream/headless.js", () => headless);
vi.mock("../../stream/ink.js", () => ({ runInkSession: vi.fn() }));
vi.mock("../../stream/tty.js", () => ({ isInkSupported: () => false, canAskByLine: () => false }));
vi.mock("../../stream/ask-line.js", () => ({ openLineAsker: vi.fn() }));
vi.mock("../../download.js", () => download);

import { streamAgentRun } from "../stream.js";

const EVENTS: SessionEvent[] = [
  user("run_1", "what is the answer?"),
  said("run_1", 0, "Working on it."),
  ev("run_1", { case: "stigmerAgentStructuredOutput", value: { id: "run_1.so", output: { answer: 42 } } }),
  phase("run_1", "completed"),
];

const client = {
  run: {
    get: async () => create(RunSchema, { metadata: { id: "run_1" }, status: { phase: RunPhase.RUN_COMPLETED } }),
    getRunUsageReport: async () => ({ aggregate: { totalTokens: 0n, llmCallCount: 0 } }),
  },
} as unknown as Stigmer;

function deps(overrides: Partial<StreamDeps> = {}): StreamDeps {
  return {
    client,
    sessionId: "ses_1",
    runId: "run_1",
    org: "acme",
    mode: "",
    approveDefault: "allow",
    personCanAnswer: false,
    outputMode: "inline",
    header: { agentName: "Helper", sessionId: "ses_1", model: "", mode: "", workspaces: [] },
    ...overrides,
  };
}

let stdout: string[];
let stderr: string[];

beforeEach(() => {
  vi.stubEnv("NO_COLOR", "1");
  stdout = [];
  stderr = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr.push(String(chunk));
    return true;
  });
  // The driver double plays the turn through the renderer the dispatch
  // chose, event by event and fold by fold, then hands the folded turn
  // over the way the real driver does.
  headless.runHeadlessStream.mockImplementation(async (d: HeadlessStreamDeps) => {
    for (let i = 1; i <= EVENTS.length; i++) {
      const event = EVENTS[i - 1] as SessionEvent;
      d.renderer.event(event);
      d.renderer.fold(foldSession(EVENTS.slice(0, i)));
    }
    const turn = foldSession(EVENTS).turns[0];
    return { phase: "completed", error: "", turn, waitingOnHost: [] };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("a --json-schema run off a terminal", () => {
  it("leaves stdout holding only the structured output, so a redirect parses as JSON", async () => {
    await streamAgentRun(deps({ structuredOutput: true }));

    // What `> result.json` would capture: the data, and nothing else.
    expect(JSON.parse(stdout.join(""))).toEqual({ answer: 42 });
    expect(stdout.join("")).not.toContain("Working on it.");
    // The agent's messages are not lost; they join the status on stderr.
    expect(stderr.join("")).toContain("Working on it.");
    expect(stderr.join("")).toContain("✓ Completed");
  });

  it("keeps the agent's messages on stdout without the flag", async () => {
    await streamAgentRun(deps());

    expect(stdout.join("")).toBe("Working on it.\n");
    expect(stderr.join("")).not.toContain("Working on it.");
  });

  it("in json mode keeps every event on stdout, the structured output among them, printed once", async () => {
    await streamAgentRun(deps({ structuredOutput: true, outputMode: "json" }));

    const lines = stdout.join("").trimEnd().split("\n").map((line) => JSON.parse(line) as { type: string; output?: unknown });
    expect(lines.map((line) => line.type)).toEqual([
      "user.message",
      "agent.message",
      "stigmer.agent.structured_output",
      "stigmer.run.status",
    ]);
    expect(lines[2]?.output).toEqual({ answer: 42 });
    expect(stderr.join("")).not.toContain("Working on it.");
  });
});
