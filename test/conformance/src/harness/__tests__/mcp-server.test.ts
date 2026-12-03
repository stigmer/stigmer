// Unit arms for the MCP tool fixture's path-named tool surfaces: the default
// `/mcp` stays the one-tool echo server every existing suite pins by exact
// tool list, an explicit `/mcp/echo,fail` exposes both, `/mcp/lookup_order`
// serves the fixed order table and refuses an unknown id as a tool error,
// `echo_destructive` alone carries `destructiveHint: true` (the mark the
// approval default asks on), and an unknown name is refused rather than served
// as a guess; and the name a model calls a server's tool by
// (`mcpToolName`); and a fixture served at a public origin (a tunnel), on a
// port given ahead, naming that origin in its URL and its document; and
// the host posture (`serveHostTokens`): its issuer gives a user a token,
// its surface serves the echoes to that token alone, naming its user and
// id, and refuses no token, an expired one and another key's with 401;
// its check refuses a token of another shape, claims that are not JSON or
// lack a field, and its issuer refuses a body that is not JSON.
// Driven over loopback with the real MCP client; no runner, no target.
// Domain: conformance harness (execution engine).
import { createHmac } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DESTRUCTIVE_ECHO_TOOL_NAME,
  ECHO_TOOL_NAME,
  FAIL_TOOL_NAME,
  FIXTURE_ORDERS,
  HOST_MCP_PATH,
  SIGNED_IN_CALLER,
  loginTokenId,
  HOST_TOKEN_PATH,
  LOOKUP_ORDER_TOOL_NAME,
  MODEL_TOOL_NAME_MAX,
  McpToolFixture,
  mcpToolName,
  signHostToken,
  toolsForPath,
  verifyHostToken,
} from "../mcp-server";

const fixture = new McpToolFixture();

beforeAll(async () => {
  await fixture.start();
});

afterAll(async () => {
  await fixture.close();
});

async function connect(url: string, token?: string): Promise<Client> {
  const client = new Client({ name: "conformance-unit", version: "0.0.0" });
  const requestInit = token === undefined ? undefined : { headers: { Authorization: `Bearer ${token}` } };
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit }));
  return client;
}

describe("toolsForPath", () => {
  it("maps the bare path to the echo-only surface and an explicit list to exactly those tools", () => {
    expect(toolsForPath("/mcp")).toEqual([ECHO_TOOL_NAME]);
    expect(toolsForPath("/mcp/echo,fail")).toEqual([ECHO_TOOL_NAME, FAIL_TOOL_NAME]);
    expect(toolsForPath("/mcp/fail")).toEqual([FAIL_TOOL_NAME]);
    expect(toolsForPath("/mcp/lookup_order")).toEqual([LOOKUP_ORDER_TOOL_NAME]);
  });

  it("refuses an unknown tool name or a foreign path", () => {
    expect(toolsForPath("/mcp/echo,crash")).toBeUndefined();
    expect(toolsForPath("/other")).toBeUndefined();
  });
});

