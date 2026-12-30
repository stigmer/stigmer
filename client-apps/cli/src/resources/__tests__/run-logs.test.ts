// Tests for `streamRunLogs --follow`: prints the run's events and closes the
// underlying event stream (via an own AbortController joined with the caller's
// signal) when the run ends, when the follow fails, and when the caller aborts.

import { Code, ConnectError } from "@connectrpc/connect";
import type { SessionEvent } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import type { StreamSessionEventsResponse } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import type { Stigmer } from "@stigmer/client";
import { describe, expect, it } from "vitest";
import { frameOf, phase, said, user } from "../__test-utils__/session-events.js";
import { streamRunLogs } from "../run-logs.js";

const RUN_ID = "run_a";
const SESSION_ID = "ses_1";

// A stream that yields `events`, then waits until its signal aborts.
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
  streamEvents: (request: unknown, signal?: AbortSignal) => AsyncIterable<StreamSessionEventsResponse>,
  listed: SessionEvent[] = [],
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
  it("prints the run's events and aborts the stream signal once the run ends", async () => {
    const seen: { signal?: AbortSignal } = {};
    const lines: string[] = [];
    const client = fakeClient(held([user(RUN_ID, "hi"), said(RUN_ID, 0, "hello"), phase(RUN_ID, "completed")], seen));

    await streamRunLogs(
      client,
      { runId: RUN_ID, follow: true },
      new AbortController().signal,
      { out: { write: (line) => lines.push(line) }, colorize: false },
    );

    const output = lines.join("");
    expect(output).toContain("hi");
    expect(output).toContain("hello");
    expect(output).toContain("[end] run completed");
    expect(seen.signal?.aborted).toBe(true);
  });

  it("aborts the stream signal when the follow throws", async () => {
    const seen: { signal?: AbortSignal } = {};
    const client = fakeClient(async function* (_request: unknown, signal?: AbortSignal) {
      seen.signal = signal;
      yield frameOf(user(RUN_ID, "hi"));
      throw new ConnectError("permission denied", Code.PermissionDenied);
    });

    await expect(
      streamRunLogs(
        client,
        { runId: RUN_ID, follow: true },
        new AbortController().signal,
        { out: { write: () => {} }, colorize: false },
      ),
    ).rejects.toThrow("permission denied");

    expect(seen.signal?.aborted).toBe(true);
  });

  it("aborts the stream signal when the caller signal aborts", async () => {
    const seen: { signal?: AbortSignal } = {};
    const caller = new AbortController();
    const client = fakeClient(held([user(RUN_ID, "hi")], seen));

    const done = streamRunLogs(
      client,
      { runId: RUN_ID, follow: true },
      caller.signal,
      { out: { write: () => {} }, colorize: false },
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    caller.abort();
    await done;

    expect(seen.signal?.aborted).toBe(true);
  });
});
