/**
 * Pins the Evals tab's pure rules on an eval run about an agent: the form
 * starts on the agent as it runs with every attached plugin's cases and no
 * plugin compared, refuses what the API refuses (the shared run limits, no
 * plugin and none of the agent's own cases to run, a tool name outside the
 * API's pattern, too many tags, a tag over 64 characters), and becomes an
 * unnamed create input that names no case source when they are the
 * default (every attached plugin, or the compared plugin alone, with the
 * agent's own cases when it has any) and the picked ones otherwise, with
 * the compared plugin and the comparison's ablation when one is compared;
 * the agent's own cases, named after the plugins as an `agentEvals` source
 * at their current version, run when they are on and the agent has some,
 * and alone are enough to run; an eval run's label is the agent version it
 * ran (named as the Quality tab names it when the caller passes its namer,
 * else short), the plugin it compared, and when it started; its results
 * are one section per plugin with that plugin's rows, the compared one
 * marked, then "This agent's cases"; and two eval runs compare plugin by
 * plugin, then the agent's own cases, case by case, marking a source whose
 * digest differs and keeping one only one of them had, the agent's own
 * cases never matched with a plugin.
 */
import { describe, expect, it } from "vitest";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { EvalRunAblation } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import {
  compareEvalRuns,
  compareHeadingsOf,
  compareVersionNoteOf,
  evalFormForAgent,
  evalFormProblem,
  evalRunInputOf,
  evalRunLabelOf,
  evalRunSectionsOf,
  parseCaseTags,
  shortVersion,
  targetModelNameOf,
  targetModelNamesOf,
  type EvalFormSettings,
} from "../eval-view";
import { utcMinuteOf } from "../../score/quality-view";
import { agentEvalRunWith, digestOf, evalStartOf } from "./eval-fixture.agent";
import { formatDateTime } from "../../internal/format-date.js";

const AGENT = { kind: "agent", id: "agt_1", org: "org_acme" } as const;

function evalRunFormProblem(settings: EvalFormSettings, agentHasEvals = false): string | null {
  return evalFormProblem(settings, "agent", agentHasEvals);
}
const ATTACHED = ["thermos", "linter"];

describe("the Run evals form on an agent", () => {
  it("starts on the agent as it runs, each case's own tries, $5, one at a time, every plugin", () => {
    const form = evalFormForAgent(ATTACHED);
    expect(form).toMatchObject({
      caseModels: true,
      runs: 0,
      maxCostUsd: 5,
      concurrency: 1,
      caseSources: ATTACHED,
      agentEvals: true,
      comparedPluginId: "",
      caseGlob: "",
      caseTags: [],
      allowTools: [],
    });
    expect(evalRunFormProblem(form)).toBeNull();
  });

  it("refuses what the API refuses, in a sentence", () => {
    const form = evalFormForAgent(ATTACHED);
    expect(evalRunFormProblem({ ...form, runs: 51 })).toMatch(/1 to 50/);
    expect(evalRunFormProblem({ ...form, caseSources: [] })).toBe(
      "Pick this agent's cases or at least one plugin whose cases run.",
    );
    expect(evalRunFormProblem({ ...form, caseSources: [] }, true)).toBeNull();
    expect(evalRunFormProblem({ ...form, caseSources: [], agentEvals: false }, true)).toBe(
      "Pick this agent's cases or at least one plugin whose cases run.",
    );
    expect(evalRunFormProblem({ ...form, allowTools: ["skill"] })).toMatch(
      /'skill' is not a tool name/,
    );
    expect(
      evalRunFormProblem({
        ...form,
        caseTags: Array.from({ length: 33 }, (_, i) => `t${i}`),
      }),
    ).toMatch(/at most 32 tags/);
    expect(
      evalRunFormProblem({ ...form, caseGlob: "x".repeat(257) }),
    ).toMatch(/longer than 256/);
    expect(
      evalRunFormProblem({ ...form, caseTags: ["smoke", "t".repeat(65)] }),
    ).toBe("A tag is longer than 64 characters.");
    expect(
      evalRunFormProblem({ ...form, caseTags: ["t".repeat(64)] }),
    ).toBeNull();
  });

  it("names no case source when every attached plugin is picked, so the eval run runs every one the agent attaches", () => {
    const input = evalRunInputOf(
      AGENT,
      { ...evalFormForAgent(ATTACHED), allowTools: ["Skill", "Agent"] },
      ATTACHED,
    );
    expect(input).toEqual({
      name: "",
      org: "org_acme",
      agentId: "agt_1",
      cases: [],
      targets: [],
      runs: 0,
      maxCostUsd: 5,
      concurrency: 1,
      caseGlob: "",
      caseTags: [],
      allowTools: ["Skill", "Agent"],
    });
  });

  it("names the picked plugins in the agent's order, the models picked, and the case filters", () => {
    const input = evalRunInputOf(
      AGENT,
      {
        ...evalFormForAgent(ATTACHED),
        caseSources: ["linter"],
        caseModels: false,
        targets: [{ harness: "stigmer", modelName: "gpt-5" }],
        caseGlob: " review-* ",
        caseTags: parseCaseTags("smoke, , fast"),
      },
      ATTACHED,
    );
    expect(input).toMatchObject({
      cases: [{ plugin: { org: "org_acme", slug: "linter" } }],
      targets: [{ harness: Harness.STIGMER, modelName: "gpt-5" }],
      caseGlob: "review-*",
      caseTags: ["smoke", "fast"],
    });
  });
});

