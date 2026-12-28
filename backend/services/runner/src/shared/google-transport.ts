/**
 * The transport the runner hands LangChain's Google client: the one place a
 * Gemini request gets its credential and its time bound, and where the
 * function calls of a streamed reply are put together.
 *
 * `ChatGoogle` sends every request through an `apiClient`, and builds its
 * own (`WebApiClient`) only when it is handed none. That client reads
 * `GOOGLE_API_KEY` from the environment when given no key, falls back to
 * Google Cloud credentials when there is none, and is the library's
 * documented seam for custom authentication. The runner always hands it this
 * one instead, so:
 *
 *  - The credential is chosen by where the call goes, never read from the
 *    environment. A call to Google carries the operator's key in
 *    `x-goog-api-key`. A call to a Stigmer endpoint (the platform's proxy,
 *    or a lane of the runner's local proxy) carries `Authorization: Bearer`
 *    and the scope headers (`llm-proxy.ts` `buildProxyHeaders`), the
 *    credential every other provider's Stigmer call carries, so neither
 *    proxy reads a third credential header.
 *  - The headers are added here, beneath the client. The client copies its
 *    own custom headers into a `google-request-*` callback event with the
 *    URL and the body before each call; headers a transport adds never
 *    reach that event, so no credential or execution id does.
 *  - The per-attempt bound (`STIGMER_LLM_REQUEST_TIMEOUT_MS`) is armed around
 *    the fetch and cleared when the response headers arrive, the semantics
 *    `model-client.ts` states for the other SDKs; the client has no timeout
 *    of its own. A timed-out attempt fails with an error named
 *    `TimeoutError`, which `model-retry.ts` and `model-error.ts` read as a
 *    model connection timeout.
 *  - A streamed reply's function calls reach the client together, in one
 *    frame after all the others. Google sends each call in a frame of its
 *    own, and the client's event stream, which the agent loop reads, counts
 *    the calls of every frame from zero (`@langchain/google` 0.2.12
 *    `convertGoogleGeminiStream`, unchanged in 0.2.23). A second call then
 *    lands on the first: the first tool runs with the second's arguments, and
 *    the second tool never runs. Calls in one frame are told apart, on that
 *    stream and on the client's chunk path. It is mended here since the
 *    events have already lost the second call's name. It delays nothing: a
 *    tool starts only once its reply has ended, and a frame still passes when
 *    it comes, without its calls, so the usage it carries still tells the
 *    stall watchdog that the reply is moving. It goes once the library counts
 *    across a reply's frames, or the runner leaves that event stream (#3784).
 *
 * The client is typed through `ChatGoogleParams["apiClient"]`, a type-only
 * import, so this module loads no part of the library.
 */

import type { ChatGoogleParams } from "@langchain/google";

/** The client's transport seam: an object with `fetch`, `hasApiKey` and `getProjectId`. */
export type GoogleApiClient = NonNullable<ChatGoogleParams["apiClient"]>;

/** The header Google's Gemini API reads its key from. */
export const GOOGLE_API_KEY_HEADER = "x-goog-api-key";

/** Google's Gemini API. The client puts the API version and `/models/<id>:<method>` after it. */
export const GEMINI_API_ENDPOINT = "https://generativelanguage.googleapis.com";

/**
 * The Gemini API version the runner calls, pinned rather than left to the
 * client's default: it is part of the path every Stigmer endpoint serves
 * (`/v1/proxy/llm/google/v1beta/models/...`) and the local proxy's Google
 * lane allows.
 */
export const GEMINI_API_VERSION = "v1beta";

/** Where a request goes, and so which credential it carries. */
export type GoogleCredential =
  | { readonly kind: "google-key"; readonly key: string }
  | { readonly kind: "stigmer"; readonly headers: Readonly<Record<string, string>> };

export interface GoogleTransportOptions {
  readonly credential: GoogleCredential;
  /** The per-attempt bound, in milliseconds; omitted, an attempt is unbounded. */
  readonly timeoutMs?: number;
}

