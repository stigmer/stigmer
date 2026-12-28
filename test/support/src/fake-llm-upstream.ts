// A programmable fake LLM PROVIDER behind the server's side-channel proxy.
// Domain: test support (model fakes).
//
// MockLlmProxy stands in for the proxy the runner dials. This fixture stands
// in for the provider the PROXY dials: the server under test is booted with
// its openai and anthropic base URLs pointed here, the proxy suites call the
// server's /v1/proxy/llm/{provider}/... lanes, and what arrives on this side
// is exactly what the proxy forwarded — the injected provider key, the
// stripped hop-by-hop headers, the `stream_options.include_usage` the proxy
// adds to OpenAI chat completions. The suites script what the provider says
// back (a usage-bearing SSE stream, a plain JSON body, a 4xx/5xx with a
// provider-shaped error, a stream cut mid-way) and then assert both the bytes
// the proxy relayed and the usage row it recorded on the usage meter.
//
// Provider is decided by PATH, since both base URLs point here:
//   POST /v1/messages          → Anthropic (SSE when `stream: true`, else JSON)
//   POST /v1/chat/completions  → OpenAI    (SSE when `stream: true`, else JSON)
//   POST /v1beta/models/<id>:generateContent,
//        /v1beta/models/<id>:streamGenerateContent → Google's Gemini API
//                                (SSE by the method, as Google streams; a
//                                function call sent back without its thought
//                                signature is refused 400, as Google refuses
//                                it, and takes no queued answer)
//   GET  /v1/models            → the provider-key check a key save makes,
//                                never captured: it is not a model call, and
//                                a suite that saves a key must still read an
//                                empty log. It answers by the key it is sent
//                                (`x-api-key`, `x-goog-api-key`, or a bearer
//                                token): 401 for FAKE_REJECTED_KEY, 503 for
//                                FAKE_UNANSWERED_KEY, and an empty model list
//                                (200) for any other key, so a stack on the
//                                fake can show a check's three answers
//                                (accepted, rejected, not answered)
//   GET  /v1beta/models        → Google's key check, the same three answers
//                                in Google's shape: a refused key is 400
//                                with the ErrorInfo reason API_KEY_INVALID,
//                                as Google answers it, not a 401
// Anything else answers 404 with a loud body — a lane the suite did not mean
// to exercise must fail legibly, never consume a queued turn.
//
// Shared-across-files discipline: the cloud environment (and this fixture)
// boots ONCE per run in vitest's global setup while suites run in forked
// workers, so scripting happens over the control API in cloud-fixtures.ts,
// and every suite resets in afterEach (the MockLlmProxy rule).
//
// Default-reply mode (stigmer/stigmer#1402) is for a local development stack,
// not the suites: there a run makes calls nobody scripted, and an
// empty queue's 500 would fail every run. With `defaultReply`, an unscripted
// request gets one canned text turn in its provider's shape, echoing its
// model, so the run completes offline and free. A scripted entry still wins,
// `reset()` keeps the mode (it is configuration, not a script), and the
// capture log keeps only the last DEFAULT_REPLY_CAPTURE_LIMIT requests so a
// long-lived stack cannot grow it without bound. The suites never set it.
//
// Default-error mode is its red twin, for the install journeys
// (test/install/lib/fake-model.mjs): every unscripted request gets a 400
// invalid_request_error in its provider's shape, which neither the SDKs nor
// the runner retry, so a run against it goes red at its model call with the
// provider's message instead of timing out. The install journeys also bind
// the fake on every interface (`host`), because a container or a kind pod
// reaches it through the host gateway; `url()` stays the loopback address.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import {
  writeAnthropicSseEvents,
  writeGeminiSse,
  writeJson,
  writeOpenAiSse,
  anthropicText,
  geminiError,
  geminiModelOfPath,
  geminiResponseOf,
  isGeminiStreamPath,
  missingThoughtSignature,
  openAiText,
  readGeminiRequest,
  type AnthropicMessageBody,
  type OpenAiChatCompletionBody,
} from "./llm-wire.ts";