describe("this agent's own cases on an agent", () => {
  it("names no case source when its own cases and every attached plugin run, as the default does", () => {
    const input = evalRunInputOf(AGENT, evalFormForAgent(ATTACHED), ATTACHED, true);
    expect(input.cases).toEqual([]);
  });

  it("names the plugins picked, then its own cases at their current version, once a plugin is cleared", () => {
    const input = evalRunInputOf(AGENT, { ...evalFormForAgent(ATTACHED), caseSources: ["linter"] }, ATTACHED, true);
    expect(input.cases).toEqual([{ plugin: { org: "org_acme", slug: "linter" } }, { agentEvals: {} }]);
  });

  it("names every plugin alone when its own cases are cleared, so they stay out", () => {
    const input = evalRunInputOf(AGENT, { ...evalFormForAgent(ATTACHED), agentEvals: false }, ATTACHED, true);
    expect(input.cases).toEqual([
      { plugin: { org: "org_acme", slug: "thermos" } },
      { plugin: { org: "org_acme", slug: "linter" } },
    ]);
  });

  it("runs its own cases alone, as the default, when it attaches no plugin", () => {
    expect(evalRunInputOf(AGENT, evalFormForAgent([]), [], true).cases).toEqual([]);
  });

  it("never names its own cases when the agent has none, whatever the box says", () => {
    const input = evalRunInputOf(AGENT, { ...evalFormForAgent(ATTACHED), caseSources: ["linter"] }, ATTACHED, false);
    expect(input.cases).toEqual([{ plugin: { org: "org_acme", slug: "linter" } }]);
    expect(evalRunInputOf(AGENT, evalFormForAgent(ATTACHED), ATTACHED, false).cases).toEqual([]);
  });
});

describe("comparing a plugin on an agent", () => {
  it("sends the compared plugin, the comparison as the ablation, and no case source when the compared plugin's cases run", () => {
    const form: EvalFormSettings = {
      ...evalFormForAgent(["refund-policy"]),
      comparedPluginId: "plg_refund",
      compare: false,
    };
    const input = evalRunInputOf(AGENT, form, ["refund-policy"]);
    expect(input).toMatchObject({
      agentId: "agt_1",
      comparedPluginId: "plg_refund",
      ablation: EvalRunAblation.none,
      cases: [],
    });
    expect(evalRunInputOf(AGENT, evalFormForAgent(ATTACHED), ATTACHED)).not.toHaveProperty("comparedPluginId");
  });

  it("labels the eval run with the plugin compared, and marks it in its section", () => {
    const evalRun = agentEvalRunWith(
      [
        { slug: "thermos", cases: [{ name: "a", score: 1 }] },
        { slug: "refund-policy", attached: false, cases: [{ name: "b", score: 1 }] },
      ],
      { id: "evr_4", version: "abcdef0123456789", compared: "refund-policy" },
    );
    expect(evalRunLabelOf(evalRun, "", (at) => at.toISOString())).toBe(
      `Version abcdef01 with and without refund-policy · started ${evalStartOf("evr_4").toISOString()}`,
    );
    expect(evalRunSectionsOf(evalRun).map((section) => [section.slug, section.compared, section.attached])).toEqual([
      ["thermos", false, true],
      ["refund-policy", true, false],
    ]);
  });
});

