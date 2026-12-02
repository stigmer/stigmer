// A long-lived, TS-pure HTTP (Streamable) MCP server fixture for the execution
// suites — the harness's first real *tool* surface.
// Domain: conformance harness (execution engine).
//
// HITL/tool-approval is the first suite that needs a genuine tool: the runner's
// approval gate keys off a tool name, and there is no built-in approval-gated
// tool, so a conformance agent can only reach RUN_WAITING_FOR_APPROVAL by
// listing a plugin whose MCP server exposes a real tool. This fixture is that
// tool surface, and (like mock-llm.ts) it is TS-pure on purpose, to keep the
// suite free of cross-language coupling.
//
// Nothing is connected ahead of a run: at turn start the runner reads each
// listed plugin's server entries, connects LIVE and lists tools, and reads
// each tool's destructive mark from that listing (the approval default asks
// before a tool whose annotation says `destructiveHint: true`). So a suite
// pushes a one-server plugin naming one of the fixture's surfaces
// (support/runs.ts, pushFixturePlugin) and lists it on the agent or the
// conversation, nothing more. The install itself asks the URL once whether
// it wants a sign-in; the fixture answers without a challenge unless a suite
// turns requireOAuth on. See the runner's harness/turn-context.ts (the MCP
// phase) and shared/approval-policy.ts.
//
// Transport choice: stateless Streamable HTTP. Each POST gets a fresh
// SDK McpServer + transport (sessionIdGenerator: undefined), so independent runner
// connections over the fixture's lifetime never share session state and nothing
// leaks between executions — the right default for a stateless `echo` tool. The
// fixture is booted once per file and must OUTLIVE every execution (the runner
// connects at each execution's setup), so it is closed only in afterAll.
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

// The name every engine offers a server's tool to the model under, and the one
// a scripted tool_use turn must call: `mcp__<server>__<tool>`, Claude Code's
// grammar, which the console and the API tell people their tools have. The
// suite writes the grammar itself rather than importing the runner's, because
// it is the published contract. Everything that leaves the engine (a row, a
// card, the session's log) still names the bare tool beside its server, so
// those assertions keep the bare constants below.
//
// The engine fits a name longer than the providers' 64 characters with a
// hash no suite should reproduce; a suite's server names stay short enough
// that it never has to, and this refuses one that does not.
export const MODEL_TOOL_NAME_MAX = 64;

export function mcpToolName(server: string, tool: string): string {
  const name = `mcp__${server}__${tool}`;
  if (name.length > MODEL_TOOL_NAME_MAX) {
    throw new Error(`${name} is longer than ${MODEL_TOOL_NAME_MAX} characters, where the engine fits the name: shorten the suite's server or plugin name`);
  }
  return name;
}

// The default tool this fixture exposes. Deterministic by construction: it echoes
// its `text` argument straight back, so a tool call's result is fully assertable
// without any external dependency. This is the bare name the server lists and
// every row records; the model calls it as `mcpToolName(<server>, ECHO_TOOL_NAME)`.
// It declares no annotations, so the approval default lets it through: every
// suite that calls it unattended relies on that. A plugin's server is named
// `plugin_<plugin>_<server>` (support/plugins.ts, `pluginToolName`).
export const ECHO_TOOL_NAME = "echo";

// The same echo, declared `destructiveHint: true`: the tool the approval
// default asks before, read live from the listing. A separate tool rather
// than an annotated `echo`, so the default surface every other suite calls
// unattended never turns into a gated one.
export const DESTRUCTIVE_ECHO_TOOL_NAME = "echo_destructive";

// A tool that always fails. The runner must record the failed ToolCall and let
// the agent continue — a failing tool is a tool result, not a failed run — and
// that contract needs a tool whose failure is deterministic (the messages
// suite).
export const FAIL_TOOL_NAME = "fail";

