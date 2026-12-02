/**
 * The order desk's tool server as one web-standard handler (a `Request` in,
 * a `Response` out), so the same code runs wherever fetch is spoken: the
 * shop's own route handlers (app/mcp/route.ts and app/host/token/route.ts,
 * through lib/tool-server.ts), the order desk's Node script (../server.ts,
 * on node:http), and Stigmer's public copy of this server. Two read-only
 * tools over MCP (Streamable HTTP), `look_up_order` and `refund_policy`, on
 * the shop's data in orders.ts, and the shop's stand-in identity beside
 * them:
 *
 *   - `POST /host/token` with `{ "user": "<email>" }` answers `{ token }`, a
 *     short-lived token for that customer, signed with the handler's
 *     signing key. It is a stand-in for the shop's own sign-in: it hands
 *     anyone a token for any customer, which is only safe because the data
 *     is made up. Your own app gives a token only to the person its sign-in
 *     proved.
 *   - `/mcp` serves the tools to a caller with one of those tokens, and
 *     `look_up_order` then answers only that customer's orders; or, when the
 *     handler is given a key, to a caller with the key, who sees every order
 *     (the shop's own back office, and the agent of the README's script).
 *     Every other caller is refused with 401.
 *
 * Stateless: each request gets a fresh MCP server and transport, so nothing
 * is shared between calls and any number of copies can serve the same
 * tokens, given the same signing key.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { ORDERS, REFUND_POLICY } from "./orders.js";

/** Where the shop's stand-in sign-in hands out a customer's token. */
export const TOKEN_PATH = "/host/token";
/** Where the tools are served. */
export const MCP_PATH = "/mcp";
/** How long a customer's token lasts: long enough for a conversation's turn, short enough to need renewing. */
export const TOKEN_TTL_SECONDS = 300;

export interface OrderDeskToolsOptions {
  /** The key that signs and checks customers' tokens: 32 random bytes, the same for every copy that serves them. */
  readonly signingKey: Uint8Array;
  /** The shop's own key: a caller sending it sees every order. Unset, only customers' tokens are served. */
  readonly key?: string;
  /** Hears each call, in one line; nothing by default. */
  readonly log?: (line: string) => void;
  /** Unix milliseconds; injectable so a test can let a token expire. */
  readonly now?: () => number;
}

/** The signing key, as Web Crypto holds it (named from the call, so no DOM or Node-only type is needed). */
type HmacKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/** Who a request to the tools is: the shop itself (by its key), or one customer (by their token). */
type Caller = { readonly kind: "shop" } | { readonly kind: "customer"; readonly email: string };

/** The handler: every path of the order desk's tool server. */
export function orderDeskTools(options: OrderDeskToolsOptions): (request: Request) => Promise<Response> {
  const log = options.log ?? (() => {});
  const now = options.now ?? Date.now;
  // Copied, so the key's bytes sit in a plain ArrayBuffer, as Web Crypto's
  // types ask on every runtime.
  const hmac = crypto.subtle.importKey("raw", new Uint8Array(options.signingKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

  return async (request) => {
    const path = new URL(request.url).pathname;
    if (path === TOKEN_PATH) return issueToken(request, await hmac, now);
    if (path !== MCP_PATH) return new Response(null, { status: 404 });

    const caller = await callerOf(request, options.key, await hmac, now);
    if (caller === undefined) {
      log("refused a call with no key and no customer's token");
      return new Response("This server needs its key or a customer's token.\n", {
        status: 401,
        headers: { "Content-Type": "text/plain" },
      });
    }
    const mcp = tools(caller, log);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await mcp.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      await transport.close();
      await mcp.close();
    }
  };
}

/** The two tools, on a fresh MCP server, as `caller` sees them. */
function tools(caller: Caller, log: (line: string) => void): McpServer {
  const who = caller.kind === "shop" ? "the shop" : caller.email;
  const mcp = new McpServer({ name: "order-desk", version: "1.0.0" });
  mcp.registerTool(
    "look_up_order",
    {
      description:
        "Looks up one of the shop's orders by its number and returns its status, items (with whether each is final sale), carrier, tracking number, delivery date and the last day it can be returned.",
      inputSchema: { order_id: z.string().describe("The order number, four digits, like 1042") },
      annotations: { readOnlyHint: true },
    },
    ({ order_id }) => {
      log(`look_up_order ${order_id} for ${who}`);
      // Own keys only: an inherited name (`__proto__`, `constructor`) is no order.
      const order = Object.hasOwn(ORDERS, order_id) ? ORDERS[order_id] : undefined;
      // Another customer's order reads as no order at all: its number says
      // nothing about whether it exists.
      return order === undefined || (caller.kind === "customer" && order.customer !== caller.email)
        ? { isError: true, content: [{ type: "text", text: `No order ${order_id}. Order numbers are four digits, like 1042.` }] }
        : { content: [{ type: "text", text: JSON.stringify(order) }] };
    },
  );
  mcp.registerTool(
    "refund_policy",
    {
      description: "Returns the shop's refund and return policy.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => {
      log(`refund_policy for ${who}`);
      return { content: [{ type: "text", text: REFUND_POLICY }] };
    },
  );
  return mcp;
}

/** `POST { "user": "<email>" }` answers `{ token }` for that customer. */
async function issueToken(request: Request, key: HmacKey, now: () => number): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  let user: unknown;
  try {
    user = ((await request.json()) as { user?: unknown }).user;
  } catch {
    user = undefined;
  }
  if (typeof user !== "string" || !/^[^\s@]+@[^\s@]+$/.test(user)) {
    return Response.json({ error: 'send { "user": "<the customer\'s email>" }' }, { status: 400 });
  }
  const claims: TokenClaims = { sub: user, jti: crypto.randomUUID(), exp: Math.floor(now() / 1000) + TOKEN_TTL_SECONDS };
  return Response.json({ token: await signToken(claims, key) });
}