/** The key the fake's key check refuses (401, or Google's 400 API_KEY_INVALID), as a provider refuses a wrong key. */
export const FAKE_REJECTED_KEY = "sk-ant-fake-rejected";

/** The key the fake's key check does not answer (503), as a provider that is down. */
export const FAKE_UNANSWERED_KEY = "sk-ant-fake-unanswered";

/** The text every default reply carries: plainly not a real model's answer. */
export const DEFAULT_REPLY_TEXT = "This is the Stigmer fake model's default reply; no real model was called.";

/** How many captured requests default-reply mode keeps (the most recent). */
export const DEFAULT_REPLY_CAPTURE_LIMIT = 200;

export interface FakeLlmUpstreamOptions {
  /** Answer an unscripted request with a canned text turn instead of a 500. */
  readonly defaultReply?: boolean;
  /**
   * The canned turn's words, DEFAULT_REPLY_TEXT when unset. A journey whose
   * reader is a coding agent sets words an agent would answer, so the agent
   * does not read "no real model was called" as its runner lacking a key.
   */
  readonly defaultReplyText?: string;
  /**
   * Answer an unscripted request with a non-retryable 400
   * invalid_request_error carrying this message, instead of a 500. Excludes
   * defaultReply.
   */
  readonly defaultError?: { readonly message: string };
  /** The interface to listen on: loopback by default, `0.0.0.0` for a container's host gateway. */
  readonly host?: string;
}

// One scripted provider answer. Exactly one shape per entry; the fixture
// answers whatever provider path the next request arrives on, so a script
// enqueues in the order the suite will call. An entry with `matches` answers
// only a request it accepts: a request takes the first queued entry that
// accepts it, so two callers whose order is not fixed (a turn and the
// conversation title the runner asks for beside it) each get their own.
// With no `matches` or `match` anywhere, the queue is strictly first in,
// first out.
// An entry with `repeat` is a standing answer: it answers every request it
// accepts and stays queued, for a long-lived stack whose callers ask the
// same thing many times (the coding-agent question bank's fixture, whose
// agents answer every try alike). Give it `matches`, or it answers all.
//
// `match` says the same as `matches`, as data, so it crosses the fixtures'
// control address, whose body is JSON (a function does not survive it): a
// process that scripts a running stack from outside (the sample
// organization's seeder) queues each answer with the request it is for.
// An entry carrying both accepts a request only when both accept it.
export type UpstreamScript = UpstreamAnswer & {
  readonly matches?: (request: CapturedUpstreamRequest) => boolean;
  readonly match?: UpstreamMatch;
  readonly repeat?: boolean;
};

/**
 * Which requests an answer is for, as data: a request is accepted when its
 * body holds every text of `contains` and none of `excludes`. A text is
 * looked for as written and as JSON writes it inside a string (a newline
 * as `\n`, a quote as `\"`), since the body is the request's JSON.
 */
export interface UpstreamMatch {
  readonly contains?: readonly string[];
  readonly excludes?: readonly string[];
}

/**
 * A scripted answer as it crosses a JSON wire (the fixtures' control
 * address): no function, so no `matches` and no `respond`; `match` says
 * which request it is for.
 */
export type WireUpstreamScript = Exclude<UpstreamAnswer, { respond: unknown }> & {
  readonly match?: UpstreamMatch;
  readonly repeat?: boolean;
};

/** Whether a data match accepts a request: every `contains` text in its body and no `excludes` text. */
export function acceptsRequest(match: UpstreamMatch, request: CapturedUpstreamRequest): boolean {
  const holds = (text: string): boolean => request.rawBody.includes(text) || request.rawBody.includes(JSON.stringify(text).slice(1, -1));
  return (match.contains ?? []).every(holds) && !(match.excludes ?? []).some(holds);
}