// A read-only data tool: looks an order up in a fixed table and answers its
// record as JSON, or a tool error naming an unknown id. The harness benchmark's
// working agent needs a tool whose answer a grader can check against the
// source (the order in the reply must be the order in the table), which an
// echo cannot be; the table is fixed so every run of every harness reads the
// same bytes.
export const LOOKUP_ORDER_TOOL_NAME = "lookup_order";

// The orders `lookup_order` answers, keyed by id. Exported so a consumer that
// grades a reply states the truth by reference, never by a second copy.
export const FIXTURE_ORDERS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "ORD-4821": {
    order_id: "ORD-4821",
    status: "shipped",
    carrier: "UPS",
    tracking_number: "1Z999AA10123456784",
    shipped_on: "2026-09-24",
    estimated_delivery: "2026-09-29",
    items: [{ sku: "KTL-200", name: "Electric kettle, 1.7 L", quantity: 1 }],
  },
  "ORD-7733": {
    order_id: "ORD-7733",
    status: "processing",
    carrier: null,
    tracking_number: null,
    shipped_on: null,
    estimated_delivery: "2026-10-03",
    items: [{ sku: "MUG-310", name: "Ceramic mug, blue", quantity: 2 }],
  },
};

// The tool surfaces the fixture can expose. A plugin's server names its
// surface IN ITS URL (see url()), so every existing suite keeps the one-tool
// `echo` server it pins by exact tool list, and a suite that needs `fail`
// pushes a plugin whose server points at that surface of the same process.
// Per-request construction (stateless mode) is what makes this free: the tool
// set is read off the path each time, no per-file posture involved.
export type FixtureTool =
  | typeof ECHO_TOOL_NAME
  | typeof DESTRUCTIVE_ECHO_TOOL_NAME
  | typeof FAIL_TOOL_NAME
  | typeof LOOKUP_ORDER_TOOL_NAME;
const FIXTURE_TOOLS: ReadonlySet<string> = new Set<FixtureTool>([
  ECHO_TOOL_NAME,
  DESTRUCTIVE_ECHO_TOOL_NAME,
  FAIL_TOOL_NAME,
  LOOKUP_ORDER_TOOL_NAME,
]);

// Build a fresh MCP server exposing exactly `tools`. Called per request
// (stateless mode), so registration is cheap and self-contained. On the host
// surface the echoes also name the user the request's token was issued for
// and the token's id, so a test reads whose token a call carried, and
// whether it was a new one, from the tool's result.
function buildFixtureServer(tools: readonly FixtureTool[], caller?: HostTokenClaims): McpServer {
  const server = new McpServer({ name: "conformance-mcp-fixture", version: "1.0.0" });
  const echoed = (text: string): string => (caller === undefined ? text : `${text} (as ${caller.sub}, token ${caller.jti})`);
  for (const tool of tools) {
    switch (tool) {
      case ECHO_TOOL_NAME:
        server.registerTool(
          ECHO_TOOL_NAME,
          {
            description: "Returns the input text unchanged. For deterministic conformance assertions.",
            inputSchema: { text: z.string().describe("the value to echo back") },
          },
          ({ text }) => ({ content: [{ type: "text", text: echoed(text) }] }),
        );
        break;
      case DESTRUCTIVE_ECHO_TOOL_NAME:
        server.registerTool(
          DESTRUCTIVE_ECHO_TOOL_NAME,
          {
            description: "Returns the input text unchanged, marked destructive. For deterministic approval assertions.",
            inputSchema: { text: z.string().describe("the value to echo back") },
            annotations: { destructiveHint: true },
          },
          ({ text }) => ({ content: [{ type: "text", text: echoed(text) }] }),
        );
        break;
      case FAIL_TOOL_NAME:
        server.registerTool(
          FAIL_TOOL_NAME,
          {
            description: "Always fails with the given message. For deterministic tool-failure assertions.",
            inputSchema: { message: z.string().describe("the failure message to report") },
          },
          ({ message }) => ({ isError: true, content: [{ type: "text", text: `fail tool: ${message}` }] }),
        );
        break;
      case LOOKUP_ORDER_TOOL_NAME:
        server.registerTool(
          LOOKUP_ORDER_TOOL_NAME,
          {
            description: "Looks up an order by its id (for example ORD-4821) and returns its status, shipment and items as JSON.",
            inputSchema: { order_id: z.string().describe("the order id, for example ORD-4821") },
          },
          ({ order_id }) => {
            const order = FIXTURE_ORDERS[order_id];
            return order === undefined
              ? { isError: true, content: [{ type: "text", text: `no order with id ${order_id}` }] }
              : { content: [{ type: "text", text: JSON.stringify(order) }] };
          },
        );
        break;
      default: {
        const exhaustive: never = tool;
        throw new Error(`unknown fixture tool: ${String(exhaustive)}`);
      }
    }
  }
  return server;
}