/** The caller a request's `Authorization: Bearer …` names, or undefined for none the server serves. */
async function callerOf(request: Request, shopKey: string | undefined, key: HmacKey, now: () => number): Promise<Caller | undefined> {
  const bearer = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (bearer === undefined) return undefined;
  if (shopKey !== undefined && shopKey !== "" && (await sameText(bearer, shopKey, key))) return { kind: "shop" };
  const claims = await verifyToken(bearer, key, now);
  return claims === undefined ? undefined : { kind: "customer", email: claims.sub };
}

/** A customer's token's claims: who, which token, until when (Unix seconds). */
interface TokenClaims {
  readonly sub: string;
  readonly jti: string;
  readonly exp: number;
}

const text = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(value: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/** A token in the JWT shape (HS256), so any JWT library reads it. */
async function signToken(claims: TokenClaims, key: HmacKey): Promise<string> {
  const unsigned = `${base64url(text.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })))}.${base64url(text.encode(JSON.stringify(claims)))}`;
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, text.encode(unsigned)));
  return `${unsigned}.${base64url(signature)}`;
}

/** The claims of a token this server signed and that has not expired; undefined for any other. */
async function verifyToken(token: string, key: HmacKey, now: () => number): Promise<TokenClaims | undefined> {
  const [header, body, signature, ...rest] = token.split(".");
  if (header === undefined || body === undefined || signature === undefined || rest.length > 0) return undefined;
  const signed = fromBase64url(signature);
  if (signed === undefined || !(await crypto.subtle.verify("HMAC", key, signed, text.encode(`${header}.${body}`)))) return undefined;
  const decoded = fromBase64url(body);
  if (decoded === undefined) return undefined;
  let claims: unknown;
  try {
    claims = JSON.parse(new TextDecoder().decode(decoded));
  } catch {
    return undefined;
  }
  if (typeof claims !== "object" || claims === null) return undefined;
  const { sub, jti, exp } = claims as Record<string, unknown>;
  if (typeof sub !== "string" || typeof jti !== "string" || typeof exp !== "number") return undefined;
  return exp * 1000 > now() ? { sub, jti, exp } : undefined;
}

/** Whether two strings are equal, compared through their HMACs so the time taken says nothing about where they differ. */
async function sameText(given: string, wanted: string, key: HmacKey): Promise<boolean> {
  const [a, b] = await Promise.all([given, wanted].map(async (value) => new Uint8Array(await crypto.subtle.sign("HMAC", key, text.encode(value)))));
  return a !== undefined && b !== undefined && a.length === b.length && a.every((byte, index) => byte === b[index]);
}
