/**
 * Pins what a caller sees after aborting the signal it gave a stream: always a
 * `StigmerError` with the code `cancelled` and the abort reason's own message,
 * so an app can tell its own cancellation from a failure. Both clients run the
 * same cases against a real server, because their transports report an abort
 * differently, and differently again before and after the first event.
 *
 * Also pins the other side: an error nobody aborted for keeps its code,
 * details, metadata and message.
 */
import http from "node:http";
import http2, { type Http2Session } from "node:http2";
import type { AddressInfo } from "node:net";

import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { SessionQueryController } from "@stigmer/apis/ai/stigmer/agentic/session/v1/query_pb";
import { StreamSessionEventsResponseSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StigmerError, getErrorReason } from "../errors.js";
import { createNodeClient } from "../node.js";
import { Stigmer } from "../stigmer.js";

interface ServerBehavior {
  /** Events to send before going quiet. */
  events: number;
  /** Thrown after the events; without it the stream stays open until the caller leaves. */
  error?: ConnectError;
  /** Ends the stream right after the events instead. */
  ends?: boolean;
  /** Called once the request has reached the handler. */
  onRequest?: () => void;
}

function makeHandler(behavior: ServerBehavior) {
  return connectNodeAdapter({
    routes: (router) =>
      router.service(SessionQueryController, {
        streamEvents: async function* (_request, context) {
          behavior.onRequest?.();
          for (let i = 0; i < behavior.events; i++) {
            yield create(StreamSessionEventsResponseSchema, {});
          }
          if (behavior.error) throw behavior.error;
          if (!behavior.ends && !context.signal.aborted) {
            await new Promise((resolve) => context.signal.addEventListener("abort", resolve));
          }
        },
      }),
  });
}

async function startHttpServer(behavior: ServerBehavior) {
  const server = http.createServer(makeHandler(behavior));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

async function startHttp2Server(behavior: ServerBehavior) {
  const server = http2.createServer(makeHandler(behavior));
  const sessions = new Set<Http2Session>();
  server.on("session", (session) => {
    sessions.add(session);
    session.on("close", () => sessions.delete(session));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const session of sessions) session.destroy();
      }),
  };
}