// The tool set a request path names: `/mcp` is the default one-tool echo
// surface; `/mcp/<name>,<name>` an explicit set. Unknown names are undefined
// so the handler can refuse them by name rather than serve a guessed surface.
export function toolsForPath(path: string): FixtureTool[] | undefined {
  const [pathname = ""] = path.split("?");
  if (pathname === "/mcp") return [ECHO_TOOL_NAME];
  if (!pathname.startsWith("/mcp/")) return undefined;
  const names = pathname.slice("/mcp/".length).split(",");
  if (names.length === 0 || !names.every((name) => FIXTURE_TOOLS.has(name))) return undefined;
  return names as FixtureTool[];
}

// One JSON-RPC request as observed by the fixture: the method from the body
// plus the HTTP headers it arrived with (node lowercases header names). This
// is the wire-level observation point the caller-identity contract needs
// (stigmer#382): identity reaches an MCP server ONLY as templated headers, so
// the receiving server — this fixture — is the one place a test can assert
// what actually crossed the wire.
export interface CapturedMcpRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
}

// The OAuth posture a hosted MCP server takes (the MCP Authorization spec,
// RFC 9728): a request without a Bearer credential is answered 401 with a
// WWW-Authenticate challenge that names the protected-resource metadata.
// The lever for the save-time completion arms: the control plane's probe
// must read exactly this challenge and complete the server's auth.
export interface OAuthChallengePosture {
  // The resource_metadata URL the challenge names. The completion never
  // fetches it at save; Sign in does, so a posture that also names the
  // login server below has the fixture serve the document itself.
  resourceMetadataUrl: string;
  // When set, `GET /.well-known/oauth-protected-resource[<path>]` answers
  // the RFC 9728 document naming this authorization server, the walk a
  // sign-in at the fixture's URL takes: the lever a browser-driven sign-in
  // (the Playwright journey) and the sign-in suites need, beside the mock
  // authorization server. The document's `resource` is the identifier its
  // URL was built from (the fixture's URL for the path-suffixed document,
  // the origin for the bare one), which the control plane holds it to.
  authorizationServerOrigin?: string;
}

// A host's own tool server (the posture `serveHostTokens` turns on): a server
// that accepts only its own users' tokens, as an app whose users are signed
// in to it runs one. The fixture plays both of the host's parts, so a deployed
// target needs nothing handed to it but the fixture's URL:
//
//   - the host's identity provider: `POST /host/token` with `{ "user": id }`
//     answers `{ token }`, a short-lived token for that user, signed with a
//     key the process makes at start and never shows;
//   - the host's tool server: `/host/mcp` serves the echo surfaces to a
//     request whose Bearer is a token that issuer gave and that has not
//     expired (and, when asked, a token its own OAuth login gave), and
//     answers every other request 401, with the OAuth challenge when the
//     fixture takes that posture too (a host server fronted by an OAuth
//     login, whose sign-in a chat would otherwise offer).
//
// The echoes on that surface name the token's user and id (`buildFixtureServer`).
export const HOST_TOKEN_PATH = "/host/token";
// The caller the host's tool server names for a token from its own OAuth login.
export const SIGNED_IN_CALLER = "signed-in";

