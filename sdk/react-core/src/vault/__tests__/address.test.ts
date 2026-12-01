/**
 * Pins the address rule (../address.ts), case for case with the server's own
 * address tests: the shapes a saved login is matched by (scheme and host
 * case, default ports, one trailing slash, query and fragment), the
 * refusals (a scheme other than http or https, credentials in the URL, a
 * placeholder, a value that does not parse), the bare host for Git with its
 * HTTPS port dropped, and two tools on one host keeping two addresses.
 */
import { describe, expect, it } from "vitest";
import { normalizeAddress } from "../address.js";

describe("normalizeAddress", () => {
  it.each([
    ["HTTPS://MCP.Linear.App/mcp/", "https://mcp.linear.app/mcp"],
    ["https://mcp.linear.app:443/mcp", "https://mcp.linear.app/mcp"],
    ["http://localhost:80/x", "http://localhost/x"],
    ["http://localhost:8080/mcp", "http://localhost:8080/mcp"],
    ["https://example.com:8443/a/", "https://example.com:8443/a"],
    ["https://example.com/a?token=1#frag", "https://example.com/a"],
    ["https://example.com/", "https://example.com"],
    ["  https://mcp.linear.app/mcp  ", "https://mcp.linear.app/mcp"],
    ["github.com", "github.com"],
    ["GitHub.com", "github.com"],
    ["github.com/", "github.com"],
    ["github.com:443", "github.com"],
    ["git.example.com:8443", "git.example.com:8443"],
  ])("normalizes %s", (input, want) => {
    expect(normalizeAddress(input)).toBe(want);
  });

  it("keeps two tools on one host apart", () => {
    expect(normalizeAddress("https://api.example.com/a")).not.toBe(
      normalizeAddress("https://api.example.com/b"),
    );
  });

  it("keeps the path's case: two paths differing only in case are two tools", () => {
    expect(normalizeAddress("https://api.example.com/MCP")).toBe("https://api.example.com/MCP");
  });

  it.each([
    "",
    "   ",
    "https://${HOST}/mcp",
    "https://api.example.com/${TEAM}/mcp",
    "ftp://files.example.com",
    "https://user:pass@api.example.com/mcp",
    "https://token@api.example.com/mcp",
    "not a host!",
    "https://",
  ])("refuses %j", (input) => {
    expect(normalizeAddress(input)).toBeNull();
  });
});

describe("the edges of the address rule", () => {
  it("refuses a value with a scheme that does not parse as a URL", () => {
    expect(normalizeAddress("https://exa mple.com/mcp")).toBeNull();
  });
});