function accepts(script: UpstreamScript, request: CapturedUpstreamRequest): boolean {
  if (script.match !== undefined && !acceptsRequest(script.match, request)) return false;
  return script.matches === undefined || script.matches(request);
}

type UpstreamAnswer =
  // `headers` ride the 200 so a suite can see which upstream headers the
  // proxy relays (provider x-* headers) and which it strips (hop-by-hop).
  //
  // An Anthropic answer may instead be made from the request it answers
  // (`respond`): a turn that must call one of the tools the request offers
  // by a name the caller does not know in advance (a coding agent names the
  // MCP server, so the tool reads `mcp__<its name>__echo`), or that answers
  // differently once a tool's result comes back.
  | {
      kind: "anthropic";
      body: AnthropicMessageBody;
      delayMs?: number;
      headers?: Record<string, string>;
    }
  | {
      kind: "anthropic";
      respond: (request: CapturedUpstreamRequest) => AnthropicMessageBody;
      delayMs?: number;
      headers?: Record<string, string>;
    }
  | { kind: "openai"; body: OpenAiChatCompletionBody; includeUsage?: boolean; delayMs?: number; headers?: Record<string, string> }
  // Google's answer, scripted as the same turn the Anthropic builders make
  // (llm-wire.ts geminiResponseOf turns it into Gemini's shape).
  | { kind: "google"; body: AnthropicMessageBody; delayMs?: number; headers?: Record<string, string> }
  // A provider error: status, JSON body and headers relayed by the proxy or
  // classified by it (Anthropic 400 billing text, OpenAI 429
  // insufficient_quota, 401/403 → the proxy's 503 rewrite).
  | { kind: "error"; status: number; body: unknown; headers?: Record<string, string> }
  // Anthropic stream cut after N SSE events with the socket destroyed — the
  // upstream-aborted-mid-stream arm.
  | { kind: "abort-mid-stream"; body: AnthropicMessageBody; afterEvents: number };

// Everything the provider saw: enough to assert what the proxy forwarded and
// what it did not (secrets, hop-by-hop headers).
export interface CapturedUpstreamRequest {
  readonly provider: UpstreamProvider | "unknown";
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly rawBody: string;
}

/** The providers the fake speaks. */
export type UpstreamProvider = "anthropic" | "openai" | "google";

/** Google's model-call paths, as Google's client builds them. */
const GEMINI_CALL_PATH = /^\/v1beta\/models\/[^/:]+:(generateContent|streamGenerateContent)$/;

function providerOfPath(path: string): UpstreamProvider | "unknown" {
  if (path === "/v1/messages") return "anthropic";
  if (path === "/v1/chat/completions") return "openai";
  return GEMINI_CALL_PATH.test(path) ? "google" : "unknown";
}

export class FakeLlmUpstream {
  private server: Server | undefined;
  private scripts: UpstreamScript[] = [];
  private captured: CapturedUpstreamRequest[] = [];
  private consumed = 0;
  private readonly defaultReply: boolean;
  private readonly defaultReplyText: string;
  private readonly defaultError: { readonly message: string } | undefined;
  private readonly host: string;