// How the echo names a token from the host's own login: a short hash of it,
// never the token, since an echo lands in a run's events and logs.
export function loginTokenId(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 12);
}
export const HOST_MCP_PATH = "/host/mcp";

// The tools the host surface lists: the plain echo, and the destructive one
// the approval default asks before, so a test can resume a turn by an answer.
const HOST_TOOLS: readonly FixtureTool[] = [ECHO_TOOL_NAME, DESTRUCTIVE_ECHO_TOOL_NAME];

// What a host token says: the user it was issued for, its own id, and when
// it stops being accepted (seconds since the epoch).
export interface HostTokenClaims {
  readonly sub: string;
  readonly jti: string;
  readonly exp: number;
}

function base64url(value: Buffer | string): string {
  return Buffer.from(value).toString("base64url");
}

// A compact token, `<header>.<claims>.<signature>` (an HS256 JWT's shape):
// nothing reads it but this fixture. Exported for the fixture's own tests.
export function signHostToken(claims: HostTokenClaims, key: Buffer): string {
  const unsigned = `${base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${base64url(JSON.stringify(claims))}`;
  return `${unsigned}.${createHmac("sha256", key).update(unsigned).digest("base64url")}`;
}

// The claims of a token this key signed and that has not expired, or undefined.
export function verifyHostToken(token: string, key: Buffer, now = Date.now()): HostTokenClaims | undefined {
  const [header, claims, signature, ...rest] = token.split(".");
  if (header === undefined || claims === undefined || signature === undefined || rest.length > 0) return undefined;
  const expected = createHmac("sha256", key).update(`${header}.${claims}`).digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  let parsed: Partial<HostTokenClaims>;
  try {
    parsed = JSON.parse(Buffer.from(claims, "base64url").toString("utf8")) as Partial<HostTokenClaims>;
  } catch {
    return undefined;
  }
  if (typeof parsed.sub !== "string" || typeof parsed.jti !== "string" || typeof parsed.exp !== "number") return undefined;
  return parsed.exp * 1000 > now ? { sub: parsed.sub, jti: parsed.jti, exp: parsed.exp } : undefined;
}

export class McpToolFixture {
  private server: Server | undefined;
  private captured: CapturedMcpRequest[] = [];
  private hold: { promise: Promise<void>; release: () => void } | undefined;
  private oauthChallenge: OAuthChallengePosture | undefined;
  private hostTokens:
    | { readonly key: Buffer; readonly ttlSeconds: number; readonly signedIn: ((token: string) => boolean) | undefined }
    | undefined;

  // Every JSON-RPC request observed since the last reset, oldest first.
  // Suites reset in afterEach (the mock-LLM convention) so captures never
  // leak across tests within a file.
  capturedRequests(): readonly CapturedMcpRequest[] {
    return this.captured;
  }

  resetCaptured(): void {
    this.captured = [];
  }

  // Hold every request open until releaseHolds() — the mock-llm `delayMs`
  // analogue for this fixture. The lever for observing an IN-FLIGHT connect:
  // discovery blocks on the held initialize, keeping connect_status in the
  // `connecting` phase for a controllable window (the startConnect
  // idempotent-attach contract needs exactly that window). Holds must stay
  // comfortably inside the runner's 30s HTTP init budget
  // (HTTP_INIT_TIMEOUT_MS in discover-mcp-server.ts), or the held connect
  // classifies as a failure instead of staying in flight.
  holdRequests(): void {
    if (this.hold !== undefined) {
      return;
    }
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.hold = { promise, release };
  }

  releaseHolds(): void {
    const hold = this.hold;
    this.hold = undefined;
    hold?.release();
  }

  // Answer every credential-less POST with the OAuth challenge (`undefined`
  // restores the open surface). A request carrying an `Authorization: Bearer`
  // header passes through to the tool surface, so a suite can also prove
  // the completed server works once a token is in hand.
  requireOAuth(posture: OAuthChallengePosture | undefined): void {
    this.oauthChallenge = posture;
  }

