/**
 * Pins that a client constructed without `apiKey` or `getAccessToken` appends
 * guidance explaining how to pass a credential when the server refuses a unary
 * or streaming call as unauthenticated — while preserving `isUnauthenticated`
 * and `getErrorReason` — and leaves all other errors and credentialed clients
 * (including `getAccessToken: () => null` and `customTransport`) unchanged.
 */
import http from "node:http";
import http2, { type Http2Session } from "node:http2";
import type { AddressInfo } from "node:net";

import { Code, ConnectError } from "@connectrpc/connect";
import {
  connectNodeAdapter,
  createGrpcWebTransport,
} from "@connectrpc/connect-node";
import { create } from "@bufbuild/protobuf";
import { SessionQueryController } from "@stigmer/apis/ai/stigmer/agentic/session/v1/query_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { StreamSessionEventsResponseSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { afterEach, describe, expect, it } from "vitest";

import { Stigmer } from "../stigmer.js";
import { createNodeClient } from "../node.js";
import {
  StigmerError,
  getErrorReason,
  isUnauthenticated,
} from "../errors.js";

const HINT =
  "This client has no credential: pass apiKey with an API key (keys start stk_, for example process.env.STIGMER_API_KEY), or getAccessToken.";

const SERVER_MSG = "authentication token missing";

interface ServerBehavior {
  code?: Code;
  message?: string;
  withErrorInfo?: boolean;
  metadata?: Record<string, string>;
  succeed?: boolean;
}

function makeError(behavior: ServerBehavior): ConnectError {
  const details = behavior.withErrorInfo
    ? [
        {
          desc: ErrorInfoSchema,
          value: {
            reason: "TOKEN_MISSING",
            domain: "stigmer.ai",
            metadata: { header: "authorization" },
          },
        },
      ]
    : undefined;
  return new ConnectError(
    behavior.message ?? "",
    behavior.code,
    behavior.metadata,
    details,
  );
}

function makeHandler(getBehavior: () => ServerBehavior) {
  return connectNodeAdapter({
    routes: (router) =>
      router.service(SessionQueryController, {
        get: async () => {
          const behavior = getBehavior();
          if (behavior.succeed) {
            return create(SessionSchema, {});
          }
          throw makeError(behavior);
        },
        streamEvents: async function* () {
          const behavior = getBehavior();
          if (behavior.succeed) {
            yield create(StreamSessionEventsResponseSchema, {});
            return;
          }
          throw makeError(behavior);
        },
      }),
  });
}

