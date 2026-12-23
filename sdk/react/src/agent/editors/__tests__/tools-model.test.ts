/**
 * The tools editor's model: the stored lists read as On or Off by the
 * runner's rule (never first, an empty "only these" meaning every tool, a
 * specifier governing the whole tool, an MCP entry naming a server, an
 * action or every server), and written back as one list chosen by the one
 * question. Each case pins a way a save could quietly change what the agent
 * may do: an entry the editor doesn't show must stay in its list, a server
 * that hasn't answered must keep its entries while nothing about it changed,
 * a built-in left as it was must keep its specifier (`Agent(researcher)`),
 * the shell must never be listed as on without a computer, and a list must
 * be rewritten whole when the question flips.
 */
import { describe, expect, it } from "vitest";
import {
  hasBothLists,
  readTools,
  serverOn,
  writeTools,
  type ToolServer,
} from "../tools-model";

const LEDGER: ToolServer = {
  segment: "ledger",
  actions: ["list_entries", "post_adjustment"],
};
const SILENT: ToolServer = { segment: "plugin_audit_trail", actions: null };

describe("readTools", () => {
  it("reads no lists as every tool on, new tools on", () => {
    const draft = readTools({ tools: [], disallowedTools: [] }, [LEDGER]);
    expect(draft.newTools).toBe("on");
    expect(draft.builtin.Bash).toBe(true);
    expect(draft.actions.ledger).toEqual({
      list_entries: true,
      post_adjustment: true,
    });
  });

  it("reads a specifier as the whole tool, and never before only", () => {
    const draft = readTools(
      {
        tools: ["Read", "Bash", "mcp__ledger__list_entries"],
        disallowedTools: ["Bash(git push *)"],
      },
      [LEDGER],
    );
    expect(draft.newTools).toBe("off");
    expect(draft.builtin.Read).toBe(true);
    expect(draft.builtin.Bash).toBe(false);
    expect(draft.builtin.Write).toBe(false);
    expect(draft.actions.ledger).toEqual({
      list_entries: true,
      post_adjustment: false,
    });
  });

  it("reads a whole server and every server", () => {
    expect(
      readTools({ tools: [], disallowedTools: ["mcp__ledger"] }, [LEDGER])
        .actions.ledger,
    ).toEqual({
      list_entries: false,
      post_adjustment: false,
    });
    expect(
      readTools({ tools: ["Read", "mcp__*"], disallowedTools: [] }, [LEDGER])
        .actions.ledger?.post_adjustment,
    ).toBe(true);
    expect(
      readTools({ tools: ["Task"], disallowedTools: [] }, []).builtin.Agent,
    ).toBe(true);
  });

  it("reads another server's entry as saying nothing about this one", () => {
    expect(
      readTools({ tools: [], disallowedTools: ["mcp__payroll"] }, [LEDGER])
        .actions.ledger,
    ).toEqual({ list_entries: true, post_adjustment: true });
  });

  it("says when the agent was written with both lists", () => {
    expect(hasBothLists({ tools: ["Read"], disallowedTools: ["Bash"] })).toBe(
      true,
    );
    expect(hasBothLists({ tools: [], disallowedTools: ["Bash"] })).toBe(false);
  });

  it("reads a server that hasn't answered by its whole-server entries", () => {
    expect(
      serverOn({ tools: [], disallowedTools: [] }, "plugin_audit_trail"),
    ).toBe(true);
    expect(
      serverOn(
        { tools: [], disallowedTools: ["mcp__plugin_audit_trail"] },
        "plugin_audit_trail",
      ),
    ).toBe(false);
    expect(
      serverOn(
        { tools: ["mcp__plugin_audit_trail__check"], disallowedTools: [] },
        "plugin_audit_trail",
      ),
    ).toBe(true);
    expect(
      serverOn({ tools: ["Read"], disallowedTools: [] }, "plugin_audit_trail"),
    ).toBe(false);
  });
});