describe("an eval run about an agent: its label and sections", () => {
  it("names the version as the Quality tab does, and its start in UTC, when the caller passes both", () => {
    const evalRun = agentEvalRunWith([], { id: "evr_3", version: "abcdef0123456789" });
    const names: string[] = [];
    const label = evalRunLabelOf(evalRun, "", utcMinuteOf, (hash) => {
      names.push(hash);
      return "applied 2026-12-09";
    });
    expect(label).toBe("Version applied 2026-12-09 · started 2026-10-10 05:40 UTC");
    expect(names).toEqual(["abcdef0123456789"]);
  });

  it("uses a name that already says Version as it is, never Version Version 3", () => {
    const evalRun = agentEvalRunWith([], { id: "evr_3", version: "abcdef0123456789" });
    expect(evalRunLabelOf(evalRun, "", utcMinuteOf, () => "Version 3")).toBe(
      "Version 3 · started 2026-10-10 05:40 UTC",
    );
  });

  it("says the current version, never a namer's word for none, before the server stamps one", () => {
    const evalRun = agentEvalRunWith([], { id: "evr_3", version: "" });
    expect(evalRunLabelOf(evalRun, "", utcMinuteOf, () => "unversioned")).toBe(
      "Version current · started 2026-10-10 05:40 UTC",
    );
  });

  it("is the agent version it ran, short, and when it started", () => {
    const evalRun = agentEvalRunWith([], { id: "evr_3", version: "abcdef0123456789" });
    expect(evalRunLabelOf(evalRun)).toBe(
      `Version abcdef01 · started ${formatDateTime(evalStartOf("evr_3"))}`,
    );
    expect(shortVersion("")).toBe("current");
  });

  it("reads one section per plugin with its one-arm rows, and a plugin not run with its reason", () => {
    const sections = evalRunSectionsOf(
      agentEvalRunWith([
        { slug: "thermos", cases: [{ name: "review-fires", score: 1 }] },
        { slug: "linter", notRun: "no eval cases at this version" },
      ]),
    );
    expect(sections.map((section) => [section.slug, section.notRun])).toEqual([
      ["thermos", ""],
      ["linter", "no eval cases at this version"],
    ]);
    const [thermos] = sections;
    expect(thermos!.labels).toEqual(["stigmer/claude-sonnet-4-6"]);
    expect(thermos!.rows[0]!.cells[0]).toMatchObject({
      withScore: 1,
      withoutScore: undefined,
      delta: undefined,
    });
    expect(thermos!.rows[0]!.cells[0]!.tries.map((t) => t.summary)).toEqual([
      "passed",
      "not graded: platform busy",
    ]);
    expect(sections[1]!.rows).toEqual([]);
  });
});

describe("an eval run of the agent's own cases", () => {
  it("reads them as one section after the plugins, called this agent's cases and never compared", () => {
    const sections = evalRunSectionsOf(
      agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], {
        evals: [{ slug: "own", digest: digestOf("5e"), cases: [{ name: "refund-window", score: 0 }] }],
      }),
    );
    expect(
      sections.map((section) => [section.kind, section.pluginId, section.slug, section.notRun]),
    ).toEqual([
      ["plugin", "plg_1", "thermos", ""],
      ["eval", "evs_1", "This agent's cases", ""],
    ]);
    expect(sections[1]).toMatchObject({
      digest: digestOf("5e"),
      attached: false,
      compared: false,
      casesPassed: 0,
      casesTotal: 1,
      labels: ["stigmer/claude-sonnet-4-6"],
    });
    expect(sections[1]!.rows.map((row) => row.name)).toEqual(["refund-window"]);
  });

  it("compares them after the plugins, never matched with a plugin", () => {
    const before = agentEvalRunWith([{ slug: "support", cases: [{ name: "a", score: 1 }] }], {
      id: "evr_1",
      evals: [{ slug: "own", digest: digestOf("aa"), cases: [{ name: "e", score: 1 }] }],
    });
    const after = agentEvalRunWith([{ slug: "support", cases: [{ name: "a", score: 1 }] }], {
      id: "evr_2",
      evals: [{ slug: "own", digest: digestOf("bb"), cases: [{ name: "e", score: 0 }] }],
    });
    const sections = compareEvalRuns(before, after);
    expect(
      sections.map((section) => [section.kind, section.slug, section.digestChanged]),
    ).toEqual([
      ["plugin", "support", false],
      ["eval", "This agent's cases", true],
    ]);
    expect(sections[1]!.rows.map((row) => [row.name, row.changed])).toEqual([["e", true]]);
    const without = agentEvalRunWith([{ slug: "support", cases: [{ name: "a", score: 1 }] }], { id: "evr_3" });
    expect(compareEvalRuns(before, without)[1]).toMatchObject({ kind: "eval", afterDigest: null, beforeNotRun: "", afterNotRun: "" });
  });
});

