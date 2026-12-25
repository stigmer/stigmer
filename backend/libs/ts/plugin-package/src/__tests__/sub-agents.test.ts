/**
 * Pins sub-agent normalisation: `agents/*.md` read under vendor manifests
 * and recorded as ignored under a root-only manifest; the body as
 * instructions; name from frontmatter or file stem; Claude `skills:`
 * matched to the plugin's skills, by title too; `model` classified into an
 * alias (never an id); every other frontmatter field warned once; declared
 * agent paths that are files or directories.
 */

import { describe, expect, it } from "vitest";

import { classifyModel } from "../normalise/sub-agents.js";
import { claudePlugin, cursorPlugin, openPlugin } from "../testing.js";
import { accepted, kindsOf, read } from "../__test-utils__/read.js";

describe("discovery", () => {
  it("reads agents/*.md under a Cursor manifest into SubAgent shapes", () => {
    const plugin = accepted(
      read(
        cursorPlugin({
          agents: [{ file: "reviewer", frontmatter: { name: "code-reviewer", description: "Reviews code." }, body: "Review the diff carefully and report findings.\n" }],
        }),
      ),
    );
    expect(plugin.subAgents).toEqual([
      {
        name: "code-reviewer",
        description: "Reviews code.",
        instructions: "Review the diff carefully and report findings.",
        skillNames: [],
        path: "agents/reviewer.md",
      },
    ]);
  });

  it("records agents/ as ignored, unread, under a root-only manifest", () => {
    const files = openPlugin();
    files.set("agents/x.md", "---\nname: x\n---\nthis frontmatter would be fine");
    const plugin = accepted(read(files));
    expect(plugin.subAgents).toEqual([]);
    expect(plugin.ignored).toEqual([{ kind: "agents", path: "agents/" }]);
  });

  it("reads declared agent files and directories, replacing the default directory", () => {
    const files = claudePlugin({ manifest: { agents: ["./custom/one.md", "./more/"] } });
    files.set("custom/one.md", "---\nname: one\n---\nDo the first thing well.");
    files.set("more/two.md", "---\nname: two\n---\nDo the second thing well.");
    files.set("agents/ignored.md", "---\nname: three\n---\nNot read: the manifest replaced agents/.");
    const plugin = accepted(read(files));
    expect(plugin.subAgents.map((a) => a.name)).toEqual(["one", "two"]);
  });

  it("names a bare prompt after its file with a warning", () => {
    const outcome = read(claudePlugin({ agents: [{ file: "helper", frontmatter: null, body: "You help with everything, patiently." }] }));
    expect(kindsOf(outcome)).toEqual({ errors: [], warnings: ["sub-agent-name-defaulted"] });
    expect(accepted(outcome).subAgents[0]).toMatchObject({ name: "helper", instructions: "You help with everything, patiently." });
  });
});

