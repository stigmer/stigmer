"use client";

/**
 * The quiet line under an answer that a test was made from: the answer
 * remembers its test (stigmer/stigmer#3690). The server says which test came
 * from the answer and its newest eval run (`eval.listCasesBySession`, read
 * once per thread by RunScoresContext.tsx), so the line outlives a reload
 * and reads the same on another device:
 *
 *   - no eval run yet: "Test saved · Overall Budget Status Check, in
 *     variance-reporter-evals", and Run it now;
 *   - not read yet: "Test · <name>, in <eval>", never "running" for a test
 *     that may have ended; a read refused: "The test's run could not be
 *     read", with why;
 *   - running: "Test running: 2 of 3 tries done", one mark per try;
 *   - ended: "Test failed on 3 of 3 tries · <name>, in <eval>" (or passed),
 *     the first failing check's reason under its own name, then See the
 *     run (when the host has a route for an eval run) and Run it again;
 *   - not run: why, in words, and Run it again.
 *
 * A run the line starts is the one it follows from then on, so Run it
 * again is not offered over a run already under way.
 *
 * Run it now and Run it again are offered to the agent's editors, as the
 * panel offers them (MakeTestCasePanel.tsx `useStartTest`). The line is
 * marked `data-noted`: like the saved note, it rests under the answer and
 * takes real room there (run/MessageEntry.tsx, internal/quiet-reveal.ts).
 *
 * Pinned by `__tests__/MakeTestCasePanel.test.tsx` ("the answer remembers its test"). All visual properties flow
 * through `--stgm-*` tokens.
 */

import { useState } from "react";
import type { SessionEvalCase } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { cn } from "@stigmer/design-tokens";
import { useEvalRun } from "../eval-run/useEvalRun.js";
import { FieldError } from "../internal/form/index.js";
import { QUIET_LINK_CLASSES, TryMarks, useStartTest } from "./MakeTestCasePanel.js";
import { caseRunViewOf, firstReasonOf, testNameOf, tryMarksOf, type CaseRunView } from "./test-case-view.js";

/** Props for {@link TestLine}. */
export interface TestLineProps {
  /** The test made from the answer, as the server lists it. */
  readonly test: SessionEvalCase;
  /** The answer's organization. */
  readonly org: string;
  /** The agent the answer's run ran: the test runs on it. */
  readonly agentId: string;
  /** The conversation's title: what the test is called. */
  readonly title: string;
  /** Called once a run starts, so the thread reads its tests again and the line follows the new run. */
  readonly onStarted: () => void;
  /** Opens an eval run in the host; without it "See the run" is not offered. */
  readonly onOpenEvalRun?: (agentId: string, evalRunId: string) => void;
}

/** The answer's test, at rest under it (the module header). */
export function TestLine({ test, org, agentId, title, onStarted, onOpenEvalRun }: TestLineProps) {
  // The run this line follows: the one it started, once it starts one, so
  // the line moves to it at once (as the panel does) and never offers Run
  // it again over a run already paid for; else the server's newest.
  const [startedId, setStartedId] = useState("");
  const evalRunId = startedId !== "" ? startedId : test.latestEvalRunId;
  const { evalRun, error } = useEvalRun(evalRunId);
  const start = useStartTest(org, agentId, test, (id) => {
    setStartedId(id);
    onStarted();
  });
  // Only the run this line follows is read: never another's, still in hand while the next loads.
  const read = evalRun !== null && evalRun.metadata?.id === evalRunId ? evalRun : null;
  const view: CaseRunView | null = read !== null && evalRunId !== "" ? caseRunViewOf(read, test.caseName) : null;
  const named = `${testNameOf(title, test.caseName)}, in ${test.evalSlug}`;
  const mayRun = agentId !== "" && start.mayRun.allowed;
  const seeTheRun =
    onOpenEvalRun !== undefined && agentId !== "" && evalRunId !== "" ? () => onOpenEvalRun(agentId, evalRunId) : undefined;

  let headline: string;
  let detail = "";
  let acts: "run" | "again" | "none" = "none";
  if (evalRunId === "") {
    headline = "Test saved";
    acts = "run";
  } else if (view === null) {
    // Not read yet: a neutral line, never "running" for a test that may
    // have ended; a read the server refused says so, as the panel does.
    headline = error !== null ? "The test's run could not be read" : "Test";
    detail = error !== null ? error.message : "";
  } else if (view.kind === "running") {
    headline = view.finished === 0 ? "Test running: starting the first try" : `Test running: ${view.finished} of ${view.total} tries done`;
  } else if (view.kind === "not-run") {
    headline = "Test did not run";
    detail = view.reason;
    acts = "again";
  } else {
    headline = view.passed
      ? `Test passed on ${view.passedTries} of ${view.total} tries`
      : `Test failed on ${view.total - view.passedTries} of ${view.total} tries`;
    // The failing check's name leads the reason, except the rubric a test made from an answer grades with (eval-view.ts `failureReasonOf`).
    detail = firstReasonOf(view.tries);
    acts = "again";
  }
  const running = view?.kind === "running";
  // Acts wait for the line to know where its run stands.
  const settled = evalRunId === "" || (view !== null && !running);

  return (
    <div
      data-noted=""
      role="group"
      aria-label="The test made from this answer"
      className="stg:flex stg:items-start stg:gap-2.5 stg:rounded-md stg:border stg:border-border stg:px-3 stg:py-2.5 stg:text-sm"
    >
      <FlaskIcon />
      <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-1.5">
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-1">
          <p className="stg:m-0 stg:min-w-0">
            <span className="stg:font-medium">{headline}</span>{" "}
            {!running && <span className="stg:text-muted-foreground">· {named}</span>}
          </p>
          {running && (
            <span className="stg:ml-auto">
              <TryMarks marks={view.kind === "running" ? tryMarksOf(view.tries, view.total) : []} />
            </span>
          )}
        </div>
        {detail !== "" && <p className="stg:m-0 stg:min-w-0 stg:break-words stg:text-xs stg:text-muted-foreground">{detail}</p>}
        {(seeTheRun !== undefined || (acts !== "none" && mayRun)) && settled && (
          <div className="stg:flex stg:flex-wrap stg:gap-4 stg:text-xs">
            {seeTheRun !== undefined && (
              <button type="button" onClick={seeTheRun} className={QUIET_LINK_CLASSES}>
                See the run
              </button>
            )}
            {acts !== "none" && mayRun && (
              <button type="button" disabled={start.isStarting} onClick={() => void start.run()} className={cn(QUIET_LINK_CLASSES, "stg:disabled:opacity-50")}>
                {start.isStarting ? "Starting…" : acts === "run" ? "Run it now" : "Run it again"}
              </button>
            )}
          </div>
        )}
        {start.refusal !== null && <FieldError>{start.refusal}</FieldError>}
      </div>
    </div>
  );
}

/** A flask, the test's mark beside its line. */
function FlaskIcon() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="stg:mt-0.5 stg:flex-none stg:text-muted-foreground"
    >
      <path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3" />
    </svg>
  );
}
