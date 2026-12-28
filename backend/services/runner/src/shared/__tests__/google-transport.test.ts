/**
 * The runner's transport for LangChain's Google client
 * (`google-transport.ts`): the credential it adds by destination, the
 * per-attempt bound, armed until the response headers arrive, and a streamed
 * reply's function calls, handed over in one last frame while the rest passes
 * as it came. The frames have the shape Google's Gemini 3 models send; what
 * LangChain's client reads in a mended reply is `google-client.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { googleTransport } from "../google-transport.js";
import { isModelTimeout } from "../model-error.js";
import { retryDecisionOf } from "../model-retry.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash:generateContent";

describe("googleTransport", () => {
  it("adds the key in x-goog-api-key to a call to Google, over any header the client set", async () => {
    let seen: Headers | undefined;
    vi.stubGlobal("fetch", async (request: Request) => {
      seen = request.headers;
      return new Response("{}");
    });

    await googleTransport({ credential: { kind: "google-key", key: "k" } }).fetch(
      new Request(URL, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": "from-the-client" }, body: "{}" }),
    );

    expect(seen?.get("x-goog-api-key")).toBe("k");
    expect(seen?.get("content-type")).toBe("application/json");
  });

  it("names no project: the runner never builds a Vertex path", async () => {
    expect(await googleTransport({ credential: { kind: "google-key", key: "k" } }).getProjectId()).toBe("");
  });

  it("adds the Stigmer headers, and no Google key, to a call to a Stigmer endpoint", async () => {
    let seen: Headers | undefined;
    vi.stubGlobal("fetch", async (request: Request) => {
      seen = request.headers;
      return new Response("{}");
    });

    await googleTransport({ credential: { kind: "stigmer", headers: { Authorization: "Bearer t", "X-Stigmer-Execution-Id": "run_1" } } }).fetch(
      new Request(URL, { method: "POST", body: "{}" }),
    );

    expect(seen?.get("authorization")).toBe("Bearer t");
    expect(seen?.get("x-stigmer-execution-id")).toBe("run_1");
    expect(seen?.has("x-goog-api-key")).toBe(false);
  });

  it("fails an attempt whose headers do not arrive in time with a model timeout the retry rule retries", async () => {
    vi.stubGlobal("fetch", (_request: Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
    );

    const failure = await googleTransport({ credential: { kind: "google-key", key: "k" }, timeoutMs: 20 })
      .fetch(new Request(URL, { method: "POST", body: "{}" }))
      .then(() => undefined, (err: unknown) => err as Error);

    expect(failure?.name).toBe("TimeoutError");
    expect(isModelTimeout([failure!])).toBe(true);
    expect(retryDecisionOf(failure)).toEqual({ retry: true, reason: "timeout" });
  });

  it("clears the bound once the headers arrive, so a long streamed reply is never cut", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", async (_request: Request, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Response("{}");
    });

    await googleTransport({ credential: { kind: "google-key", key: "k" }, timeoutMs: 20 }).fetch(new Request(URL, { method: "POST", body: "{}" }));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(signal?.aborted).toBe(false);
  });

  it("keeps the caller's own abort", async () => {
    vi.stubGlobal("fetch", (_request: Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
    );
    const stop = new AbortController();

    const pending = googleTransport({ credential: { kind: "google-key", key: "k" }, timeoutMs: 60_000 })
      .fetch(new Request(URL, { method: "POST", body: "{}", signal: stop.signal }))
      .then(() => undefined, (err: unknown) => err as Error);
    stop.abort();

    expect((await pending)?.name).toBe("AbortError");
  });
});

/** One frame of a streamed reply. */
function frame(parts: object[], more: object = {}): object {
  return {
    candidates: [{ content: { parts, role: "model" }, ...more, index: 0 }],
    usageMetadata: { promptTokenCount: 85, candidatesTokenCount: 35, totalTokenCount: 120 },
  };
}

/** The parts of a reply that calls two tools, of which Google signs the first, and the frame that ends it. */
const NOTE = { text: "On it ✅" };
const CLOSE = { functionCall: { name: "close_ticket", args: { id: "T-1", note: "solved ✅" }, id: "call_close" }, thoughtSignature: "signed" };
const READ = { functionCall: { name: "read_ticket", args: { id: "T-2" }, id: "call_read" } };
const FINISH = frame([{ text: "" }], { finishReason: "STOP" });
/** The frame the transport adds. */
const BOTH_CALLS = { candidates: [{ content: { role: "model", parts: [CLOSE, READ] } }] };

/** Frames as Google writes them, CRLF line ends included. */
function wireOf(...frames: object[]): string {
  return frames.map((one) => `data: ${JSON.stringify(one)}\r\n\r\n`).join("");
}

function framesOf(wire: string): unknown[] {
  return wire.split("\n").filter((line) => line.startsWith("data:")).map((line) => JSON.parse(line.slice("data:".length)) as unknown);
}

function eventStream(body: string | AsyncIterable<Uint8Array>, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/event-stream" } });
}

/** What the client is handed when the network answers `answer`. */
function handedOver(answer: Response): Promise<Response> {
  vi.stubGlobal("fetch", async () => answer);
  return googleTransport({ credential: { kind: "google-key", key: "k" } }).fetch(new Request(URL, { method: "POST", body: "{}" }));
}

describe("a streamed reply's function calls", () => {
  it("are handed over in one last frame, each as Google sent it, the parts beside them left in place", async () => {
    const reply = await handedOver(eventStream(wireOf(frame([NOTE, CLOSE]), frame([READ]), FINISH)));

    expect(framesOf(await reply.text())).toEqual([frame([NOTE]), frame([]), FINISH, BOTH_CALLS]);
  });

  it("are found two to a frame, however the network cuts it, and in a last line left open", async () => {
    async function* byteByByte() {
      for (const byte of new TextEncoder().encode(wireOf(frame([NOTE, CLOSE, READ])).trimEnd())) yield Uint8Array.of(byte);
    }

    const reply = await handedOver(eventStream(byteByByte()));

    expect(framesOf(await reply.text())).toEqual([frame([NOTE]), BOTH_CALLS]);
  });

  it("hold back nothing else: a frame passes when it comes, the one a call came in too", async () => {
    async function* stillOpen() {
      yield new TextEncoder().encode(wireOf(frame([NOTE, CLOSE])));
      await new Promise(() => {});
    }

    const reply = await handedOver(eventStream(stillOpen()));
    const { value } = await reply.body!.getReader().read();

    expect(framesOf(new TextDecoder().decode(value))).toEqual([frame([NOTE])]);
  });

  it("fail with a reply that breaks off midway", async () => {
    async function* cutShort() {
      yield new TextEncoder().encode(wireOf(frame([CLOSE])));
      throw new Error("the connection closed");
    }

    const reply = await handedOver(eventStream(cutShort()));

    await expect(reply.text()).rejects.toThrow("the connection closed");
  });

  it("are all that changes: a reply that calls nothing passes byte for byte, a whole reply and a refusal untouched", async () => {
    const answer = `: a comment\r\n\r\n${wireOf(frame([NOTE]), FINISH)}data: [DONE]\r\n\r\n`;
    const whole = Response.json(frame([CLOSE]));
    const refusal = eventStream(wireOf(frame([CLOSE])), 503);

    expect(await (await handedOver(eventStream(answer))).text()).toBe(answer);
    expect(await handedOver(whole)).toBe(whole);
    expect(await handedOver(refusal)).toBe(refusal);
  });
});