  constructor(options: FakeLlmUpstreamOptions = {}) {
    if (options.defaultReply === true && options.defaultError !== undefined) {
      throw new Error("FakeLlmUpstream: defaultReply and defaultError exclude each other");
    }
    this.defaultReply = options.defaultReply ?? false;
    this.defaultReplyText = options.defaultReplyText ?? DEFAULT_REPLY_TEXT;
    this.defaultError = options.defaultError;
    this.host = options.host ?? "127.0.0.1";
  }

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch((error: unknown) => {
        // A request that fails mid-read (the client aborted) fails alone:
        // the process the fake lives in (a suite, an install smoke) keeps
        // running, and so do the other requests. Anything else is a defect
        // in the fake, said aloud before its socket is reset.
        // The format string is constant: the request's own values are arguments, never directives.
        if (!req.destroyed) console.error("FakeLlmUpstream: answering %s %s failed:", req.method, req.url, error);
        if (!res.writableEnded) res.destroy();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, this.host, resolve);
    });
    this.server = server;
  }

  async close(): Promise<void> {
    const server = this.server;
    if (server === undefined) return;
    this.server = undefined;
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }

  url(): string {
    return `http://127.0.0.1:${this.port()}`;
  }

  /** The bound port, for a caller that reaches the fake by another host name. */
  port(): number {
    if (this.server === undefined) throw new Error("FakeLlmUpstream.start() must be called before port()");
    return (this.server.address() as AddressInfo).port;
  }

  enqueue(script: UpstreamScript): this {
    this.scripts.push(script);
    return this;
  }

  requests(): readonly CapturedUpstreamRequest[] {
    return this.captured;
  }

  reset(): void {
    this.scripts = [];
    this.captured = [];
    this.consumed = 0;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawBody = await readBody(req);
    const path = new URL(req.url ?? "/", "http://fake").pathname;
    if (req.method === "GET" && path === "/v1/models") {
      const key = presentedKey(req);
      if (key === FAKE_REJECTED_KEY) {
        writeJson(res, 401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
      } else if (key === FAKE_UNANSWERED_KEY) {
        writeJson(res, 503, { type: "error", error: { type: "overloaded_error", message: "the fake is not answering key checks for this key" } });
      } else {
        writeJson(res, 200, { object: "list", data: [] });
      }
      return;
    }
    if (req.method === "GET" && path === "/v1beta/models") {
      const key = presentedKey(req);
      if (key === FAKE_REJECTED_KEY) {
        writeJson(res, 400, geminiError(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.", "API_KEY_INVALID"));
      } else if (key === FAKE_UNANSWERED_KEY) {
        writeJson(res, 503, geminiError(503, "UNAVAILABLE", "the fake is not answering key checks for this key"));
      } else {
        writeJson(res, 200, { models: [] });
      }
      return;
    }
    const provider = providerOfPath(path);
    this.captured.push({
      provider,
      method: req.method ?? "",
      path,
      headers: flattenHeaders(req),
      body: parseJsonOrUndefined(rawBody),
      rawBody,
    });
    if ((this.defaultReply || this.defaultError !== undefined) && this.captured.length > DEFAULT_REPLY_CAPTURE_LIMIT) {
      this.captured.splice(0, this.captured.length - DEFAULT_REPLY_CAPTURE_LIMIT);
    }

    if (provider === "unknown") {
      writeJson(res, 404, { error: `FakeLlmUpstream: unhandled path ${path}` });
      return;
    }
    const request = this.captured[this.captured.length - 1]!;
    if (provider === "google") {
      const unsigned = missingThoughtSignature(readGeminiRequest(request.body));
      if (unsigned !== undefined) {
        writeJson(res, 400, geminiError(400, "INVALID_ARGUMENT", unsigned));
        return;
      }
    }
    const index = this.scripts.findIndex((script) => accepts(script, request));
    const scripted = index === -1 ? undefined : this.scripts[index]!.repeat === true ? this.scripts[index] : this.scripts.splice(index, 1)[0];
    if (scripted === undefined && !this.defaultReply && this.defaultError === undefined) {
      writeJson(res, 500, { error: `FakeLlmUpstream: no queued response (consumed ${this.consumed})` });
      return;
    }
    if (scripted !== undefined) this.consumed += 1;
    const next =
      scripted ??
      (this.defaultError !== undefined
        ? defaultErrorFor(provider, this.defaultError.message)
        : defaultReplyFor(provider, provider === "google" ? geminiModelOfPath(path) : requestModel(rawBody), this.defaultReplyText));

    const wantsStream = provider === "google" ? isGeminiStreamPath(req.url ?? "") : isStreamingRequest(rawBody);
    switch (next.kind) {
      case "anthropic": {
        const body = "respond" in next ? next.respond(request) : next.body;
        if (next.delayMs !== undefined) await delay(next.delayMs);
        if (res.destroyed) return;
        if (wantsStream) {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", ...(next.headers ?? {}) });
          writeAnthropicSseEvents(res, body);
          res.end();
        } else {
          writeJson(res, 200, body, next.headers ?? {});
        }
        return;
      }
      case "openai": {
        if (next.delayMs !== undefined) await delay(next.delayMs);
        if (res.destroyed) return;
        if (wantsStream) {
          writeOpenAiSse(res, next.body, next.includeUsage ?? true);
        } else {
          writeJson(res, 200, next.body);
        }
        return;
      }
      case "google": {
        if (next.delayMs !== undefined) await delay(next.delayMs);
        if (res.destroyed) return;
        if (wantsStream) writeGeminiSse(res, next.body);
        else writeJson(res, 200, geminiResponseOf(next.body), next.headers ?? {});
        return;
      }
      case "error": {
        writeJson(res, next.status, next.body, next.headers ?? {});
        return;
      }
      case "abort-mid-stream": {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        // Flush the head and the partial body on their own turn of the event
        // loop so the client has SEEN a 200 and some frames before the socket
        // dies — a mid-stream break, not a connection refused. Destroy, never
        // end: the proxy must see a broken upstream, not a short-but-clean
        // stream.
        res.flushHeaders();
        writeAnthropicSseEvents(res, next.body, next.afterEvents);
        await new Promise<void>((resolve) => setImmediate(resolve));
        res.destroy();
        return;
      }
      default: {
        const exhaustive: never = next;
        throw new Error(`unknown upstream script: ${JSON.stringify(exhaustive)}`);
      }
    }
  }
}

// The canned turn default-reply mode answers with, in the provider's shape and
// carrying the request's model so the caller's own model routing sees itself.
function defaultReplyFor(provider: UpstreamProvider, model: string | undefined, text: string): UpstreamScript {
  if (provider === "anthropic" || provider === "google") {
    const plain = anthropicText(text);
    const body = model === undefined ? plain : { ...plain, model };
    return provider === "anthropic" ? { kind: "anthropic", body } : { kind: "google", body };
  }
  const body = openAiText(text);
  return { kind: "openai", body: model === undefined ? body : { ...body, model } };
}

// The non-retryable 400 default-error mode answers with, in the provider's
// error shape so its SDK surfaces the message.
function defaultErrorFor(provider: UpstreamProvider, message: string): UpstreamScript {
  const body =
    provider === "anthropic"
      ? { type: "error", error: { type: "invalid_request_error", message } }
      : provider === "google"
        ? geminiError(400, "INVALID_ARGUMENT", message)
        : { error: { type: "invalid_request_error", message, param: null, code: null } };
  return { kind: "error", status: 400, body };
}

function requestModel(rawBody: string): string | undefined {
  const body = parseJsonOrUndefined(rawBody);
  if (typeof body !== "object" || body === null) return undefined;
  const model = (body as { model?: unknown }).model;
  return typeof model === "string" && model !== "" ? model : undefined;
}

function isStreamingRequest(rawBody: string): boolean {
  const body = parseJsonOrUndefined(rawBody);
  return typeof body === "object" && body !== null && (body as { stream?: unknown }).stream === true;
}

function parseJsonOrUndefined(raw: string): unknown {
  if (raw === "") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function flattenHeaders(req: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return headers;
}

/** The key a request presents: Anthropic's `x-api-key`, Google's `x-goog-api-key`, else an OpenAI-style bearer token. */
function presentedKey(req: IncomingMessage): string | undefined {
  for (const name of ["x-api-key", "x-goog-api-key"] as const) {
    const header = req.headers[name];
    if (typeof header === "string" && header !== "") return header;
  }
  const auth = req.headers.authorization;
  return auth?.startsWith("Bearer ") === true ? auth.slice("Bearer ".length) : undefined;
}

export async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
