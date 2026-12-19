/**
 * Unit tests for the HTTP MCP login-refusal classifier.
 *
 * Verifies that `detectLoginRefusal` recognizes a real MCP OAuth challenge
 * (401 + `WWW-Authenticate: Bearer ...` per RFC 9728) as OAuthRequiredError,
 * any other 401 (a static key or token the server refused) as
 * LoginRefusedError, and does NOT misfire on a success, a 403 (often a block
 * in front of the server, not a refused login), another error status, or a
 * network fault — so it can only ever turn an opaque failure into a clearer
 * one, never mask a different cause such as an unreachable server
 * (stigmer/stigmer#3571).
 */

import { afterEach, describe, it, expect, vi } from "vitest";
import {
  LoginRefusedError,
  OAuthRequiredError,
  detectLoginRefusal,
  isOAuthChallenge,
  parseResourceMetadataUrl,
} from "../mcp-oauth-detect.js";

function mockFetchOnce(response: {
  status: number;
  wwwAuthenticate?: string;
}): void {
  const headers = new Headers();
  if (response.wwwAuthenticate !== undefined) {
    headers.set("www-authenticate", response.wwwAuthenticate);
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(null, { status: response.status, headers }),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isOAuthChallenge", () => {
  it("matches the MCP auth spec Bearer + OAuth realm challenge", () => {
    expect(
      isOAuthChallenge('Bearer realm="OAuth", resource_metadata="https://x/.well-known/oauth-protected-resource"'),
    ).toBe(true);
  });

  it("matches a Bearer challenge that only advertises resource_metadata", () => {
    expect(
      isOAuthChallenge('Bearer resource_metadata="https://x/.well-known/oauth-protected-resource"'),
    ).toBe(true);
  });

  it("does not match a plain Bearer 401 (invalid API key, not an OAuth requirement)", () => {
    expect(isOAuthChallenge('Bearer error="invalid_token"')).toBe(false);
  });

  it("does not match a non-Bearer scheme", () => {
    expect(isOAuthChallenge('Basic realm="oauth"')).toBe(false);
  });

  it("is empty-safe", () => {
    expect(isOAuthChallenge("")).toBe(false);
  });
});

describe("parseResourceMetadataUrl", () => {
  it("extracts the resource_metadata URL", () => {
    expect(
      parseResourceMetadataUrl(
        'Bearer realm="OAuth", resource_metadata="https://mcp.notion.com/.well-known/oauth-protected-resource/mcp"',
      ),
    ).toBe("https://mcp.notion.com/.well-known/oauth-protected-resource/mcp");
  });

  it("returns undefined when absent", () => {
    expect(parseResourceMetadataUrl('Bearer realm="OAuth"')).toBeUndefined();
  });
});

describe("detectLoginRefusal", () => {
  it("returns an OAuthRequiredError for a 401 OAuth challenge", async () => {
    mockFetchOnce({
      status: 401,
      wwwAuthenticate:
        'Bearer realm="OAuth", resource_metadata="https://mcp.notion.com/.well-known/oauth-protected-resource/mcp"',
    });

    const result = await detectLoginRefusal("https://mcp.notion.com/mcp", {}, "notion");

    expect(result).toBeInstanceOf(OAuthRequiredError);
    if (!(result instanceof OAuthRequiredError)) throw new Error("expected an OAuthRequiredError");
    expect(result.serverSlug).toBe("notion");
    expect(result.resourceMetadataUrl).toBe(
      "https://mcp.notion.com/.well-known/oauth-protected-resource/mcp",
    );
    // The message is self-contained and carries the "requires OAuth" marker the
    // connect wrappers key on.
    expect(result?.message).toContain("requires OAuth");
    expect(result?.message).toContain("notion");
  });

  it("returns a LoginRefusedError for a 401 that is NOT an OAuth challenge (invalid static token)", async () => {
    mockFetchOnce({ status: 401, wwwAuthenticate: 'Bearer error="invalid_token"' });

    const result = await detectLoginRefusal("https://api.example.com/mcp", {}, "example");

    expect(result).toBeInstanceOf(LoginRefusedError);
    expect(result).not.toBeInstanceOf(OAuthRequiredError);
    expect(result?.name).toBe("LoginRefusedError");
    expect(result?.message).toContain("example");
    expect(result?.message).toContain("HTTP 401");
  });

  it("returns a LoginRefusedError for a 401 with no challenge at all", async () => {
    mockFetchOnce({ status: 401 });
    expect(
      await detectLoginRefusal("https://api.example.com/mcp", {}, "example"),
    ).toBeInstanceOf(LoginRefusedError);
  });

  it.each([200, 403, 404, 500])("returns null on a %i response: no login was refused", async (status) => {
    mockFetchOnce({ status });
    expect(
      await detectLoginRefusal("https://api.example.com/mcp", {}, "example"),
    ).toBeNull();
  });

  it("returns null (never throws) when the probe itself fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    expect(
      await detectLoginRefusal("https://api.example.com/mcp", {}, "example"),
    ).toBeNull();
  });

  it("forwards the resolved headers to the probe request", async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL, _init?: RequestInit) =>
        new Response(null, { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await detectLoginRefusal(
      "https://api.example.com/mcp",
      { Authorization: "Bearer stale-token" },
      "example",
    );

    expect(fetchMock).toHaveBeenCalledOnce();
    const init = fetchMock.mock.calls[0]?.[1];
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer stale-token",
    );
    expect(init?.method).toBe("POST");
  });

  it("sends a complete initialize naming the runner, so servers that validate before they authenticate reach their 401 (#1188)", async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL, _init?: RequestInit) =>
        new Response(null, { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await detectLoginRefusal("https://mcp.example.com/mcp", undefined, "example");

    const init = fetchMock.mock.calls[0]?.[1];
    const body = JSON.parse(String(init?.body)) as {
      method: string;
      params: { protocolVersion?: string; capabilities?: object; clientInfo?: { name: string } };
    };
    expect(body.method).toBe("initialize");
    expect(body.params.protocolVersion).toBe("2025-06-18");
    expect(body.params.capabilities).toEqual({});
    expect(body.params.clientInfo?.name).toBe("stigmer-runner");
  });
});