describe("McpToolFixture tool surfaces", () => {
  it("serves only echo at the default url — the surface the connect suite pins by exact list", async () => {
    const client = await connect(fixture.url());
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual([ECHO_TOOL_NAME]);
    } finally {
      await client.close();
    }
  });

  it("serves echo and fail at the two-tool url, and fail answers a tool error carrying its message", async () => {
    const client = await connect(fixture.url([ECHO_TOOL_NAME, FAIL_TOOL_NAME]));
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([ECHO_TOOL_NAME, FAIL_TOOL_NAME]);

      const result = await client.callTool({ name: FAIL_TOOL_NAME, arguments: { message: "boom" } });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("boom");
    } finally {
      await client.close();
    }
  });

  it("serves lookup_order alone at its url: a known id answers its record, an unknown id a tool error", async () => {
    const client = await connect(fixture.url([LOOKUP_ORDER_TOOL_NAME]));
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual([LOOKUP_ORDER_TOOL_NAME]);

      const found = await client.callTool({ name: LOOKUP_ORDER_TOOL_NAME, arguments: { order_id: "ORD-4821" } });
      expect(found.isError).toBeFalsy();
      const [first] = found.content as Array<{ type: string; text: string }>;
      expect(JSON.parse(first!.text)).toEqual(FIXTURE_ORDERS["ORD-4821"]);

      const missing = await client.callTool({ name: LOOKUP_ORDER_TOOL_NAME, arguments: { order_id: "ORD-0000" } });
      expect(missing.isError).toBe(true);
      expect(JSON.stringify(missing.content)).toContain("ORD-0000");
    } finally {
      await client.close();
    }
  });

  it("marks echo_destructive, and only it, destructive; it echoes like echo", async () => {
    const client = await connect(fixture.url([ECHO_TOOL_NAME, DESTRUCTIVE_ECHO_TOOL_NAME]));
    try {
      const { tools } = await client.listTools();
      const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.destructiveHint]));
      expect(hints).toEqual({ [ECHO_TOOL_NAME]: undefined, [DESTRUCTIVE_ECHO_TOOL_NAME]: true });

      const result = await client.callTool({ name: DESTRUCTIVE_ECHO_TOOL_NAME, arguments: { text: "same bytes" } });
      expect(result.isError).toBeFalsy();
      expect(result.content).toEqual([{ type: "text", text: "same bytes" }]);
    } finally {
      await client.close();
    }
  });

  it("refuses an unknown surface by name", async () => {
    const response = await fetch(`${fixture.url()}/nope`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("unknown tool surface");
  });
});

describe("the OAuth posture's metadata document", () => {
  it("serves the RFC 9728 document naming the login server only when the posture names one, each naming the resource its URL describes, and never a metadata document otherwise", async () => {
    const origin = new URL(fixture.url()).origin;
    try {
      fixture.requireOAuth({ resourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource` });
      const without = await fetch(`${origin}/.well-known/oauth-protected-resource`);
      expect(without.status).toBe(405);

      fixture.requireOAuth({
        resourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource`,
        authorizationServerOrigin: "http://127.0.0.1:1/login",
      });
      const served = await fetch(`${origin}/.well-known/oauth-protected-resource`);
      expect(served.status).toBe(200);
      expect(await served.json()).toEqual({ resource: origin, authorization_servers: ["http://127.0.0.1:1/login"] });
      // The path-suffixed document names the fixture's URL, the identifier
      // its own URL was built from.
      const suffixed = await fetch(`${origin}/.well-known/oauth-protected-resource/mcp`);
      expect(await suffixed.json()).toEqual({ resource: fixture.url(), authorization_servers: ["http://127.0.0.1:1/login"] });
      // The challenge itself is unchanged by the document.
      const challenged = await fetch(fixture.url(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      });
      expect(challenged.status).toBe(401);
      expect(challenged.headers.get("www-authenticate")).toContain("resource_metadata=");
    } finally {
      fixture.requireOAuth(undefined);
    }
  });
});

describe("a fixture served at a public origin", () => {
  it("listens on the port it is given and names the public origin in its URL and its resource document", async () => {
    const probe = new McpToolFixture();
    await probe.start();
    const port = Number(new URL(probe.url()).port);
    await probe.close();

    const tunnelled = new McpToolFixture();
    tunnelled.publicOrigin = "https://tools.example.trycloudflare.com";
    await tunnelled.start(port);
    try {
      expect(tunnelled.url()).toBe("https://tools.example.trycloudflare.com/mcp");
      tunnelled.requireOAuth({
        resourceMetadataUrl: "https://tools.example.trycloudflare.com/.well-known/oauth-protected-resource",
        authorizationServerOrigin: "https://login.example.trycloudflare.com",
      });
      const document = await fetch(`http://127.0.0.1:${port}/.well-known/oauth-protected-resource/mcp`);
      expect(await document.json()).toEqual({
        resource: "https://tools.example.trycloudflare.com/mcp",
        authorization_servers: ["https://login.example.trycloudflare.com"],
      });
    } finally {
      await tunnelled.close();
    }
  });
});