describe("compareEvalRuns on an agent", () => {
  it("lines two eval runs up plugin by plugin and case by case, marking a plugin whose version changed", () => {
    const before = agentEvalRunWith(
      [
        { slug: "thermos", digest: digestOf("aa"), cases: [{ name: "a", score: 1 }, { name: "b", score: 1 }] },
        { slug: "linter", digest: digestOf("cc"), cases: [{ name: "c", score: 0.5 }] },
        { slug: "retired", cases: [{ name: "r", score: 1 }] },
      ],
      { id: "evr_1", version: "11111111aaaa" },
    );
    const after = agentEvalRunWith(
      [
        { slug: "thermos", digest: digestOf("bb"), cases: [{ name: "a", score: 0 }, { name: "b", score: 1 }] },
        { slug: "linter", digest: digestOf("cc"), cases: [{ name: "c", score: 0.5 }] },
      ],
      { id: "evr_2", version: "22222222bbbb" },
    );
    const sections = compareEvalRuns(before, after);
    expect(
      sections.map((section) => [section.slug, section.digestChanged]),
    ).toEqual([
      ["thermos", true],
      ["linter", false],
      ["retired", false],
    ]);
    expect(
      sections[0]!.rows.map((row) => [row.name, row.changed]),
    ).toEqual([
      ["a", true],
      ["b", false],
    ]);
    expect(sections[2]).toMatchObject({ afterDigest: null });
    expect(sections[2]!.rows[0]).toMatchObject({ name: "r", after: null, changed: true });
  });

  it("keeps a plugin's not-run reason on each side", () => {
    const sections = compareEvalRuns(
      agentEvalRunWith([{ slug: "thermos", notRun: "not selected" }], { id: "evr_1" }),
      agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], { id: "evr_2" }),
    );
    expect(sections[0]).toMatchObject({
      beforeNotRun: "not selected",
      afterNotRun: "",
      digestChanged: false,
    });
  });
});

