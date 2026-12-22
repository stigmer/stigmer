/**
 * The agent overview's words, as pure functions: a tool list entry in plain
 * words (a built-in tool, an MCP server's tool or all of them, a plugin's
 * server, a pattern), a hook rule's sentence (before or after a tool, any
 * tool, an MCP tool, another event), what a gone, hidden or narrower part's
 * row says, which visibilities are narrower, and a list sent back without
 * one reference, every other one kept by its id and pin.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import {
  goneWords,
  hiddenWords,
  hookRuleInWords,
  isNarrower,
  narrowerWords,
  toolInPlainWords,
} from "../anatomy-words";
import { standingOf, visibilityRank } from "../part-rows";
import { withoutReference } from "../references";

describe("toolInPlainWords", () => {
  it.each([
    ["Read", "Read files"],
    ["Bash(git push *)", "Run commands matching git push *"],
    ["Custom(x)", "Custom matching x"],
    ["mcp__ledger__*", "Every ledger action"],
    ["mcp__ledger__.*", "Every ledger action"],
    ["mcp__banking__get_*", "banking actions starting get_"],
    ["mcp__banking__get_balance", "banking: get_balance"],
    ["mcp__plugin_ledger-tools_erp", "Every erp action (from ledger-tools)"],
    ["SomethingNew", "SomethingNew"],
  ])("says %s as %s", (entry, words) => {
    expect(toolInPlainWords(entry)).toBe(words);
  });
});

describe("hookRuleInWords", () => {
  it("names the tool, before or after, and what the condition matches", () => {
    expect(
      hookRuleInWords({
        event: "PreToolUse",
        matcher: "Write",
        condition: "Write(closed-months/**)",
      }),
    ).toBe("Before it writes a new file, matching closed-months/**");
    expect(
      hookRuleInWords({
        event: "PostToolUse",
        matcher: "Edit|Bash",
        condition: "",
      }),
    ).toBe("After it writes or changes a file or it runs a command");
  });

  it("names an MCP tool by server and action, a built-in by what it does, and any tool for an empty matcher", () => {
    expect(
      hookRuleInWords({
        event: "PreToolUse",
        matcher: "mcp__ledger__propose_adjustment",
        condition: "",
      }),
    ).toBe("Before it calls ledger: propose_adjustment");
    expect(
      hookRuleInWords({ event: "PreToolUse", matcher: "Read", condition: "" }),
    ).toBe("Before Read files");
    expect(
      hookRuleInWords({ event: "PreToolUse", matcher: "*", condition: "" }),
    ).toBe("Before it uses any tool");
  });

  it("says another event in its own words, or as it is named when it has none", () => {
    expect(
      hookRuleInWords({ event: "SessionStart", matcher: "", condition: "" }),
    ).not.toBe("");
    expect(
      hookRuleInWords({ event: "SomeFutureEvent", matcher: "", condition: "" }),
    ).toBe("SomeFutureEvent");
  });
});

describe("a gone, hidden or narrower part's words", () => {
  it("says a plugin another organization deleted apart from one deleted here", () => {
    expect(goneWords("plugin", true).line).toBe(
      "Listed from another organization, which deleted it. Conversations run without it.",
    );
    expect(goneWords("plugin", false).line).toBe(
      "Deleted since it was added. Conversations run without it.",
    );
    expect(goneWords("skill", true)).toEqual({
      name: "deleted skill",
      line: "Deleted since it was added. Conversations run without it.",
    });
  });

  it("says a hidden skill is left out and any other part makes conversations fail", () => {
    expect(hiddenWords("skill").lead).toBe(
      "Your conversations run without it.",
    );
    expect(hiddenWords("agent").lead).toBe(
      "Conversations you start fail when they reach it.",
    );
  });

  it("says who misses a part seen by fewer people than the agent", () => {
    expect(narrowerWords("skill", 1, 3)).toEqual({
      lead: "Some people's conversations run without it.",
      line: "Private to you, but this agent is visible to your organization: members it isn't shared with run it without this skill.",
    });
    expect(narrowerWords("plugin", 3, 4)).toEqual({
      lead: "Fails for some people.",
      line: "Visible to your organization only, but this agent is visible to your organization's child organizations: their members have their conversations fail when they reach it.",
    });
  });

  it("ranks visibilities, widest last, and calls a part narrower only when both are known", () => {
    expect(visibilityRank(ApiResourceVisibility.visibility_private)).toBe(1);
    expect(visibilityRank(ApiResourceVisibility.visibility_org)).toBe(3);
    expect(visibilityRank(ApiResourceVisibility.visibility_child_orgs)).toBe(4);
    expect(visibilityRank(undefined)).toBe(0);
    expect(isNarrower(1, 3)).toBe(true);
    expect(isNarrower(3, 3)).toBe(false);
    expect(isNarrower(0, 3)).toBe(false);
  });

  it("gives a narrower part's standing only to an editor, and only under an agent wider than private", () => {
    const ref = create(ApiResourceReferenceSchema, {
      org: "org_acme",
      slug: "rules",
    });
    const read = {
      state: "read" as const,
      ref,
      resource: {
        metadata: { visibility: ApiResourceVisibility.visibility_private },
      },
    };
    expect(
      standingOf(read, ApiResourceVisibility.visibility_org, true),
    ).toEqual({ kind: "narrower", part: 1, agent: 3 });
    expect(
      standingOf(read, ApiResourceVisibility.visibility_org, false),
    ).toEqual({ kind: "fine" });
    expect(
      standingOf(read, ApiResourceVisibility.visibility_private, true),
    ).toEqual({ kind: "fine" });
    expect(
      standingOf(
        { state: "failed", ref },
        ApiResourceVisibility.visibility_org,
        true,
      ),
    ).toEqual({ kind: "fine" });
  });
});

describe("withoutReference", () => {
  it("drops the one reference and keeps every other one by its id and pin", () => {
    const refs = [
      create(ApiResourceReferenceSchema, {
        org: "org_acme",
        slug: "gone",
        id: "plg_1",
      }),
      create(ApiResourceReferenceSchema, {
        org: "org_acme",
        slug: "kept",
        id: "plg_2",
        version: "v3",
      }),
      create(ApiResourceReferenceSchema, { org: "org_acme", slug: "typed" }),
    ];
    expect(withoutReference(refs, 0)).toEqual([
      { org: "org_acme", slug: "", id: "plg_2", version: "v3" },
      { org: "org_acme", slug: "typed" },
    ]);
  });
});