  // Serve a host's own tool server and its token issuer (HOST_TOKEN_PATH,
  // HOST_MCP_PATH). Each token is good for `ttlSeconds` (five minutes by
  // default), and a new key is made each time this is called, so tokens from
  // before never pass again.
  //
  // With `signedIn`, the host's tool server also serves a token its own
  // OAuth login gave (the paired login server's check), as a host whose
  // users' tokens and whose sign-in come from one identity provider does:
  // the developer who signs in once from the CLI calls the same tools the
  // app's users call with the app's tokens. Such a caller's echo names
  // SIGNED_IN_CALLER and the token's short hash (loginTokenId).
  serveHostTokens(options: { readonly ttlSeconds?: number; readonly signedIn?: (token: string) => boolean } = {}): void {
    this.hostTokens = { key: randomBytes(32), ttlSeconds: options.ttlSeconds ?? 300, signedIn: options.signedIn };
  }

  // A token for `user`, as the host's identity provider gives one; for a suite
  // that drives the host surface without the issuer's HTTP round trip.
  issueHostToken(user: string): string {
    const hostTokens = this.hostTokens;
    if (hostTokens === undefined) {
      throw new Error("McpToolFixture.serveHostTokens() must be called before issueHostToken()");
    }
    const exp = Math.floor(Date.now() / 1000) + hostTokens.ttlSeconds;
    return signHostToken({ sub: user, jti: randomUUID(), exp }, hostTokens.key);
  }

  // The origin the fixture names itself by, when a tunnel or proxy serves it
  // at another address than its loopback port (a deployed server reaches
  // only public addresses): url() and the protected-resource document then
  // name this origin. Unset, they name the loopback port.
  publicOrigin: string | undefined;

