import { Code, ConnectError } from "@connectrpc/connect";
import type { SessionEvent } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import type { StreamSessionEventsResponse } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import type { Stigmer } from "@stigmer/client";
import { describe, expect, it } from "vitest";
import { frameOf, phase, said, user } from "../__test-utils__/session-events.js";
import { streamRunLogs } from "../run-logs.js";

const RUN_ID = "run_logs_1";
const SESSION_ID = "ses_1";

// A source that yields `events`, then waits until its signal aborts.
function held(events: SessionEvent[], seen: { signal?: AbortSignal }) {
  return async function* (_request: unknown, signal?: AbortSignal): AsyncIterable<StreamSessionEventsResponse> {
    seen.signal = signal;
    for (const event of events) yield frameOf(event);
    await new Promise((_resolve, reject) =>
      signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }),
    );
  };
}

function fakeClient(
  listed: SessionEvent[],
  streamEvents: (request: unknown, signal?: AbortSignal) => AsyncIterable<StreamSessionEventsResponse>,
): Stigmer {
  return {
    run: {
      get: async () => ({
        metadata: { id: RUN_ID },
        spec: { target: { case: "sessionId", value: SESSION_ID } },
      }),
    },
    session: {
      listEvents: async () => ({ events: listed, nextPageToken: "" }),
      streamEvents,
    },
  } as unknown as Stigmer;
}

describe("streamRunLogs", () => {
  it("aborts the follow stream when the followed run ends", async () => {
    const seen: { signal?: AbortSignal } = {};
    const caller = new AbortController();
    const lines: string[] = [];
    const client = fakeClient(
      [user(RUN_ID, "hello")],
      held([said(RUN_ID, 0, "done"), phase(RUN_ID, "completed")], seen),
    );

    await streamRunLogs(
      client,
      { runId: RUN_ID, follow: true },
      caller.signal,
      { out: { write: (line) => lines.push(line) }, colorize: false },
    );

    const output = lines.join("");
    expect(output).toContain("hello");
    expect(output).toContain("done");
    expect(output).toContain("run completed");
    expect(seen.signal?.aborted).toBe(true);
    expect(caller.signal.aborted).toBe(false);
  });

  it("aborts the follow stream when reading fails", async () => {
    const seen: { signal?: AbortSignal } = {};
    const caller = new AbortController();
    const client = fakeClient(
      [user(RUN_ID, "hello")],
      async function* (_request: unknown, signal?: AbortSignal) {
        seen.signal = signal;
        yield frameOf(said(RUN_ID, 0, "partial"));
        throw new ConnectError("session not found", Code.NotFound);
      },
    );

    await expect(
      streamRunLogs(
        client,
        { runId: RUN_ID, follow: true },
        caller.signal,
        { out: { write: () => {} }, colorize: false },
      ),
    ).rejects.toThrow("session not found");

    expect(seen.signal?.aborted).toBe(true);
  });

  it("aborts the follow stream when the caller aborts (Ctrl-C)", async () => {
    const seen: { signal?: AbortSignal } = {};
    const caller = new AbortController();
    const client = fakeClient(
      [user(RUN_ID, "hello")],
      async function* (_request: unknown, signal?: AbortSignal) {
        seen.signal = signal;
        yield frameOf(said(RUN_ID, 0, "working"));
        caller.abort();
        await new Promise((_resolve, reject) =>
          signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }),
        );
      },
    );

    await streamRunLogs(
      client,
      { runId: RUN_ID, follow: true },
      caller.signal,
      { out: { write: () => {} }, colorize: false },
    );

    expect(seen.signal?.aborted).toBe(true);
  });
});
