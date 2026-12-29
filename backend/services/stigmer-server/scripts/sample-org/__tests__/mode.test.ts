// A seed on one real model, with routines held: every version of the
// record's ledger reviewer still applies as a version of its own on one
// model (a version whose only change was its model keeps its own hash),
// every judge goes on that model except the one whose missing key is the
// state drawn, the waits grow for a real model, and check lists each choice
// as a way the stack differs from the drawing.
// Domain: development tool (the sample organization).
import { describe, expect, it } from "vitest";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";

import { judgeModel, specOf } from "../api.js";
import { onModel, RECORD_MODE, waitsOf, type SeedMode } from "../mode.js";
import { Signers } from "../people.js";
import { LOADED, twelveDefs, VDEF } from "../record/agents.js";
import { stackDifferencesOf } from "../scenes.js";

const DEV: SeedMode = {
  scripted: false,
  model: "claude-haiku-4.5",
  holdRoutines: true,
};

const signers = (mode: SeedMode): Signers =>
  new Signers(
    { api: "http://127.0.0.1:1", fixtures: "", providerKeys: {}, people: {} },
    mode,
  );

const specs = (defs: typeof VDEF) =>
  defs.map((d) => specOf("org_sample", d, LOADED.desc, {}));

describe("a seed on one model", () => {
  for (const [story, defs] of [
    ["eight", VDEF.slice(0, 8)],
    ["twelve", twelveDefs()],
  ] as const) {
    it(`keeps every one of the ${story} versions apart from the one before it`, () => {
      const drawn = specs(defs);
      const moved = onModel(drawn, "claude-haiku-4.5");
      expect(moved.map((s) => s.runConfig?.modelName)).toEqual(
        drawn.map(() => "claude-haiku-4.5"),
      );
      for (let i = 1; i < moved.length; i++)
        expect(JSON.stringify(moved[i])).not.toEqual(
          JSON.stringify(moved[i - 1]),
        );
    });
  }

  it("names Stigmer, the platform's default, as the harness of a version that names none", () => {
    const moved = onModel([{ instructions: "Answer." }], "claude-haiku-4.5");
    expect(moved[0]?.harness).toBe(Harness.STIGMER);
    expect(moved[0]?.runConfig?.modelName).toBe("claude-haiku-4.5");
  });

  it("names the drawn model in a version drawn on another model than the first", () => {
    const moved = onModel(specs(twelveDefs()), "claude-haiku-4.5");
    expect(moved[4]?.instructions).toMatch(
      /The drawing runs this version on claude-opus-4\.6\.$/,
    );
    expect(moved[0]?.instructions).not.toMatch(/The drawing runs/);
  });

  it("puts every judge on the model, except one whose organization holds no key for its provider", () => {
    const dev = signers(DEV);
    expect(judgeModel(dev, "Claude Sonnet 4.6", ["anthropic"])).toBe(
      "claude-haiku-4.5",
    );
    expect(judgeModel(dev, "GPT-5.2", ["anthropic"])).toBe("gpt-4o");
    expect(judgeModel(signers(RECORD_MODE), "Claude Sonnet 4.6", [])).toBe(
      "claude-sonnet-4.6",
    );
  });

  it("waits longer for a real model than for the scripted one", () => {
    const real = waitsOf(DEV);
    const scripted = waitsOf(RECORD_MODE);
    expect(real.conversation).toBeGreaterThan(scripted.conversation);
    expect(real.score).toBeGreaterThan(scripted.score);
    expect(real.evalRun).toBeGreaterThan(scripted.evalRun);
  });

  it("lists the model and the held routines as ways the stack differs", () => {
    const dev = stackDifferencesOf(DEV);
    expect(
      dev.some((d) =>
        d.startsWith(
          "Every version, eval run and judge runs on claude-haiku-4.5",
        ),
      ),
    ).toBe(true);
    expect(dev.some((d) => d.startsWith("Every routine is held"))).toBe(true);
    expect(dev.some((d) => d.includes("lowercase"))).toBe(false);
    expect(
      dev.some((d) =>
        d.startsWith("A run the drawing stops at its cost limit"),
      ),
    ).toBe(true);
    const local = stackDifferencesOf(RECORD_MODE);
    expect(local.some((d) => d.includes("on claude-haiku"))).toBe(false);
    expect(local.some((d) => d.startsWith("Routines are on, as drawn"))).toBe(
      true,
    );
    expect(local.some((d) => d.includes("the fake model's answers"))).toBe(
      true,
    );
  });
});
