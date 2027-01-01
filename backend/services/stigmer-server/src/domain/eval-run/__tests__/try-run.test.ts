/**
 * Pins the requests a try and a vote send (try-run.ts). The session: the
 * same in both arms, every plugin a try loads listed by id at its stamped
 * digest, no agent on an eval run of a plugin, the reserved label, the
 * case name as the subject, the target's engine, and a name per run and
 * per retried start. The run: the compared plugin left out in the without
 * arm and nothing in the with arm; the case's
 * read-only tools plus the eval's grants, Skill disallowed unless listed,
 * only the to-do list allowed when none is granted, each of the plugin's
 * servers disallowed by its turn segment (`mcp__plugin_<plugin>_<server>`)
 * unless real servers run, names Stigmer runs nothing for left out, a
 * not-granted tool noted; max_turns clamped to the run's 10..1000 with a
 * note; auto-approve. The vote: the judge label and cap. A case's mocks:
 * each mocked tool granted while the case's plugin is loaded and its
 * server left off the deny-list, a server neither mocked nor run real
 * still denied,
 * `allow_real_servers` starting the unmocked ones; the case context the
 * run carries (paths, variables, the files its graders read, the mocks
 * under the run's server segments while the case's plugin is loaded, the
 * agent mocks' model and budget), absent when the case gives its try
 * nothing; a case of a plugin other than the compared one keeps its mocks
 * in the without arm; the mocked-servers line and the case's notes.
 */