describe("frontmatter fields", () => {
  it("reads an unquoted colon in a one-line value as text", () => {
    const files = claudePlugin();
    files.set("agents/a.md", "---\nname: a\ndescription: Use for one thing: reviews.\n---\nReview the diff carefully.");
    const outcome = read(files);
    expect(kindsOf(outcome)).toEqual({ errors: [], warnings: [] });
    expect(accepted(outcome).subAgents[0]).toMatchObject({ name: "a", description: "Use for one thing: reviews." });
  });

  it("matches Claude skills: to the plugin's skills and warns on the rest", () => {
    const outcome = read(
      claudePlugin({
        skills: [{ name: "known", description: "d" }],
        agents: [{ file: "a", frontmatter: { skills: ["known", "unknown"] } }],
      }),
    );
    expect(kindsOf(outcome).warnings).toEqual(["sub-agent-skill-unknown"]);
    expect(accepted(outcome).subAgents[0]?.skillNames).toEqual(["known"]);
  });

  it.each([
    ["its title", ["X MCP guide"]],
    ["the derived name", ["x-mcp-guide"]],
    ["both, recorded once", ["X MCP guide", "x-mcp-guide"]],
  ])("finds a title-named skill by %s, under the derived name", (_by, skills) => {
    const outcome = read(
      claudePlugin({
        skills: [{ name: "X MCP guide", dir: "x-mcp-guide", description: "d" }],
        agents: [{ file: "a", frontmatter: { skills } }],
      }),
    );
    expect(kindsOf(outcome)).toEqual({ errors: [], warnings: ["skill-name-derived"] });
    expect(accepted(outcome).subAgents[0]?.skillNames).toEqual(["x-mcp-guide"]);
  });

  it("warns, as the file wrote it, on a title that names none of the plugin's skills", () => {
    const outcome = read(
      claudePlugin({
        skills: [{ name: "X MCP guide", dir: "x-mcp-guide", description: "d" }],
        agents: [{ file: "a", frontmatter: { skills: ["X Money guide", "スキル"] } }],
      }),
    );
    expect(kindsOf(outcome).warnings).toEqual(["skill-name-derived", "sub-agent-skill-unknown", "sub-agent-skill-unknown"]);
    const unknown = outcome.warnings.filter((w) => w.kind === "sub-agent-skill-unknown").map((w) => w.detail);
    expect(unknown).toEqual(["X Money guide", "スキル"]);
    expect(accepted(outcome).subAgents[0]?.skillNames).toEqual([]);
  });

  it("classifies model into an alias and warns on one it cannot map", () => {
    const outcome = read(
      cursorPlugin({
        agents: [
          { file: "fast", frontmatter: { model: "fast" } },
          { file: "sonnet", frontmatter: { model: "claude-sonnet-4-6" } },
          { file: "inherit", frontmatter: { model: "inherit" } },
          { file: "grok", frontmatter: { model: "grok-4.6[effort=xhigh]" } },
          { file: "none", frontmatter: {} },
        ],
      }),
    );
    expect(kindsOf(outcome).warnings).toEqual(["sub-agent-model-unknown"]);
    const hints = accepted(outcome).subAgents.map((a) => [a.name, a.modelHint?.alias]);
    expect(hints).toEqual([
      ["fast", "fast"],
      ["grok", "unknown"],
      ["inherit", "inherit"],
      ["none", undefined],
      ["sonnet", "sonnet"],
    ]);
  });

  it("warns once per field Stigmer does not read", () => {
    const outcome = read(cursorPlugin({ agents: [{ file: "a", frontmatter: { readonly: true, is_background: false, effort: "high" } }] }));
    expect(kindsOf(outcome).warnings).toEqual(["sub-agent-field-ignored", "sub-agent-field-ignored", "sub-agent-field-ignored"]);
  });
});

describe("classifyModel", () => {
  it("maps the dialects' spellings onto the alias set", () => {
    expect(classifyModel("fast").alias).toBe("fast");
    expect(classifyModel("Sonnet").alias).toBe("sonnet");
    expect(classifyModel("claude-opus-4-1").alias).toBe("opus");
    expect(classifyModel("claude-haiku-4.5").alias).toBe("haiku");
    expect(classifyModel("inherit").alias).toBe("inherit");
    expect(classifyModel("gpt-5").alias).toBe("unknown");
    expect(classifyModel("gpt-5").raw).toBe("gpt-5");
  });
});

describe("Claude's tool lists", () => {
  const agent = (frontmatter: Readonly<Record<string, unknown>>) => accepted(read(claudePlugin({ agents: [{ file: "a", frontmatter }] }))).subAgents[0];

  it("splits a comma string outside parentheses and trims each entry", () => {
    expect(agent({ tools: " Read, Glob ,Grep, Agent(x:explore, x:scan), Bash(git push:*),," })?.tools).toEqual([
      "Read",
      "Glob",
      "Grep",
      "Agent(x:explore, x:scan)",
      "Bash(git push:*)",
    ]);
  });

  it("takes a YAML list as written", () => {
    expect(agent({ tools: ["Read", " Grep ", ""], disallowedTools: ["Write"] })).toMatchObject({ tools: ["Read", "Grep"], disallowedTools: ["Write"] });
  });

  it("keeps an absent list apart from an empty one", () => {
    const absent = agent({});
    expect(absent && "tools" in absent).toBe(false);
    expect(agent({ tools: "" })?.tools).toEqual([]);
    expect(agent({ tools: null })?.tools).toBeUndefined();
  });

  it("refuses a list of another type", () => {
    expect(kindsOf(read(claudePlugin({ agents: [{ file: "a", frontmatter: { disallowedTools: { Bash: true } } }] })))).toEqual({
      errors: ["sub-agent-tool-list-invalid"],
      warnings: [],
    });
  });

  it("says Claude Code ignores hooks, mcpServers, permissionMode and initialPrompt on a plugin's agents too", () => {
    const outcome = read(claudePlugin({ agents: [{ file: "a", frontmatter: { hooks: {}, color: "blue" } }] }));
    const messages = outcome.warnings.map((f) => f.message);
    expect(messages).toEqual([
      "subagent 'a' in 'agents/a.md' has a field 'hooks' Stigmer does not read, ignored; Claude Code ignores it on a plugin's agents too",
      "subagent 'a' in 'agents/a.md' has a field 'color' Stigmer does not read, ignored",
    ]);
  });
});