describe("a host's own tool server", () => {
  const host = new McpToolFixture();
  // Every token it issues is already expired: the same key, past its time.
  const expiring = new McpToolFixture();

  beforeAll(async () => {
    await Promise.all([host.start(), expiring.start()]);
    host.serveHostTokens();
    expiring.serveHostTokens({ ttlSeconds: -1 });
  });

  afterAll(async () => {
    await Promise.all([host.close(), expiring.close()]);
  });

  const originOf = (fixture: McpToolFixture): string => new URL(fixture.url()).origin;

  /** A token from the host's issuer over HTTP, as the host's backend asks for one. */
  async function issued(user: string): Promise<string> {
    const response = await fetch(`${originOf(host)}${HOST_TOKEN_PATH}`, { method: "POST", body: JSON.stringify({ user }) });
    expect(response.status).toBe(200);
    return ((await response.json()) as { token: string }).token;
  }

  /** What a bare JSON-RPC initialize gets at a fixture's host surface with `authorization`. */
  async function answerTo(fixture: McpToolFixture, authorization?: string): Promise<{ status: number; challenge: string | null }> {
    const response = await fetch(`${originOf(fixture)}${HOST_MCP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(authorization === undefined ? {} : { authorization }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    await response.body?.cancel();
    return { status: response.status, challenge: response.headers.get("www-authenticate") };
  }

  /** The text `echo` answers at the host surface on `token`. */
  async function echoOn(token: string, text: string): Promise<unknown> {
    const client = await connect(`${originOf(host)}${HOST_MCP_PATH}`, token);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([DESTRUCTIVE_ECHO_TOOL_NAME, ECHO_TOOL_NAME].sort());
      return (await client.callTool({ name: ECHO_TOOL_NAME, arguments: { text } })).content;
    } finally {
      await client.close();
    }
  }

  it("serves the echoes to a token its issuer gave, naming the token's user and its id, a new id per token", async () => {
    const first = await echoOn(await issued("user_123"), "hi");
    const second = await echoOn(await issued("user_456"), "hi");
    const shape = (user: string) => [{ type: "text", text: expect.stringMatching(new RegExp(`^hi \\(as ${user}, token [0-9a-f-]{36}\\)$`)) }];
    expect(first).toEqual(shape("user_123"));
    expect(second).toEqual(shape("user_456"));
    const idOf = (content: unknown) => /token ([0-9a-f-]{36})/.exec(JSON.stringify(content))?.[1];
    expect(idOf(first)).not.toBe(idOf(second));
  });

  it("refuses no token, a malformed one, another issuer's and an expired one with 401", async () => {
    expect(await answerTo(host)).toEqual({ status: 401, challenge: "Bearer" });
    expect((await answerTo(host, "Bearer not.a.token")).status).toBe(401);
    expect((await answerTo(host, `Bearer ${expiring.issueHostToken("user_123")}`)).status, "another issuer's").toBe(401);
    expect((await answerTo(expiring, `Bearer ${expiring.issueHostToken("user_123")}`)).status, "its own, expired").toBe(401);
    expect((await answerTo(host, `Bearer ${await issued("user_123")}`)).status, "its own, current").toBe(200);
  });

  it("issues only for a named user, over POST", async () => {
    expect((await fetch(`${originOf(host)}${HOST_TOKEN_PATH}`, { method: "POST", body: "{}" })).status).toBe(400);
    expect((await fetch(`${originOf(host)}${HOST_TOKEN_PATH}`)).status).toBe(405);
  });

  it("checks a token's shape, signature, claims and expiry", () => {
    const key = Buffer.alloc(32, 7);
    const claims = { sub: "user_123", jti: "4b8f", exp: Math.floor(Date.now() / 1000) + 60 };
    expect(verifyHostToken(signHostToken(claims, key), key)).toEqual(claims);
    expect(verifyHostToken(signHostToken(claims, key), Buffer.alloc(32, 8)), "another key").toBeUndefined();
    expect(verifyHostToken("a.b", key), "two parts").toBeUndefined();
    expect(verifyHostToken(`${signHostToken(claims, key)}.extra`, key), "four parts").toBeUndefined();
    const signedRaw = (raw: string): string => {
      const unsigned = `${Buffer.from("{}").toString("base64url")}.${Buffer.from(raw).toString("base64url")}`;
      return `${unsigned}.${createHmac("sha256", key).update(unsigned).digest("base64url")}`;
    };
    expect(verifyHostToken(signedRaw("not json"), key), "claims that are not JSON").toBeUndefined();
    expect(verifyHostToken(signedRaw(JSON.stringify({ sub: "user_123", exp: claims.exp })), key), "no jti").toBeUndefined();
    expect(verifyHostToken(signHostToken(claims, key), key, (claims.exp + 1) * 1000), "past its time").toBeUndefined();
  });

  it("refuses to issue before the posture is on, and refuses a body that is not JSON", async () => {
    expect(() => new McpToolFixture().issueHostToken("user_123")).toThrow(/serveHostTokens\(\) must be called/);
    expect((await fetch(`${originOf(host)}${HOST_TOKEN_PATH}`, { method: "POST", body: "user=user_123" })).status).toBe(400);
  });

  it("serves a token its own OAuth login gave when asked, naming the signed-in caller, and refuses any other", async () => {
    const fronted = new McpToolFixture();
    await fronted.start();
    try {
      fronted.serveHostTokens({ signedIn: (token) => token === "login-token-1" });
      const client = await connect(`${originOf(fronted)}${HOST_MCP_PATH}`, "login-token-1");
      try {
        expect((await client.callTool({ name: ECHO_TOOL_NAME, arguments: { text: "hi" } })).content).toEqual([
          { type: "text", text: `hi (as ${SIGNED_IN_CALLER}, token ${loginTokenId("login-token-1")})` },
        ]);
      } finally {
        await client.close();
      }
      expect(loginTokenId("login-token-1")).toMatch(/^[0-9a-f]{12}$/);
      expect((await answerTo(fronted, "Bearer login-token-2")).status, "a token the login never gave").toBe(401);
      expect((await answerTo(host, "Bearer login-token-1")).status, "a host that was not asked").toBe(401);
    } finally {
      await fronted.close();
    }
  });

  it("names its own resource document in the challenge when the fixture takes the OAuth posture", async () => {
    const origin = originOf(host);
    host.requireOAuth({ resourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource` });
    try {
      expect(await answerTo(host)).toEqual({
        status: 401,
        challenge: `Bearer realm="OAuth", resource_metadata="${origin}/.well-known/oauth-protected-resource${HOST_MCP_PATH}"`,
      });
    } finally {
      host.requireOAuth(undefined);
    }
  });
});

describe("mcpToolName", () => {
  it("writes the published grammar, and refuses a name the engine would have to fit", () => {
    expect(mcpToolName("fixture-own", ECHO_TOOL_NAME)).toBe("mcp__fixture-own__echo");
    const longest = "s".repeat(MODEL_TOOL_NAME_MAX - "mcp__".length - "__".length - ECHO_TOOL_NAME.length);
    expect(mcpToolName(longest, ECHO_TOOL_NAME)).toHaveLength(MODEL_TOOL_NAME_MAX);
    expect(() => mcpToolName(`${longest}s`, ECHO_TOOL_NAME)).toThrow(/longer than 64 characters/);
  });
});
