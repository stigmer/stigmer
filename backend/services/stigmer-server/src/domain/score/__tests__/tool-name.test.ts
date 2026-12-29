/**
 * Pins how a check's reason names a tool (../tool-name.ts): an MCP tool by
 * its own name, the server kept only when another tool of the run has the
 * same name on a different server (or a plain tool has that name), and
 * every other name as written.
 */
import { describe, expect, it } from "vitest";

import { toolNameAsRead } from "../tool-name.js";

describe("toolNameAsRead", () => {
  it("reads an MCP tool by its own name", () => {
    expect(
      toolNameAsRead("mcp__ledger__post_adjustment", [
        "mcp__ledger__post_adjustment",
        "mcp__ledger__list_entries",
        "Bash",
      ]),
    ).toBe("post_adjustment");
  });

  it("keeps the server where two servers' tools share the name", () => {
    const run = ["mcp__ledger__list_entries", "mcp__books__list_entries"];
    expect(toolNameAsRead("mcp__ledger__list_entries", run)).toBe(
      "list_entries (ledger)",
    );
    expect(toolNameAsRead("mcp__books__list_entries", run)).toBe(
      "list_entries (books)",
    );
  });

  it("keeps the server where a plain tool has the MCP tool's name", () => {
    expect(toolNameAsRead("mcp__files__Read", ["Read"])).toBe("Read (files)");
  });

  it("reads a plugin's server, whose name has single underscores", () => {
    expect(toolNameAsRead("mcp__plugin_thermos_My_Server__search", [])).toBe(
      "search",
    );
  });

  it("reads every other name as written", () => {
    expect(toolNameAsRead("Bash", ["mcp__shell__Bash"])).toBe("Bash");
    expect(toolNameAsRead("mcp__", [])).toBe("mcp__");
  });
});