describe("writeTools", () => {
  it("writes what is off when new tools turn on", () => {
    const stored = { tools: [], disallowedTools: [] };
    const draft = readTools(stored, [LEDGER]);
    const next = writeTools(
      {
        ...draft,
        builtin: { ...draft.builtin, WebSearch: false },
        actions: { ledger: { list_entries: true, post_adjustment: false } },
      },
      stored,
      [LEDGER],
      true,
    );
    expect(next).toEqual({
      tools: [],
      disallowedTools: ["WebSearch", "mcp__ledger__post_adjustment"],
    });
  });

  it("writes what is on, each action by name, when new tools wait", () => {
    const stored = { tools: [], disallowedTools: ["Bash"] };
    const draft = { ...readTools(stored, [LEDGER]), newTools: "off" as const };
    const next = writeTools(draft, stored, [LEDGER], true);
    expect(next.disallowedTools).toEqual([]);
    expect(next.tools).toContain("Read");
    expect(next.tools).toContain("Agent");
    expect(next.tools).not.toContain("Bash");
    expect(next.tools).toContain("mcp__ledger__post_adjustment");
  });

  it("rewrites an agent written with both lists as one, keeping what it doesn't show", () => {
    const stored = {
      tools: ["Read", "Grep", "Skill"],
      disallowedTools: ["Grep", "mcp__gone__x"],
    };
    const next = writeTools(readTools(stored, []), stored, [], true);
    // Read, on and left so, keeps its place; Grep, off, is not listed.
    expect(next).toEqual({
      tools: ["Read", "Skill"],
      disallowedTools: ["mcp__gone__x"],
    });
  });

  it("keeps a built-in's specifier while it is left as it was, never widening it", () => {
    const stored = {
      tools: ["Read", "Agent(researcher)"],
      disallowedTools: [],
    };
    expect(writeTools(readTools(stored, []), stored, [], true)).toEqual(stored);
    const never = { tools: [], disallowedTools: ["Bash(rm *)"] };
    expect(writeTools(readTools(never, []), never, [], true)).toEqual(never);
    // Turned off and on again by hand, it is written whole.
    const draft = readTools(stored, []);
    expect(
      writeTools(
        { ...draft, builtin: { ...draft.builtin, Read: false } },
        stored,
        [],
        true,
      ).tools,
    ).toEqual(["Agent(researcher)"]);
  });

  it("never lists the shell as on without a computer, and keeps its never entry", () => {
    const stored = { tools: ["Read", "Bash"], disallowedTools: [] };
    expect(writeTools(readTools(stored, []), stored, [], false).tools).toEqual([
      "Read",
    ]);
    const never = { tools: [], disallowedTools: ["Bash"] };
    expect(
      writeTools(readTools(never, []), never, [], false).disallowedTools,
    ).toEqual(["Bash"]);
  });

  it("keeps a silent server's entries exactly while nothing about it changed", () => {
    const stored = {
      tools: [],
      disallowedTools: ["mcp__plugin_audit_trail__delete"],
    };
    const next = writeTools(
      readTools(stored, [SILENT]),
      stored,
      [SILENT],
      true,
    );
    expect(next.disallowedTools).toEqual(["mcp__plugin_audit_trail__delete"]);
  });

  it("writes a silent server whole once its switch is touched", () => {
    const stored = {
      tools: [],
      disallowedTools: ["mcp__plugin_audit_trail__delete"],
    };
    const draft = {
      ...readTools(stored, [SILENT]),
      wholeServers: { plugin_audit_trail: false },
    };
    expect(writeTools(draft, stored, [SILENT], true).disallowedTools).toEqual([
      "mcp__plugin_audit_trail",
    ]);
  });

  it("writes a silent server whole by its reading when the question flips, so it never goes off unseen", () => {
    const stored = { tools: [], disallowedTools: [] };
    const draft = { ...readTools(stored, [SILENT]), newTools: "off" as const };
    expect(writeTools(draft, stored, [SILENT], true).tools).toContain(
      "mcp__plugin_audit_trail",
    );
  });

  it("keeps an entry it neither shows nor reads as a server, as stored", () => {
    const stored = { tools: [], disallowedTools: ["SlashCommand"] };
    expect(
      writeTools(readTools(stored, [LEDGER]), stored, [LEDGER], true)
        .disallowedTools,
    ).toContain("SlashCommand");
  });

  it("replaces every-server with each server on the agent", () => {
    const stored = { tools: [], disallowedTools: ["mcp__*"] };
    const next = writeTools(
      readTools(stored, [LEDGER, SILENT]),
      stored,
      [LEDGER, SILENT],
      true,
    );
    expect(next.disallowedTools).toEqual([
      "mcp__ledger__list_entries",
      "mcp__ledger__post_adjustment",
      "mcp__plugin_audit_trail",
    ]);
  });
});