import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import type { EvalCase } from "@stigmer/plugin-package";
import { EvalRunSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import {
  GRADES_RUN_LABEL,
  PER_GRADE_CAP_USD,
} from "../../score/judge/judge-run.js";
import { tryAttachment } from "../arm.js";
import { EVAL_RUN_LABEL } from "../constants.js";
import {
  MAX_AGENT_MOCK_CALLS,
  NOT_STARTED_NO_MOCK,
  REPLAYS_NOT_READ_NOTE,
  caseNotesOf,
  mockedServersOf,
  pluginSuiteServersOf,
  tryCaseContextOf,
  toolRoundsOf,
  tryRunRequest,
  trySessionRequest,
  tryToolsOf,
  voteRunRequest,
  voteSessionRequest,
} from "../try-run.js";

const spec = (
  init: { allowTools?: string[]; realMcpServers?: boolean; allowRealServers?: boolean; judgeModel?: string } = {},
) =>
  create(EvalRunSpecSchema, { subject: { case: "pluginId", value: "plg_1" }, maxCostUsd: 5, ...init });

const evalCase = (overrides: Partial<EvalCase> = {}): EvalCase => ({
  name: "first-case",
  dir: "evals/first-case",
  tags: [],
  prompt: "Write me a commit message.",
  runs: 3,
  maxTurns: 10,
  timeoutSeconds: 300,
  allowedTools: [],
  env: {},
  plugins: [],
  context: { addDirs: [] },
  files: [],
  graders: [],
  mocks: [],
  replays: false,
  ...overrides,
});

const SEGMENT = "plugin_thermos_github";
const GITHUB = { slug: SEGMENT, key: "github" };
const JIRA = { slug: "plugin_thermos_jira", key: "jira" };
const SOURCE = { kind: "plugin" as const, pluginId: "plg_1", pluginName: "thermos", digest: "d".repeat(64), suiteDir: "evals" };

const facts = { org: "acme", id: "plg_1", slug: "thermos", digest: "sha256:0123abcd" };

/** An eval run of the plugin `facts`: the built-in assistant, the plugin listed and compared. */
const onPlugin = (arm: "with" | "without") =>
  tryAttachment({ agent: undefined, plugins: [facts], comparedPluginId: facts.id }, arm);

/** A plugin's case, and an Eval's case whose eval run's creator may edit the Eval or may only view it (try-run.ts caseGrants). */
const PLUGIN_CASE = { kind: "plugin" } as const;
const EDITED_EVAL = { kind: "eval", caseToolsGranted: true } as const;
const VIEWED_EVAL = { kind: "eval", caseToolsGranted: false } as const;

describe("a try's tools", () => {
  it("grants the case's read-only tools and the eval's, and withholds Skill unless listed", () => {
    const tools = tryToolsOf(
      evalCase({ allowedTools: ["Read", "Grep", "Bash"] }),
      spec({ allowTools: ["Write"] }),
      PLUGIN_CASE,
      [],
    );
    expect(tools.tools).toEqual(["Read", "Grep", "Write"]);
    expect(tools.disallowedTools).toEqual(["Skill"]);
    expect(tools.notes).toEqual([
      "Bash not granted: the eval run's allow_tools does not grant it",
    ]);
  });

  it("keeps Skill when the case lists it, and leaves out names Stigmer runs nothing for", () => {
    const tools = tryToolsOf(
      evalCase({
        allowedTools: ["Read", "Skill", "AskUserQuestion", "NotebookRead"],
      }),
      spec(),
      PLUGIN_CASE,
      [],
    );
    expect(tools.tools).toEqual(["Read", "Skill"]);
    expect(tools.disallowedTools).toEqual([]);
  });

  it("grants only the to-do list when nothing is granted, as an allow-list, and the plugin's servers unless real ones run", () => {
    // An empty allow-list is every tool, so the try's list names the one
    // tool every engine's main loop has that acts on nothing outside the
    // run: the engines' extras and any other MCP server are out of scope,
    // as for a read-only case.
    const none = tryToolsOf(evalCase(), spec(), PLUGIN_CASE, [GITHUB, JIRA]);
    expect(none.tools).toEqual(["TodoWrite"]);
    expect(none.disallowedTools).toEqual([
      "Skill",
      `mcp__${SEGMENT}`,
      "mcp__plugin_thermos_jira",
    ]);
    const read = tryToolsOf(evalCase({ allowedTools: ["Read"] }), spec(), PLUGIN_CASE, [GITHUB, JIRA]);
    expect(read.disallowedTools).toEqual(none.disallowedTools);
    const real = tryToolsOf(
      evalCase({ allowedTools: ["Skill"] }),
      spec({ realMcpServers: true, allowTools: [`mcp__${SEGMENT}__*`] }),
      PLUGIN_CASE,
      [GITHUB],
    );
    expect(real.tools).toEqual(["Skill", `mcp__${SEGMENT}__*`]);
    expect(real.disallowedTools).toEqual([]);
  });

  it("grants an eval's case every built-in tool it lists when the eval run's creator may edit the eval, else the read-only ones, as a plugin's suite; the notes agreeing", () => {
    // An Eval's try is the agent's own run in its own sandbox, under the
    // agent's tool lists, which a try can only narrow, and it runs with
    // auto_approve_all: its case's write and shell tools reach only the
    // tries of a person who could have changed the Eval. A person who may
    // only view it, and a plugin's suite, keep the format's rule, their
    // write tools granted by allow_tools.
    const listed = evalCase({ allowedTools: ["Read", "Write", "Bash(git *)", "mcp__billing__refund"] });
    const ofEditor = tryToolsOf(listed, spec(), EDITED_EVAL, []);
    expect(ofEditor.tools).toEqual(["Read", "Write", "Bash(git *)"]);
    expect(ofEditor.disallowedTools).toEqual(["Skill"]);
    expect(ofEditor.notes).toEqual([
      "Write granted by the case: the eval run's creator may edit this eval",
      "Bash(git *) granted by the case: the eval run's creator may edit this eval",
      "mcp__billing__refund not granted: the eval run's allow_tools does not grant it",
    ]);
    expect(caseNotesOf(listed, spec(), EDITED_EVAL)).toEqual(ofEditor.notes);
    const ofViewer = tryToolsOf(listed, spec(), VIEWED_EVAL, []);
    expect(ofViewer.tools).toEqual(["Read"]);
    expect(ofViewer.notes).toEqual([
      "Write not granted: the eval run's creator may not edit this eval, and its allow_tools does not grant it",
      "Bash(git *) not granted: the eval run's creator may not edit this eval, and its allow_tools does not grant it",
      "mcp__billing__refund not granted: the eval run's allow_tools does not grant it",
    ]);
    expect(caseNotesOf(listed, spec(), VIEWED_EVAL)).toEqual(ofViewer.notes);
    // The viewer's own allow_tools still grants, with no note.
    expect(tryToolsOf(listed, spec({ allowTools: ["Write"] }), VIEWED_EVAL, []).tools).toEqual(["Read", "Write"]);
    const ofPlugin = tryToolsOf(listed, spec(), PLUGIN_CASE, []);
    expect(ofPlugin.tools).toEqual(["Read"]);
    expect(ofPlugin.notes).toEqual([
      "Write not granted: the eval run's allow_tools does not grant it",
      "Bash(git *) not granted: the eval run's allow_tools does not grant it",
      "mcp__billing__refund not granted: the eval run's allow_tools does not grant it",
    ]);
    expect(caseNotesOf(listed, spec(), PLUGIN_CASE)).toEqual(ofPlugin.notes);
    // A tool the eval run's allow_tools grants as well needs no note; Skill is read-only.
    expect(tryToolsOf(evalCase({ allowedTools: ["Write", "Skill"] }), spec({ allowTools: ["Write"] }), EDITED_EVAL, [])).toEqual({
      tools: ["Write", "Skill"],
      disallowedTools: [],
      notes: [],
    });
  });

  it("clamps max_turns to the run's tool rounds, with a note", () => {
    expect(toolRoundsOf(4)).toEqual({
      rounds: 10,
      note: "max_turns 4 raised to the run's minimum of 10 tool rounds",
    });
    expect(toolRoundsOf(200)).toEqual({ rounds: 200 });
    expect(toolRoundsOf(5000).rounds).toBe(1000);
    expect(
      caseNotesOf(evalCase({ maxTurns: 3, allowedTools: ["Edit"] }), spec(), PLUGIN_CASE),
    ).toHaveLength(2);
  });
});

describe("a try's session and run", () => {
  it("labels the session, names it after the case, runs the target's engine and lists the plugin", () => {
    const session = trySessionRequest({
      org: "acme",
      evalId: "evr_1",
      cell: { caseIndex: 0, targetIndex: 1, arm: "with", tryIndex: 2 },
      attempt: 1,
      caseName: "first-case",
      harness: Harness.UNSPECIFIED,
      attachment: onPlugin("with"),
    });
    expect(session.metadata?.labels).toEqual({ [EVAL_RUN_LABEL]: "evr_1" });
    expect(session.spec?.subject).toBe("first-case");
    expect(session.spec?.harness).toBe(Harness.STIGMER);
    expect(session.spec?.plugins).toHaveLength(1);
    expect(session.spec?.plugins[0]).toMatchObject({
      org: "acme",
      kind: ApiResourceKind.plugin,
      id: "plg_1",
      version: "sha256:0123abcd",
    });
    expect(session.spec?.agentRef).toBeUndefined();
  });

  it("lists the same plugin on the without arm's session", () => {
    const session = trySessionRequest({
      org: "acme",
      evalId: "evr_1",
      cell: { caseIndex: 0, targetIndex: 0, arm: "without", tryIndex: 0 },
      attempt: 1,
      caseName: "first-case",
      harness: Harness.CLAUDE,
      attachment: onPlugin("without"),
    });
    expect(session.spec?.plugins.map((ref) => ref.id)).toEqual(["plg_1"]);
    expect(session.spec?.agentRef).toBeUndefined();
    expect(session.spec?.harness).toBe(Harness.CLAUDE);
  });

  // A session create refuses a session with no name (ResolveSlug), and its
  // slug must be free in the organization: each try's and each vote's
  // session is named after its run, and a retried start, which may meet the
  // session an earlier attempt left, names its own.
  it("names each session after its run, and a retried start's apart from the first", () => {
    const cell = {
      caseIndex: 0,
      targetIndex: 1,
      arm: "with",
      tryIndex: 2,
    } as const;
    const attachment = onPlugin("without");
    const tryNames = [1, 2].map(
      (attempt) =>
        trySessionRequest({
          org: "acme",
          evalId: "evr_1",
          cell,
          attempt,
          caseName: "first-case",
          harness: Harness.STIGMER,
          attachment,
        }).metadata?.name,
    );
    expect(tryNames).toEqual([
      "try-evr-1-0-1-with-3",
      "try-evr-1-0-1-with-3-attempt-2",
    ]);
    const voteNames = [1, 3].map(
      (attempt) =>
        voteSessionRequest({
          org: "acme",
          evalId: "evr_1",
          tryRunId: "run_TRY",
          graderIndex: 1,
          voteIndex: 0,
          attempt,
        }).metadata?.name,
    );
    expect(voteNames).toEqual([
      "vote-run-try-2-1",
      "vote-run-try-2-1-attempt-3",
    ]);
  });

  it("runs the case's prompt with the target's model, unattended, within what is left of the eval's limit", () => {
    const run = tryRunRequest({
      org: "acme",
      evalId: "evr_1",
      cell: { caseIndex: 0, targetIndex: 1, arm: "without", tryIndex: 2 },
      sessionId: "ses_1",
      evalCase: evalCase({
        maxTurns: 4,
        appendSystemPrompt: "Be brief.",
        allowedTools: ["Read"],
      }),
      spec: spec(),
      modelName: "claude-sonnet-4-6",
      budgetUsd: 3.5,
      pluginServers: [GITHUB],
      attachment: onPlugin("without"),
      source: SOURCE,
    });
    expect(run.metadata?.name).toBe("try-evr-1-0-1-without-3");
    expect(run.metadata?.labels).toEqual({ [EVAL_RUN_LABEL]: "evr_1" });
    expect(run.spec?.target).toEqual({ case: "sessionId", value: "ses_1" });
    expect(run.spec?.message).toBe("Write me a commit message.");
    expect(run.spec?.autoApproveAll).toBe(true);
    expect(run.spec?.runConfig).toMatchObject({
      modelName: "claude-sonnet-4-6",
      maxToolRounds: 10,
      maxCostUsd: 3.5,
    });
    expect(run.spec?.tools).toEqual(["Read"]);
    expect(run.spec?.disallowedTools).toEqual(["Skill", `mcp__${SEGMENT}`]);
    expect(run.spec?.appendSystemPrompt).toBe("Be brief.");
    expect(run.spec?.evalCase).toBeUndefined();
    expect(run.spec?.excludedPluginIds, "the without arm leaves the compared plugin out").toEqual(["plg_1"]);
  });

  it("sends a case that grants nothing an allow-list too, so nothing beyond the to-do list is in scope", () => {
    const run = tryRunRequest({
      org: "acme",
      evalId: "evr_1",
      cell: { caseIndex: 0, targetIndex: 0, arm: "with", tryIndex: 0 },
      sessionId: "ses_1",
      evalCase: evalCase(),
      spec: spec(),
      modelName: "claude-sonnet-4-6",
      budgetUsd: 1,
      pluginServers: [GITHUB],
      attachment: onPlugin("with"),
      source: SOURCE,
    });
    expect(run.spec?.tools).toEqual(["TodoWrite"]);
    expect(run.spec?.excludedPluginIds).toEqual([]);
    expect(run.spec?.disallowedTools).toEqual(["Skill", `mcp__${SEGMENT}`]);
  });

  it("pins a plugin only subagents list on the run and leaves it off the session's plugins", () => {
    const notes = { org: "acme", id: "plg_notes", slug: "notes", digest: "sha256:feed" };
    const attachment = tryAttachment(
      { agent: undefined, plugins: [facts], subagentPlugins: [notes], comparedPluginId: facts.id },
      "with",
    );
    const session = trySessionRequest({
      org: "acme",
      evalId: "evr_1",
      cell: { caseIndex: 0, targetIndex: 0, arm: "with", tryIndex: 0 },
      attempt: 1,
      caseName: "first-case",
      harness: Harness.UNSPECIFIED,
      attachment,
    });
    const run = tryRunRequest({
      org: "acme",
      evalId: "evr_1",
      cell: { caseIndex: 0, targetIndex: 0, arm: "with", tryIndex: 0 },
      sessionId: "ses_1",
      evalCase: evalCase(),
      spec: spec(),
      modelName: "claude-sonnet-4-6",
      budgetUsd: 1,
      pluginServers: [GITHUB],
      attachment,
      source: SOURCE,
    });
    expect(session.spec?.plugins.map((ref) => [ref.id, ref.version])).toEqual([["plg_1", "sha256:0123abcd"]]);
    expect(run.spec?.subagentPluginPins.map((ref) => [ref.org, ref.id, ref.slug, ref.version])).toEqual([
      ["acme", "plg_notes", "notes", "sha256:feed"],
    ]);
  });

  it("makes a vote a judge run of the try, in a labelled session, at the judge's cap", () => {
    const session = voteSessionRequest({
      org: "acme",
      evalId: "evr_1",
      tryRunId: "run_TRY",
      graderIndex: 0,
      voteIndex: 2,
      attempt: 1,
    });
    expect(session.metadata?.labels).toEqual({ [EVAL_RUN_LABEL]: "evr_1" });
    expect(session.metadata?.name).toBe("vote-run-try-1-3");
    const vote = voteRunRequest({
      org: "acme",
      evalId: "evr_1",
      tryRunId: "run_TRY",
      sessionId: "ses_v",
      graderIndex: 0,
      voteIndex: 2,
      judgeModel: "",
      message: "grade",
      schema: { type: "object" },
    });
    expect(vote.metadata?.labels).toEqual({
      [GRADES_RUN_LABEL]: "run_TRY",
      [EVAL_RUN_LABEL]: "evr_1",
    });
    expect(vote.metadata?.name).toBe("vote-run-try-1-3");
    expect(vote.spec?.runConfig?.maxCostUsd).toBe(PER_GRADE_CAP_USD);
    expect(vote.spec?.structuredOutputSchema).toEqual({ type: "object" });
  });
});

describe("a case's mocks and context", () => {
  const TRACKER = { slug: "tracker-acme", key: "tracker" };
  const mocked = evalCase({
    mocks: [
      {
        server: "tracker",
        tools: [
          { tool: "close_issue", file: "evals/mocks/tracker/close_issue.md", kind: "fixed", error: true },
          {
            tool: "create_issue",
            file: "evals/mocks/tracker/create_issue.md",
            kind: "agent",
            error: false,
            expect: { title: "string" },
            abortWhen: "the title is empty",
          },
        ],
        toolsFile: "evals/mocks/tracker/_tools.json",
      },
    ],
  });

  it("grants each mocked tool while the case's plugin is loaded and leaves its server off the deny-list", () => {
    const withArm = tryToolsOf(mocked, spec(), PLUGIN_CASE, [TRACKER, GITHUB], true);
    expect(withArm.tools).toEqual(["mcp__tracker-acme__close_issue", "mcp__tracker-acme__create_issue"]);
    expect(withArm.disallowedTools).toEqual(["Skill", `mcp__${SEGMENT}`]);
    const without = tryToolsOf(mocked, spec(), PLUGIN_CASE, [TRACKER, GITHUB], false);
    expect(without.tools).toEqual(["TodoWrite"]);
    expect(without.disallowedTools).toEqual(["Skill", `mcp__${SEGMENT}`]);
  });

  it("starts the unmocked servers with allow_real_servers, their tools granted only by allow_tools", () => {
    const tools = tryToolsOf(mocked, spec({ allowRealServers: true }), PLUGIN_CASE, [TRACKER, GITHUB], true);
    expect(tools.disallowedTools).toEqual(["Skill"]);
    expect(tools.tools).not.toContain(`mcp__${SEGMENT}`);
  });

  it("carries the case's context and the files its graders read, with the mocks only while its plugin is loaded, under the run's server names", () => {
    const withCase = evalCase({
      ...mocked,
      maxTurns: 300,
      env: { EVAL_X: "1" },
      context: { scaffoldScript: "setup.sh", historyFile: "h.jsonl", addDirs: ["resources"] },
      graders: [
        {
          name: "bumped",
          path: "evals/first-case/graders/bumped.md",
          weight: 1,
          check: { type: "regex", pattern: "version = 2", flags: "", match: { kind: "contains" }, target: { kind: "file", path: "app.txt" } },
        },
      ],
    });
    const context = tryCaseContextOf({
      evalCase: withCase,
      spec: spec({ judgeModel: "claude-haiku-4.5" }),
      caseLoaded: true,
      source: SOURCE,
      pluginServers: [TRACKER, GITHUB],
    });
    expect(context).toMatchObject({
      pluginId: "plg_1",
      pluginDigest: "d".repeat(64),
      suiteDir: "evals",
      caseDir: "evals/first-case",
      scaffoldScript: "setup.sh",
      historyFile: "h.jsonl",
      addDirs: ["resources"],
      env: { EVAL_X: "1" },
      agentMockModel: "claude-haiku-4.5",
      agentMockCallBudget: MAX_AGENT_MOCK_CALLS,
      readFiles: ["app.txt"],
    });
    expect(context?.mocks.map((m) => [m.server, m.segment, m.toolsFile, m.tools.map((t) => [t.tool, t.error, t.expectJson, t.abortWhen])])).toEqual([
      [
        "tracker",
        "tracker-acme",
        "evals/mocks/tracker/_tools.json",
        [
          ["close_issue", true, "", ""],
          ["create_issue", false, '{"title":"string"}', "the title is empty"],
        ],
      ],
    ]);
    const without = tryCaseContextOf({ evalCase: withCase, spec: spec(), caseLoaded: false, source: SOURCE, pluginServers: [TRACKER] });
    expect(without?.mocks).toEqual([]);
    expect(without?.scaffoldScript).toBe("setup.sh");
    expect(without?.readFiles, "both arms' graders read the same files").toEqual(["app.txt"]);
    expect(tryCaseContextOf({ evalCase: mocked, spec: spec(), caseLoaded: false, source: SOURCE, pluginServers: [TRACKER] })).toBeUndefined();
    expect(tryCaseContextOf({ evalCase: mocked, spec: spec({ realMcpServers: true }), caseLoaded: true, source: SOURCE, pluginServers: [TRACKER] })).toBeUndefined();
  });

  it("keeps a case's mocks in both arms when the plugin compared is another one the agent attaches", () => {
    const agent = { org: "acme", id: "agt_1", slug: "desk", versionHash: "a".repeat(64) };
    const refunds = { org: "acme", id: "plg_refunds", slug: "refunds", digest: "e".repeat(64) };
    for (const arm of ["with", "without"] as const) {
      const attachment = tryAttachment({ agent, plugins: [facts, refunds], comparedPluginId: refunds.id }, arm);
      const run = tryRunRequest({
        org: "acme",
        evalId: "evr_1",
        cell: { caseIndex: 0, targetIndex: 0, arm, tryIndex: 0 },
        sessionId: "ses_1",
        evalCase: mocked,
        spec: spec(),
        modelName: "",
        budgetUsd: 1,
        pluginServers: [TRACKER, GITHUB],
        attachment,
        source: SOURCE,
      });
      expect(run.spec?.tools, arm).toEqual(["mcp__tracker-acme__close_issue", "mcp__tracker-acme__create_issue"]);
      expect(run.spec?.evalCase?.mocks.map((m) => m.server), arm).toEqual(["tracker"]);
      expect(run.spec?.excludedPluginIds, arm).toEqual(arm === "without" ? ["plg_refunds"] : []);
    }
  });

  it("lists the plugin's servers as the format's mocked: line names them", () => {
    expect(mockedServersOf(mocked, spec(), pluginSuiteServersOf("acme-kit", ["github", "tracker"])).map((m) => [m.name, m.tools, m.notStartedReason])).toEqual([
      ["plugin_acme-kit_github", [], NOT_STARTED_NO_MOCK],
      ["plugin_acme-kit_tracker", ["close_issue", "create_issue"], ""],
    ]);
    expect(mockedServersOf(mocked, spec({ allowRealServers: true }), pluginSuiteServersOf("acme-kit", ["github", "tracker"])).map((m) => m.name)).toEqual([
      "plugin_acme-kit_tracker",
    ]);
    expect(mockedServersOf(mocked, spec({ realMcpServers: true }), pluginSuiteServersOf("acme-kit", ["github"]))).toEqual([]);
  });

  it("notes a resumed conversation and adopted replays", () => {
    expect(caseNotesOf(evalCase({ context: { addDirs: [], historyFile: "h.jsonl" }, replays: true }), spec(), PLUGIN_CASE)).toEqual([
      "resumed from h.jsonl",
      REPLAYS_NOT_READ_NOTE,
    ]);
  });
});