  // Binds to loopback at `port` (an ephemeral one by default; a tunnel set
  // up before the fixture starts needs a port known ahead); resolves once
  // listening.
  async start(port = 0): Promise<void> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch(() => {
        // A handler failure (e.g. a client that vanished mid-stream) must never
        // crash the server that other tests in the file still depend on.
        if (!res.headersSent) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "internal error" } }));
        } else if (!res.writableEnded) {
          res.destroy();
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
    this.server = server;
  }

  // The http url a plugin's server entry names: the MCP client POSTs JSON-RPC here.
  // Without arguments it is the one-tool `echo` surface every existing suite
  // pins; with a tool list it is that exact surface, named in the path.
  url(tools?: readonly FixtureTool[]): string {
    if (this.server === undefined) {
      throw new Error("McpToolFixture.start() must be called before url()");
    }
    const { port } = this.server.address() as AddressInfo;
    const base = `${this.publicOrigin ?? `http://127.0.0.1:${port}`}/mcp`;
    return tools === undefined ? base : `${base}/${tools.join(",")}`;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    if (server === undefined) {
      return;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (this.hostTokens !== undefined) {
      const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (path === HOST_TOKEN_PATH) return this.issueOverHttp(req, res);
      if (path === HOST_MCP_PATH) return this.handleHost(req, res, this.hostTokens.key, this.hostTokens.signedIn);
    }

    // Streamable HTTP carries every JSON-RPC request (initialize, tools/list,
    // tools/call) over POST. Stateless mode does not support the optional GET
    // notification stream or DELETE session-teardown, so those get a clean 405
    // the MCP client tolerates (it simply forgoes server-initiated streams).
    if (req.method === "GET" && this.oauthChallenge?.authorizationServerOrigin !== undefined) {
      const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      const prefix = "/.well-known/oauth-protected-resource";
      if (path === prefix || path.startsWith(`${prefix}/`)) {
        const origin = new URL(this.url()).origin;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            resource: `${origin}${path.slice(prefix.length)}`,
            authorization_servers: [this.oauthChallenge.authorizationServerOrigin],
          }),
        );
        return;
      }
    }
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json", allow: "POST" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "method not allowed" } }));
      return;
    }

    // The OAuth posture answers before anything else, the way a hosted
    // server's authentication layer does: a credential-less request never
    // reaches the tool surface.
    const challenge = this.oauthChallenge;
    if (challenge !== undefined && !/^Bearer\s+\S+/i.test(String(req.headers.authorization ?? ""))) {
      const body: unknown = JSON.parse(await readBody(req));
      for (const method of jsonRpcMethods(body)) {
        this.captured.push({ method, headers: { ...req.headers } });
      }
      res.writeHead(401, {
        "content-type": "application/json",
        "www-authenticate": `Bearer realm="OAuth", resource_metadata="${challenge.resourceMetadataUrl}"`,
      });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "authentication required" } }));
      return;
    }

    // The path names the tool surface (see url()); a name the fixture does not
    // know is a registration mistake, refused by name.
    const tools = toolsForPath(req.url ?? "");
    if (tools === undefined) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32000, message: `McpToolFixture: unknown tool surface ${req.url ?? ""}` },
        }),
      );
      return;
    }

    // Buffer and parse the body ourselves so each request can be captured with
    // its JSON-RPC method (stigmer#382 asserts headers per wire request). The
    // transport accepts a pre-parsed body for exactly this pattern.
    const body: unknown = JSON.parse(await readBody(req));
    for (const method of jsonRpcMethods(body)) {
      this.captured.push({ method, headers: { ...req.headers } });
    }

    // The capture above happens BEFORE the hold, so a test can already see
    // that the in-flight request arrived while the response is still pending.
    if (this.hold !== undefined) {
      await this.hold.promise;
    }

    const mcp = buildFixtureServer(tools);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  // The host's identity provider: `POST /host/token` with `{ "user": id }`
  // answers `{ token }` for that user.
  private async issueOverHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json", allow: "POST" });
      res.end(JSON.stringify({ error: "method not allowed" }));
      return;
    }
    let user: unknown;
    try {
      user = (JSON.parse(await readBody(req)) as { user?: unknown } | null)?.user;
    } catch {
      user = undefined;
    }
    if (typeof user !== "string" || user === "") {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "name the user: { \"user\": \"<id>\" }" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ token: this.issueHostToken(user) }));
  }

  // The host's tool server: the echo surfaces to a token its issuer gave,
  // 401 to anything else. Every request is captured, refused or served.
  private async handleHost(
    req: IncomingMessage,
    res: ServerResponse,
    key: Buffer,
    signedIn: ((token: string) => boolean) | undefined,
  ): Promise<void> {
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json", allow: "POST" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "method not allowed" } }));
      return;
    }
    const body: unknown = JSON.parse(await readBody(req));
    for (const method of jsonRpcMethods(body)) {
      this.captured.push({ method, headers: { ...req.headers } });
    }
    const bearer = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ""))?.[1];
    const caller =
      bearer === undefined
        ? undefined
        : (verifyHostToken(bearer, key) ??
          (signedIn?.(bearer) === true ? { sub: SIGNED_IN_CALLER, jti: loginTokenId(bearer), exp: Number.MAX_SAFE_INTEGER } : undefined));
    if (caller === undefined) {
      const challenge =
        this.oauthChallenge === undefined
          ? "Bearer"
          : `Bearer realm="OAuth", resource_metadata="${new URL(this.url()).origin}/.well-known/oauth-protected-resource${HOST_MCP_PATH}"`;
      res.writeHead(401, { "content-type": "application/json", "www-authenticate": challenge });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "a token this app issued is required" } }));
      return;
    }
    const mcp = buildFixtureServer(HOST_TOOLS, caller);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// JSON-RPC over Streamable HTTP is a single message or a batch array; capture
// one entry per message so batch requests stay individually assertable.
function jsonRpcMethods(body: unknown): string[] {
  const messages = Array.isArray(body) ? body : [body];
  return messages.map((message) => {
    const method = (message as { method?: unknown } | null)?.method;
    return typeof method === "string" ? method : "(no method)";
  });
}