async function startHttpServer(getBehavior: () => ServerBehavior) {
  const server = http.createServer(makeHandler(getBehavior));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

async function startHttp2Server(getBehavior: () => ServerBehavior) {
  const server = http2.createServer(makeHandler(getBehavior));
  const sessions = new Set<Http2Session>();
  server.on("session", (session) => {
    sessions.add(session);
    session.on("close", () => sessions.delete(session));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      for (const session of sessions) {
        session.destroy();
      }
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

async function catchError(fn: () => Promise<unknown>): Promise<StigmerError> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(StigmerError);
    return err as StigmerError;
  }
  throw new Error("expected call to throw StigmerError");
}

async function drainStream(stream: AsyncIterable<unknown>): Promise<number> {
  let count = 0;
  for await (const _ of stream) {
    count += 1;
  }
  return count;
}

describe("no-credential hint", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      await closers.pop()!();
    }
  });

  for (const [label, startServer, makeClient] of [
    [
      "Stigmer (browser transport over HTTP/1.1)",
      startHttpServer,
      (opts: {
        baseUrl: string;
        apiKey?: string;
        getAccessToken?: () => string | null;
      }) => new Stigmer({ baseUrl: opts.baseUrl, apiKey: opts.apiKey, getAccessToken: opts.getAccessToken }),
    ],
    [
      "createNodeClient (Node transport over HTTP/2)",
      startHttp2Server,
      (opts: {
        baseUrl: string;
        apiKey?: string;
        getAccessToken?: () => string | null;
      }) => createNodeClient(opts),
    ],
  ] as const) {
    describe(label, () => {
      it("adds hint and preserves code, ErrorInfo, and metadata on unary and streaming refusals with no credential", async () => {
        const behavior: ServerBehavior = {
          code: Code.Unauthenticated,
          message: SERVER_MSG,
          withErrorInfo: true,
          metadata: { "x-request-id": "req-123" },
        };
        const srv = await startServer(() => behavior);
        closers.push(srv.close);

        const client = makeClient({ baseUrl: srv.baseUrl });

        const unaryErr = await catchError(() => client.session.get("sess-1"));
        expect(isUnauthenticated(unaryErr)).toBe(true);
        expect(unaryErr.message).toBe(`${SERVER_MSG}. ${HINT}`);
        expect(getErrorReason(unaryErr)).toEqual({
          reason: "TOKEN_MISSING",
          domain: "stigmer.ai",
          metadata: { header: "authorization" },
        });
        expect(unaryErr.cause).toBeInstanceOf(ConnectError);
        expect(
          (unaryErr.cause as ConnectError).metadata.get("x-request-id"),
        ).toBe("req-123");

        const streamErr = await catchError(() =>
          drainStream(client.session.streamEvents({ sessionId: "sess-1" })),
        );
        expect(isUnauthenticated(streamErr)).toBe(true);
        expect(streamErr.message).toBe(`${SERVER_MSG}. ${HINT}`);
        expect(getErrorReason(streamErr)).toEqual({
          reason: "TOKEN_MISSING",
          domain: "stigmer.ai",
          metadata: { header: "authorization" },
        });
      });

      it("uses only the hint when the server sends an empty unauthenticated message", async () => {
        const behavior: ServerBehavior = {
          code: Code.Unauthenticated,
          message: "",
        };
        const srv = await startServer(() => behavior);
        closers.push(srv.close);

        const client = makeClient({ baseUrl: srv.baseUrl });

        const unaryErr = await catchError(() => client.session.get("sess-1"));
        expect(isUnauthenticated(unaryErr)).toBe(true);
        expect(unaryErr.message).toBe(HINT);
      });

      it("does not add hint when apiKey is configured", async () => {
        const behavior: ServerBehavior = {
          code: Code.Unauthenticated,
          message: SERVER_MSG,
        };
        const srv = await startServer(() => behavior);
        closers.push(srv.close);

        const client = makeClient({
          baseUrl: srv.baseUrl,
          apiKey: "stk_test_123",
        });

        const unaryErr = await catchError(() => client.session.get("sess-1"));
        expect(isUnauthenticated(unaryErr)).toBe(true);
        expect(unaryErr.message).toBe(SERVER_MSG);

        const streamErr = await catchError(() =>
          drainStream(client.session.streamEvents({ sessionId: "sess-1" })),
        );
        expect(isUnauthenticated(streamErr)).toBe(true);
        expect(streamErr.message).toBe(SERVER_MSG);
      });

      it("does not add hint when getAccessToken is configured even if it returns null", async () => {
        const behavior: ServerBehavior = {
          code: Code.Unauthenticated,
          message: SERVER_MSG,
        };
        const srv = await startServer(() => behavior);
        closers.push(srv.close);

        const client = makeClient({
          baseUrl: srv.baseUrl,
          getAccessToken: () => null,
        });

        const unaryErr = await catchError(() => client.session.get("sess-1"));
        expect(isUnauthenticated(unaryErr)).toBe(true);
        expect(unaryErr.message).toBe(SERVER_MSG);

        const streamErr = await catchError(() =>
          drainStream(client.session.streamEvents({ sessionId: "sess-1" })),
        );
        expect(isUnauthenticated(streamErr)).toBe(true);
        expect(streamErr.message).toBe(SERVER_MSG);
      });

      it("does not add hint for non-unauthenticated error codes", async () => {
        const behavior: ServerBehavior = {
          code: Code.PermissionDenied,
          message: "forbidden",
        };
        const srv = await startServer(() => behavior);
        closers.push(srv.close);

        const client = makeClient({ baseUrl: srv.baseUrl });

        const unaryErr = await catchError(() => client.session.get("sess-1"));
        expect(isUnauthenticated(unaryErr)).toBe(false);
        expect(unaryErr.code).toBe("permission-denied");
        expect(unaryErr.message).toBe("forbidden");

        const streamErr = await catchError(() =>
          drainStream(client.session.streamEvents({ sessionId: "sess-1" })),
        );
        expect(isUnauthenticated(streamErr)).toBe(false);
        expect(streamErr.code).toBe("permission-denied");
        expect(streamErr.message).toBe("forbidden");
      });

      it("passes successful unary and streaming responses through unchanged", async () => {
        const behavior: ServerBehavior = {
          succeed: true,
        };
        const srv = await startServer(() => behavior);
        closers.push(srv.close);

        const client = makeClient({ baseUrl: srv.baseUrl });

        const session = await client.session.get("sess-1");
        expect(session).toBeDefined();

        const count = await drainStream(
          client.session.streamEvents({ sessionId: "sess-1" }),
        );
        expect(count).toBe(1);
      });
    });
  }

  it("does not add hint when a customTransport is provided without credentials", async () => {
    const behavior: ServerBehavior = {
      code: Code.Unauthenticated,
      message: SERVER_MSG,
    };
    const srv = await startHttp2Server(() => behavior);
    closers.push(srv.close);

    const client = new Stigmer({
      baseUrl: srv.baseUrl,
      customTransport: createGrpcWebTransport({
        baseUrl: srv.baseUrl,
        httpVersion: "2",
      }),
    });

    const unaryErr = await catchError(() => client.session.get("sess-1"));
    expect(isUnauthenticated(unaryErr)).toBe(true);
    expect(unaryErr.message).toBe(SERVER_MSG);
  });
});
