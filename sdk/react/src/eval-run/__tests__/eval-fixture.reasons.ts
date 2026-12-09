/**
 * An eval run on an agent of one Eval, `variance-reporter-evals`, built
 * for the tests of why a case failed and of cases not run yet: one case
 * per entry on Sonnet, each try as given (graded with its score and
 * failure, pending, running, not graded), the with-arm's mean, graded and
 * perfect counts derived from them, and the cost given.
 */
import { create } from "@bufbuild/protobuf";
import { EvalRunSchema, type EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import {
  EvalRunPhase,
  EvalRunTryState,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { SONNET } from "./eval-fixture.js";

export type TryInit = {
  readonly state: EvalRunTryState;
  readonly score?: number;
  readonly failure?: string;
  readonly notGradedReason?: string;
  /** The try's run error: an agent failure is graded on what it produced, with this set. */
  readonly error?: string;
};

export const graded = (score: number, failure = ""): TryInit => ({ state: EvalRunTryState.graded, score, failure });
export const pending: TryInit = { state: EvalRunTryState.pending };

/** An eval run on an agent of one Eval, `variance-reporter-evals`, with one case per entry on Sonnet. */
export function evalRunOf(
  phase: EvalRunPhase,
  cases: readonly { readonly name: string; readonly tries: readonly TryInit[]; readonly passed?: boolean }[],
  costUsd = 0,
): EvalRun {
  return create(EvalRunSchema, {
    metadata: { id: "evr_1", org: "acme" },
    spec: { subject: { case: "agentId", value: "agt_1" }, targets: [SONNET] },
    status: {
      phase,
      costUsd,
      evals: [
        {
          evalId: "evl_1",
          evalSlug: "variance-reporter-evals",
          evalDigest: "e1".padEnd(64, "0"),
          cases: cases.map((evalCase) => {
            const finished = evalCase.tries.filter((t) => t.state === EvalRunTryState.graded);
            return {
              caseName: evalCase.name,
              targets: [
                {
                  target: SONNET,
                  passed: evalCase.passed ?? false,
                  passK: evalCase.passed ?? false,
                  withPlugin: {
                    score: finished.length === 0 ? undefined : finished.reduce((sum, t) => sum + (t.score ?? 0), 0) / finished.length,
                    gradedTries: finished.length,
                    perfectRuns: finished.filter((t) => t.score === 1 && (t.failure ?? "") === "").length,
                    tries: evalCase.tries.map((t, index) => ({
                      index: index + 1,
                      runId: `run_${evalCase.name}_${index + 1}`,
                      state: t.state,
                      score: t.score ?? 0,
                      failure: t.failure ?? "",
                      notGradedReason: t.notGradedReason ?? "",
                      error: t.error ?? "",
                    })),
                  },
                },
              ],
            };
          }),
        },
      ],
    },
  });
}