/** A transport for `ChatGoogle` (the module header). */
export function googleTransport(options: GoogleTransportOptions): GoogleApiClient {
  const credentialHeaders: Readonly<Record<string, string>> =
    options.credential.kind === "google-key"
      ? { [GOOGLE_API_KEY_HEADER]: options.credential.key }
      : options.credential.headers;
  return {
    // The client asks only to pick a platform when none is set; the runner
    // always sets the Gemini API, and every request carries a credential.
    hasApiKey: () => true,
    // Read only for a Vertex location path, which the runner never builds.
    getProjectId: async () => "",
    fetch: async (request: Request) => withCallsTogether(await boundedFetch(withHeaders(request, credentialHeaders), options.timeoutMs)),
  };
}

function withHeaders(request: Request, extra: Readonly<Record<string, string>>): Request {
  const headers = new Headers(request.headers);
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return new Request(request, { headers });
}

/** The fetch, bounded until its response headers arrive; the caller's own abort still wins. */
async function boundedFetch(request: Request, timeoutMs: number | undefined): Promise<Response> {
  if (timeoutMs === undefined) return fetch(request);
  const bound = new AbortController();
  const timer = setTimeout(() => bound.abort(timeoutError(timeoutMs)), timeoutMs);
  try {
    return await fetch(request, { signal: AbortSignal.any([request.signal, bound.signal]) });
  } finally {
    clearTimeout(timer);
  }
}

function timeoutError(timeoutMs: number): Error {
  const error = new Error(`the model request sent no response within ${timeoutMs} ms`);
  error.name = "TimeoutError";
  return error;
}

/** What is read of a streamed frame: the parts of the reply's one candidate. */
interface GeminiFrame {
  readonly candidates?: ReadonlyArray<{ readonly content?: { parts?: GeminiPart[] } }>;
}

interface GeminiPart {
  readonly functionCall?: unknown;
}

/**
 * A streamed reply with its function calls in one last frame (the module
 * header). A frame that holds no call passes as Google sent it, and a reply
 * that breaks off midway breaks off here too. A whole reply, or an error, is
 * returned untouched.
 */
function withCallsTogether(reply: Response): Response {
  const streamed = reply.headers.get("content-type")?.includes("text/event-stream") ?? false;
  if (!reply.ok || !streamed || reply.body === null) return reply;
  const calls: GeminiPart[] = [];
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let unfinished = "";
  const together = new TransformStream<Uint8Array, Uint8Array>({
    transform(bytes, controller) {
      const lines = (unfinished + decoder.decode(bytes, { stream: true })).split("\n");
      unfinished = lines.pop() ?? "";
      for (const line of lines) controller.enqueue(encoder.encode(`${withoutCalls(line, calls)}\n`));
    },
    flush(controller) {
      const rest = withoutCalls(unfinished + decoder.decode(), calls);
      const last = calls.length === 0 ? "" : `\n\ndata: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: calls } }] })}\n\n`;
      controller.enqueue(encoder.encode(rest + last));
    },
  });
  return new Response(reply.body.pipeThrough(together), reply);
}

/** A line of the stream without its function calls, which move to `calls`. */
function withoutCalls(line: string, calls: GeminiPart[]): string {
  const frame = line.startsWith("data:") ? frameOf(line.slice("data:".length)) : undefined;
  const content = frame?.candidates?.[0]?.content;
  if (!content?.parts?.some(isCall)) return line;
  calls.push(...content.parts.filter(isCall));
  content.parts = content.parts.filter((part) => !isCall(part));
  return `data: ${JSON.stringify(frame)}`;
}

function isCall(part: GeminiPart): boolean {
  return part.functionCall !== undefined;
}

/** The frame a line's data holds; `undefined` when it is not JSON, for the client to judge. */
function frameOf(data: string): GeminiFrame | undefined {
  try {
    return JSON.parse(data) as GeminiFrame;
  } catch {
    return undefined;
  }
}