describe("Compare in words", () => {
  const named = (hash: string): string => `named ${hash.slice(0, 4)}`;

  it("heads the columns by version when the two runs ran different agent versions", () => {
    const before = agentEvalRunWith([], { id: "evr_1", version: "11111111ffff" });
    const after = agentEvalRunWith([], { id: "evr_2", version: "22222222ffff" });
    expect(compareHeadingsOf(before, after, named, utcMinuteOf)).toEqual({
      before: "Before (version named 1111)",
      after: "After (version named 2222)",
    });
  });

  it("heads the columns by start, to the minute, when both ran one version in different minutes", () => {
    const before = agentEvalRunWith([], { id: "evr_1", version: "11111111ffff" });
    const after = agentEvalRunWith([], { id: "evr_75", version: "11111111ffff" });
    expect(compareHeadingsOf(before, after, named, utcMinuteOf)).toEqual({
      before: "Before (run of 2026-10-10 05:40 UTC)",
      after: "After (run of 2026-10-10 05:41 UTC)",
    });
  });

  it("leaves a side bare when it has no run read yet", () => {
    const after = agentEvalRunWith([], { id: "evr_2", version: "22222222ffff" });
    expect(compareHeadingsOf(null, after, named, utcMinuteOf)).toEqual({
      before: "Before",
      after: "After (version named 2222)",
    });
  });

  it("heads the columns by run id when both ran one version in one second, since no time tells them apart", () => {
    const before = agentEvalRunWith([], { id: "evr_1", version: "11111111ffff" });
    const after = agentEvalRunWith([], { id: "evr_01", version: "11111111ffff" });
    expect(compareHeadingsOf(before, after, named, utcMinuteOf)).toEqual({
      before: "Before (run evr_1)",
      after: "After (run evr_01)",
    });
  });

  it("says a source's version differs between the runs, never which is newer, and names a source one run lacked", () => {
    const older = agentEvalRunWith([{ slug: "thermos", digest: digestOf("aa") }], { id: "evr_1" });
    const newer = agentEvalRunWith([{ slug: "thermos", digest: digestOf("bb") }], { id: "evr_2" });
    // Either way round, the later run need not hold the newer version (a pin, a named digest).
    const [forward] = compareEvalRuns(older, newer);
    expect(compareVersionNoteOf(forward!)).toBe("After ran another version of the plugin");
    const [backward] = compareEvalRuns(newer, older);
    expect(compareVersionNoteOf(backward!)).toBe("After ran another version of the plugin");
    const withEval = (id: string, digest: string) =>
      agentEvalRunWith([], { id, evals: [{ slug: "support", digest: digestOf(digest), cases: [{ name: "e", score: 1 }] }] });
    const [evalMoved] = compareEvalRuns(withEval("evr_5", "aa"), withEval("evr_6", "bb"));
    expect(compareVersionNoteOf(evalMoved!)).toBe("After ran another version of this agent's cases");
    const [same] = compareEvalRuns(older, older);
    expect(compareVersionNoteOf(same!)).toBe("");
    const lacking = agentEvalRunWith([], { id: "evr_4" });
    const [gone] = compareEvalRuns(older, lacking);
    expect(compareVersionNoteOf(gone!)).toBe("not in After");
    const [arrived] = compareEvalRuns(lacking, older);
    expect(compareVersionNoteOf(arrived!)).toBe("not in Before");
  });

  it("names a target's model by the registry, else its id, and a harness's default by that harness", () => {
    const registry = (key: string): string | undefined =>
      key === "claude/claude-opus-4.8" || key === "stigmer/claude-opus-4.8" ? "Claude Opus 4.8" : undefined;
    expect(targetModelNameOf("claude/claude-opus-4.8", registry)).toBe("Claude Opus 4.8");
    expect(targetModelNameOf("stigmer/gpt-5", registry)).toBe("gpt-5");
    expect(targetModelNameOf("stigmer/default", registry)).toBe("the platform\u2019s default model");
    expect(targetModelNameOf("claude/default", registry)).toBe("Claude Agent\u2019s default model");
    expect(targetModelNameOf("claude/claude-opus-4.8", registry, true)).toBe("Claude Opus 4.8 on Claude Agent");
  });

  it("names one model on two harnesses apart, and both harnesses' defaults apart", () => {
    const registry = (key: string): string | undefined => (key.endsWith("/claude-opus-4.8") ? "Claude Opus 4.8" : undefined);
    const names = targetModelNamesOf(
      ["stigmer/claude-opus-4.8", "claude/claude-opus-4.8", "stigmer/default", "claude/default"],
      registry,
    );
    expect([...names.values()]).toEqual([
      "Claude Opus 4.8 on Stigmer",
      "Claude Opus 4.8 on Claude Agent",
      "the platform\u2019s default model",
      "Claude Agent\u2019s default model",
    ]);
    // One harness: no harness word.
    expect([...targetModelNamesOf(["stigmer/claude-opus-4.8", "stigmer/gpt-5"], registry).values()]).toEqual([
      "Claude Opus 4.8",
      "gpt-5",
    ]);
    // Two that would still read alike fall back to their keys.
    const alike = (key: string): string | undefined => (key.startsWith("stigmer/") ? "Same name" : undefined);
    expect([...targetModelNamesOf(["stigmer/a", "stigmer/b"], alike).values()]).toEqual(["stigmer/a", "stigmer/b"]);
  });
});
