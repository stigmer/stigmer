import { describe, expect, it } from "vitest";
import {
  generateAliases,
  normalizeAlias,
  pluralize,
  toKebabCase,
  toSnakeCase,
} from "../aliases.js";

function normalized(aliases: string[]): Set<string> {
  return new Set(aliases.map(normalizeAlias));
}

describe("generateAliases", () => {
  it("derives the full McpServer alias set", () => {
    const found = normalized(
      generateAliases("McpServer", "MCP Server", "mcp", "mcp_server"),
    );
    for (const exp of [
      "mcpserver",
      "mcp-server",
      "mcp_server",
      "mcp",
      "mcpservers",
      "mcp-servers",
      "mcp_servers",
      "mcps",
    ]) {
      expect(found).toContain(exp);
    }
  });

  it("derives the Agent alias set", () => {
    const found = normalized(generateAliases("Agent", "Agent", "agt", "agent"));
    for (const exp of ["agent", "agt", "agents", "agts"]) {
      expect(found).toContain(exp);
    }
  });

  it("derives the Skill alias set", () => {
    const found = normalized(
      generateAliases("Skill", "Skill", "skl", "skill"),
    );
    for (const exp of ["skill", "skl", "skills", "skls"]) {
      expect(found).toContain(exp);
    }
  });

  it("derives the OAuthApp alias set including the canonical proto name", () => {
    // "OAuthApp" is the only kind whose PascalCase name has consecutive
    // capitals, so its split-derived forms (o-auth-app) diverge from the proto
    // enum name (oauth_app). Both families must be accepted: the canonical
    // spellings via protoName (stigmer/stigmer#470), and the historical
    // split-derived spellings for backward compatibility.
    const found = normalized(
      generateAliases("OAuthApp", "OAuth App", "oapp", "oauth_app"),
    );
    for (const exp of [
      "oauth_app",
      "oauth-app",
      "oauth_apps",
      "oauth-apps",
      "oauthapp",
      "oauthapps",
      "o_auth_app",
      "o-auth-app",
      "oapp",
      "oapps",
    ]) {
      expect(found).toContain(exp);
    }
  });

  it("derives the run kind's spellings from its renamed metadata", () => {
    const run = [...normalized(generateAliases("Run", "Run", "run", "run"))];
    expect(run).toEqual(expect.arrayContaining(["run", "runs"]));
    expect(run).not.toContain("agent");
    for (const alias of run) {
      expect(alias).not.toContain("execution");
    }
  });

  it("does not let a multi-word display name steal the parent's name", () => {
    // "Channel App" must NOT register "channel" (that belongs to Channel).
    const found = normalized(
      generateAliases("ChannelApp", "Channel App", "chapp", "channel_app"),
    );
    expect(found).not.toContain("channel");
    expect(found).toContain("channelapp");
    expect(found).toContain("channel-app");
    expect(found).toContain("chapp");

    // When the first word is not a prefix of the name, it is registered.
    const distinct = normalized(generateAliases("ApiKey", "Secret Key", "key", "api_key"));
    expect(distinct).toContain("secret");
    expect(distinct).toContain("secrets");
  });

  it("produces no duplicate normalized aliases", () => {
    // "agent" as protoName re-derives already-added forms — dedupe must hold.
    const aliases = generateAliases("Agent", "Agent", "agent", "agent");
    const lower = aliases.map(normalizeAlias);
    expect(new Set(lower).size).toBe(lower.length);
  });
});

describe("case conversion", () => {
  it.each([
    ["McpServer", "mcp-server"],
    ["Agent", "agent"],
    ["EvalRun", "eval-run"],
    ["ChannelApp", "channel-app"],
    ["", ""],
  ])("toKebabCase(%s) = %s", (input, expected) => {
    expect(toKebabCase(input)).toBe(expected);
  });

  it.each([
    ["McpServer", "mcp_server"],
    ["Agent", "agent"],
    ["EvalRun", "eval_run"],
    ["ChannelApp", "channel_app"],
    ["", ""],
  ])("toSnakeCase(%s) = %s", (input, expected) => {
    expect(toSnakeCase(input)).toBe(expected);
  });
});

describe("pluralize", () => {
  it.each([
    ["agent", "agents"],
    ["skill", "skills"],
    ["mcpserver", "mcpservers"],
    ["agents", "agents"],
    ["", ""],
  ])("pluralize(%s) = %s", (input, expected) => {
    expect(pluralize(input)).toBe(expected);
  });
});

describe("normalizeAlias", () => {
  it.each([
    ["Agent", "agent"],
    ["  agent  ", "agent"],
    ["MCP-Server", "mcp-server"],
    ["SKILL", "skill"],
    ["", ""],
  ])("normalizeAlias(%s) = %s", (input, expected) => {
    expect(normalizeAlias(input)).toBe(expected);
  });
});
