// Unit arms for the Run support seams.
// - The phase polls: a timeout names the run, the label awaited, the distinct
//   phases the poll saw in order, the status error and the stop cause, and
//   awaitPhase labels its wait with the phase it awaits.
// - pushFixturePlugin: it pushes a one-server plugin on the fixture surface
//   it was given and returns the installed plugin only when its status
//   lists that one server at the surface's URL with no sign-in; anything
//   else is red at the helper, and the plugin's delete is deferred either
//   way.
// - interruptRunSession: it interrupts the session the run's target names.
// - awaitRunThatRead: a send that started a turn answers that run at once; a
//   queued one is followed in the session's log until a turn's copy of the
//   message carries a run, and a timeout names the message and session.
// Pure: hand-built resources and stubbed clients, no target.
// Domain: conformance support (execution engine).
import { create } from "@bufbuild/protobuf";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { type Plugin, PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { describe, expect, it, vi } from "vitest";
import type { ConformanceClients } from "../../harness/clients";
import { FixtureTracker } from "../../harness/fixtures";
import { DESTRUCTIVE_ECHO_TOOL_NAME, ECHO_TOOL_NAME, type McpToolFixture } from "../../harness/mcp-server";
import { SendMessageResponseSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import { SessionEventSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import { awaitPhase, awaitRunThatRead, interruptRunSession, pollExecution, pushFixturePlugin } from "../runs";

// A plugin as push answers it: one server entry at `url`, signed in or not.
function installed(url: string, oauthOnly = false): Plugin {
  return create(PluginSchema, {
    metadata: { id: "plg_unit", org: "org-unit", slug: "plugin-unit" },
    status: {
      mcpServers: [
        {
          name: "tools",
          transport: { case: "http", value: { url } },
          ...(oauthOnly ? { signIn: { oauthOnly: true } } : {}),
        },
      ],
    },
  });
}

// Stubbed clients and fixture: push answers `answer`, and every call is recorded.
function stubs(answer: (url: string) => Plugin) {
  const url = vi.fn((tools?: readonly string[]) => `http://127.0.0.1:1/mcp/${(tools ?? []).join(",")}`);
  const push = vi.fn(async () => answer(url.mock.results[0]?.value as string));
  const deletePlugin = vi.fn(async () => create(PluginSchema, {}));
  const clients = { pluginCommand: { push, delete: deletePlugin } } as unknown as ConformanceClients;
  const mcp = { url } as unknown as McpToolFixture;
  return { clients, mcp, push, deletePlugin, url };
}

describe("pushFixturePlugin", () => {
  const tools = [ECHO_TOOL_NAME, DESTRUCTIVE_ECHO_TOOL_NAME] as const;

  it("pushes a plugin on the given surface and returns it when its one server is listed at that URL", async () => {
    const s = stubs((url) => installed(url));
    const fixtures = new FixtureTracker();

    const result = await pushFixturePlugin(s.clients, s.mcp, fixtures, { org: "org-unit", name: "plugin-unit", tools: [...tools] });

    expect(result.metadata?.id).toBe("plg_unit");
    expect(s.url).toHaveBeenCalledWith([...tools]);
    expect(s.push).toHaveBeenCalledWith(expect.objectContaining({ org: "org-unit", artifact: expect.any(Uint8Array) }));
    await fixtures.cleanup();
    expect(s.deletePlugin).toHaveBeenCalledWith({ value: "plg_unit" });
  });

  it("is red when the install completed the server with a sign-in, and still defers the delete", async () => {
    const s = stubs((url) => installed(url, true));
    const fixtures = new FixtureTracker();

    await expect(
      pushFixturePlugin(s.clients, s.mcp, fixtures, { org: "org-unit", name: "plugin-unit", tools: [...tools] }),
    ).rejects.toThrow("lists its one server at the fixture's surface");
    await fixtures.cleanup();
    expect(s.deletePlugin).toHaveBeenCalledTimes(1);
  });

  it("is red when the server is listed at another address", async () => {
    const s = stubs(() => installed("http://127.0.0.1:2/mcp/echo"));

    await expect(
      pushFixturePlugin(s.clients, s.mcp, new FixtureTracker(), { org: "org-unit", name: "plugin-unit", tools: [...tools] }),
    ).rejects.toThrow("lists its one server at the fixture's surface");
  });
});

// A query client whose get answers each of `answers` in turn, then the last
// one for good.
function queryAnswering(answers: Run[]) {
  const get = vi.fn(async () => answers[Math.min(get.mock.calls.length - 1, answers.length - 1)] as Run);
  const clients = { agentExecutionQuery: { get } } as unknown as ConformanceClients;
  return { clients, get };
}

function atPhase(phase: RunPhase, extra: { error?: string; stopCause?: string } = {}): Run {
  return create(RunSchema, {
    metadata: { id: "run_unit" },
    status: { phase, error: extra.error ?? "", stopCause: extra.stopCause ?? "" },
  });
}

describe("pollExecution", () => {
  it("times out with the distinct phases it saw in order, the status error and the stop cause", async () => {
    const { clients, get } = queryAnswering([
      atPhase(RunPhase.RUN_PENDING),
      atPhase(RunPhase.RUN_PENDING),
      atPhase(RunPhase.RUN_IN_PROGRESS, { error: "provider refused", stopCause: "model_error" }),
    ]);
    // Long enough for at least three polls on a loaded machine; the predicate
    // never holds, so the run always ends at the deadline.
    await expect(
      pollExecution(clients, "run_unit", () => false, { timeoutMs: 1000, pollMs: 1, label: "the unit predicate" }),
    ).rejects.toThrow(
      "execution run_unit did not satisfy the unit predicate within 1000ms " +
        '(observed phases: RUN_PENDING -> RUN_IN_PROGRESS; status.error: "provider refused"; ' +
        'stop_cause: "model_error")',
    );
    expect(get).toHaveBeenCalledWith({ value: "run_unit" });
  });

  it("reads an absent phase as RUN_PHASE_UNSPECIFIED", async () => {
    const { clients } = queryAnswering([create(RunSchema, {})]);
    await expect(pollExecution(clients, "run_unit", () => false, { timeoutMs: 1, pollMs: 1 })).rejects.toThrow(
      'did not satisfy the predicate within 1ms (observed phases: RUN_PHASE_UNSPECIFIED; status.error: ""; stop_cause: "")',
    );
  });

  it("keeps the phase of a first poll whose answer lands after the deadline", async () => {
    const answered = atPhase(RunPhase.RUN_IN_PROGRESS);
    const get = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return answered;
    });
    const clients = { agentExecutionQuery: { get } } as unknown as ConformanceClients;
    await expect(pollExecution(clients, "run_unit", () => false, { timeoutMs: 0, pollMs: 1 })).rejects.toThrow(
      'did not satisfy the predicate within 0ms (observed phases: RUN_IN_PROGRESS; status.error: ""; stop_cause: "")',
    );
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe("awaitPhase", () => {
  it("returns the run once it reaches the phase", async () => {
    const completed = atPhase(RunPhase.RUN_COMPLETED);
    const { clients } = queryAnswering([completed]);
    await expect(awaitPhase(clients, "run_unit", RunPhase.RUN_COMPLETED, { timeoutMs: 1, pollMs: 1 })).resolves.toBe(
      completed,
    );
  });

  it("labels its timeout with the phase it awaited", async () => {
    const { clients } = queryAnswering([atPhase(RunPhase.RUN_IN_PROGRESS)]);
    await expect(
      awaitPhase(clients, "run_unit", RunPhase.RUN_WAITING_FOR_APPROVAL, { timeoutMs: 1, pollMs: 1 }),
    ).rejects.toThrow("did not satisfy phase RUN_WAITING_FOR_APPROVAL within 1ms");
  });
});

describe("interruptRunSession", () => {
  it("interrupts the session the run's target names", async () => {
    const run = create(RunSchema, { metadata: { id: "run_unit" }, spec: { target: { case: "sessionId", value: "ses_unit" } } });
    const get = vi.fn(async () => run);
    const interrupt = vi.fn(async () => ({}));
    const clients = { agentExecutionQuery: { get }, sessionCommand: { interrupt } } as unknown as ConformanceClients;
    await interruptRunSession(clients, "run_unit");
    expect(get).toHaveBeenCalledWith({ value: "run_unit" });
    expect(interrupt).toHaveBeenCalledWith({ sessionId: "ses_unit" });
  });
});

describe("awaitRunThatRead", () => {
  const message = (runId: string) =>
    create(SessionEventSchema, { runId, event: { case: "userMessage", value: { id: "sevt_q" } } });

  it("answers the turn a send started at once, reading nothing", async () => {
    const listEvents = vi.fn();
    const clients = { sessionQuery: { listEvents } } as unknown as ConformanceClients;
    const sent = create(SendMessageResponseSchema, { run: { metadata: { id: "run_started" } } });
    expect(await awaitRunThatRead(clients, "ses_unit", sent)).toBe("run_started");
    expect(listEvents).not.toHaveBeenCalled();
  });

  it("follows a queued message until a turn's copy of it carries a run", async () => {
    const pages = [[message("")], [message(""), message("run_reader")]];
    const listEvents = vi.fn(async () => ({ events: pages.shift() ?? [] }));
    const clients = { sessionQuery: { listEvents } } as unknown as ConformanceClients;
    const sent = create(SendMessageResponseSchema, { message: message("") });
    expect(await awaitRunThatRead(clients, "ses_unit", sent, { timeoutMs: 1000, pollMs: 1 })).toBe("run_reader");
  });

  it("names the message and the session when no turn reads it in time", async () => {
    const clients = { sessionQuery: { listEvents: vi.fn(async () => ({ events: [message("")] })) } } as unknown as ConformanceClients;
    const sent = create(SendMessageResponseSchema, { message: message("") });
    await expect(awaitRunThatRead(clients, "ses_unit", sent, { timeoutMs: 1, pollMs: 1 })).rejects.toThrow(
      "no turn read the queued message sevt_q of session ses_unit within 1ms",
    );
  });
});
