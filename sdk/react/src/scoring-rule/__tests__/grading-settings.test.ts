/**
 * Pins the Quality tab's conversions: a sample rate reads as "one in N
 * runs" and N writes back as 1/N, clamped to 1..100; a new scoring rule's
 * input carries the agent and its organization, an update addresses the
 * stored scoring rule by id; a stored rate that is not a whole one in N is
 * kept unless N changes; a limit is a positive, finite amount up to the
 * contract's ceiling, and one below a grade's maximum cost grades no run;
 * an N can be saved only as a whole number from 1 to 100;
 * what a draft changes reads as one phrase per setting, in the panel's
 * order.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { ScoringRuleSchema } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import {
  DEFAULT_GRADING_SETTINGS,
  changesOf,
  limitWords,
  sampleWords,
  scoringRuleInputOf,
  gradesNoRun,
  isValidLimit,
  isValidOneIn,
  settingsOf,
} from "../grading-settings";

const AGENT = { id: "agt_1", org: "org_acme" };

describe("grading settings", () => {
  it("reads a sample rate as one in N runs", () => {
    const scoringRule = create(ScoringRuleSchema, {
      metadata: { id: "srl_1", org: "org_acme" },
      spec: { agentId: "agt_1", enabled: true, sampleRate: 0.1, monthlyLimitUsd: 25, modelName: "claude-haiku-4-5" },
    });
    expect(settingsOf(scoringRule)).toEqual({
      enabled: true,
      oneIn: 10,
      monthlyLimitUsd: 25,
      modelName: "claude-haiku-4-5",
    });
  });

  it("writes N back as a rate, clamped to one in 1..100", () => {
    expect(scoringRuleInputOf(AGENT, { ...DEFAULT_GRADING_SETTINGS, oneIn: 4 }, null).sampleRate).toBe(0.25);
    expect(scoringRuleInputOf(AGENT, { ...DEFAULT_GRADING_SETTINGS, oneIn: 0 }, null).sampleRate).toBe(1);
    expect(scoringRuleInputOf(AGENT, { ...DEFAULT_GRADING_SETTINGS, oneIn: 500 }, null).sampleRate).toBe(0.01);
    expect(scoringRuleInputOf(AGENT, { ...DEFAULT_GRADING_SETTINGS, oneIn: Number.NaN }, null).sampleRate).toBe(0.1);
  });

  it("creates for the agent in its organization, and updates the stored scoring rule by id", () => {
    const fresh = scoringRuleInputOf(AGENT, DEFAULT_GRADING_SETTINGS, null);
    expect(fresh).toMatchObject({ org: "org_acme", agentId: "agt_1", enabled: true, monthlyLimitUsd: 10 });
    expect(fresh.id).toBeUndefined();
    const stored = create(ScoringRuleSchema, { metadata: { id: "srl_1", name: "srl_1", org: "org_acme" } });
    expect(scoringRuleInputOf(AGENT, DEFAULT_GRADING_SETTINGS, stored)).toMatchObject({ id: "srl_1", name: "srl_1" });
  });

  it("accepts only a positive, finite limit up to the ceiling", () => {
    expect(isValidLimit(10)).toBe(true);
    expect(isValidLimit(0)).toBe(false);
    expect(isValidLimit(Number.NaN)).toBe(false);
    expect(isValidLimit(100_001)).toBe(false);
  });

  it("says a limit below one grade's maximum cost grades no run", () => {
    expect(gradesNoRun(0.1)).toBe(true);
    expect(gradesNoRun(0.25)).toBe(false);
    expect(gradesNoRun(0)).toBe(false);
  });

  it("keeps a stored rate that is not a whole one in N unless N changes", () => {
    const scoringRule = create(ScoringRuleSchema, {
      metadata: { id: "srl_1", org: "org_acme" },
      spec: { agentId: "agt_1", enabled: true, sampleRate: 0.004, monthlyLimitUsd: 10 },
    });
    const shown = settingsOf(scoringRule);
    expect(shown.oneIn).toBe(100);
    expect(scoringRuleInputOf(AGENT, { ...shown, modelName: "claude-haiku-4-5" }, scoringRule).sampleRate).toBe(0.004);
    expect(scoringRuleInputOf(AGENT, { ...shown, oneIn: 50 }, scoringRule).sampleRate).toBe(0.02);
  });
});

describe("what a draft changes, in words", () => {
  const stored = { enabled: false, oneIn: 10, monthlyLimitUsd: 10, modelName: "" };
  const nameOf = (modelName: string) => (modelName === "" ? "Claude Sonnet 4.6" : modelName.toUpperCase());

  it("says nothing for a draft equal to what is stored", () => {
    expect(changesOf(stored, stored, nameOf)).toEqual([]);
  });

  it("says each changed setting once, in the panel's order", () => {
    expect(
      changesOf(stored, { enabled: true, oneIn: 1, monthlyLimitUsd: 2.5, modelName: "gpt-5.2" }, nameOf),
    ).toEqual(["turn grading on", "grade every run", "limit $2.50 a month", "judge with GPT-5.2"]);
    expect(changesOf({ ...stored, enabled: true, modelName: "gpt-5.2" }, { ...stored, oneIn: 4 }, nameOf)).toEqual([
      "turn grading off",
      "grade 1 in 4 runs",
      "judge with Claude Sonnet 4.6",
    ]);
  });

  it("says the sample and the limit as the panel does", () => {
    expect(sampleWords(1)).toBe("every run");
    expect(sampleWords(10)).toBe("1 in 10 runs");
    expect(limitWords(10)).toBe("$10");
    expect(limitWords(0.5)).toBe("$0.50");
  });
});

describe("an N that can be saved", () => {
  it("is a whole number from 1 to 100, so Save never stores another value than the one shown", () => {
    expect(isValidOneIn(1)).toBe(true);
    expect(isValidOneIn(100)).toBe(true);
    for (const value of [0, -1, 101, 500, 2.5, Number.NaN]) expect(isValidOneIn(value)).toBe(false);
  });
});