/** Every error reachable from `error` through `cause`, itself excluded. */
function causes(error: Error): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error.cause;
  while (current !== undefined) {
    chain.push(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  return chain;
}

/** Reads the stream to its end and returns what it threw. */
async function readUntilError(
  stream: AsyncIterable<unknown>,
  onEvent?: () => void,
): Promise<StigmerError> {
  try {
    for await (const _ of stream) onEvent?.();
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(StigmerError);
    return error as StigmerError;
  }
  throw new Error("expected the stream to throw");
}

const RUNTIME_MESSAGE = (AbortSignal.abort().reason as Error).message;

const REASONS: ReadonlyArray<[label: string, reason: unknown, message: string]> = [
  ["a plain abort()", undefined, RUNTIME_MESSAGE],
  ["an Error as the reason", new Error("navigated away"), "navigated away"],
  ["a string as the reason", "navigated away", "navigated away"],
  ["a TimeoutError as the reason", new DOMException("took too long", "TimeoutError"), "took too long"],
  ["an Error with no message as the reason", new Error(""), RUNTIME_MESSAGE],
  ["a message that looks like a code prefix", new Error("[tab 2] closed"), "[tab 2] closed"],
  [
    "another call's error as the reason",
    new ConnectError("the other call failed", Code.Internal),
    "the other call failed",
  ],
];

describe("a stream whose signal the caller aborts", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) await closers.pop()!();
  });

  for (const [label, startServer, makeClient] of [
    [
      "Stigmer (browser transport over HTTP/1.1)",
      startHttpServer,
      (baseUrl: string) => new Stigmer({ baseUrl, apiKey: "stk_test" }),
    ],
    [
      "createNodeClient (Node transport over HTTP/2)",
      startHttp2Server,
      (baseUrl: string) => createNodeClient({ baseUrl, apiKey: "stk_test" }),
    ],
  ] as const) {
    describe(label, () => {
      async function connect(behavior: ServerBehavior) {
        const server = await startServer(behavior);
        closers.push(server.close);
        return makeClient(server.baseUrl);
      }

      it.each(REASONS)("is cancelled before the first event by %s", async (_label, reason, message) => {
        const controller = new AbortController();
        const client = await connect({ events: 0, onRequest: () => controller.abort(reason) });

        const error = await readUntilError(
          client.session.streamEvents({ sessionId: "ses_1" }, controller.signal),
        );

        expect(error).toMatchObject({ code: "cancelled", connectCode: Code.Canceled, message });
      });

      it.each(REASONS)("is cancelled after an event by %s", async (_label, reason, message) => {
        const controller = new AbortController();
        const client = await connect({ events: 1 });

        let events = 0;
        const error = await readUntilError(
          client.session.streamEvents({ sessionId: "ses_1" }, controller.signal),
          () => {
            events += 1;
            controller.abort(reason);
          },
        );

        expect(events).toBe(1);
        expect(error).toMatchObject({ code: "cancelled", connectCode: Code.Canceled, message });
      });

      it("is cancelled when the server had already ended the stream", async () => {
        const controller = new AbortController();
        const client = await connect({ events: 1, ends: true });

        const error = await readUntilError(
          client.session.streamEvents({ sessionId: "ses_1" }, controller.signal),
          () => controller.abort(new Error("navigated away")),
        );

        expect(error).toMatchObject({ code: "cancelled", message: "navigated away" });
      });

      it("is cancelled when the signal was aborted before the call", async () => {
        const client = await connect({ events: 0 });

        const error = await readUntilError(
          client.session.streamEvents({ sessionId: "ses_1" }, AbortSignal.abort(new Error("navigated away"))),
        );

        expect(error).toMatchObject({ code: "cancelled", message: "navigated away" });
      });

      it("is cancelled by AbortSignal.timeout()", async () => {
        const client = await connect({ events: 0 });
        const signal = AbortSignal.timeout(50);

        const error = await readUntilError(client.session.streamEvents({ sessionId: "ses_1" }, signal));

        expect(error).toMatchObject({ code: "cancelled", message: (signal.reason as Error).message });
      });

      it.each([
        ["before the first event", 0],
        ["after an event", 1],
      ])("keeps the caller's own error reachable through cause, %s", async (_label, events) => {
        const reason = new Error("navigated away");
        const controller = new AbortController();
        const client = await connect({
          events,
          onRequest: () => {
            if (events === 0) controller.abort(reason);
          },
        });

        const error = await readUntilError(
          client.session.streamEvents({ sessionId: "ses_1" }, controller.signal),
          () => controller.abort(reason),
        );

        expect(causes(error)).toContain(reason);
      });

      it.each([
        ["before the first event", 0],
        ["after an event", 1],
      ])("leaves a server error alone when nobody aborted, %s", async (_label, events) => {
        const client = await connect({
          events,
          error: new ConnectError("no such session", Code.NotFound, { "x-request-id": "req-1" }, [
            { desc: ErrorInfoSchema, value: { reason: "SESSION_GONE", domain: "stigmer.ai", metadata: {} } },
          ]),
        });

        const error = await readUntilError(
          client.session.streamEvents({ sessionId: "ses_1" }, new AbortController().signal),
        );

        expect(error).toMatchObject({ code: "not-found", message: "no such session" });
        expect(getErrorReason(error)).toMatchObject({ reason: "SESSION_GONE" });
        expect((error.cause as ConnectError).metadata.get("x-request-id")).toBe("req-1");
      });
    });
  }
});

describe("an abort reason with no message", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["an Error", new Error("")],
    ["a string", ""],
  ])("gets the wording of the runtime it runs in: %s", async (_label, reason) => {
    // Browsers word a plain abort() differently from Node; this is Chrome's.
    const wording = "signal is aborted without reason";
    const signal = AbortSignal.abort(reason);
    vi.spyOn(AbortSignal, "abort").mockReturnValue(
      Object.assign(new EventTarget(), {
        aborted: true,
        reason: new DOMException(wording, "AbortError"),
      }) as AbortSignal,
    );
    const client = new Stigmer({ baseUrl: "http://127.0.0.1", apiKey: "stk_test" });

    const error = await readUntilError(client.session.streamEvents({ sessionId: "ses_1" }, signal));

    expect(error).toMatchObject({ code: "cancelled", message: wording });
  });
});

describe("an error whose message is read-only", () => {
  it("reaches the caller as it was thrown", async () => {
    // A DOMException's `message` has a getter and no setter.
    const thrown = new DOMException("[blocked] by the page's policy", "NotAllowedError");
    const client = new Stigmer({
      baseUrl: "http://127.0.0.1",
      apiKey: "stk_test",
      fetch: () => Promise.reject(thrown),
    });

    const error = await readUntilError(client.session.streamEvents({ sessionId: "ses_1" }));

    expect(error).toMatchObject({ code: "unknown", message: "[blocked] by the page's policy" });
    expect(causes(error)).toContain(thrown);
  });
});
