// The agents page's Agent (docs/agents.mdx), as its owner sees its
// page in the console: the page says each section of the detail page is one
// of the YAML fields it prints, so the scene draws that very Agent
// (docs-fixtures.ts), framed and answered as the gallery's own agent page
// is (agent.tsx). The evals page (docs/guides/evals/test-with-evals.mdx)
// runs the Agent's own cases on it, so its Evals tab offers them beside
// the Agent's plugin.
import { clone, create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalRunSchema, type EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { AgentDetailView } from "@stigmer/react-sdk";
import { sampleDate } from "@stigmer/react-sdk/test";
import { LEDGER, VARIANCE_REPORTER, VARIANCE_REPORTER_EVALS, VARIANCE_REPORTER_VERSIONS } from "../docs-fixtures.ts";
import { ACCOUNT, ORGANIZATION } from "../fixtures.ts";
import { agentRoutes, MENU, START_SESSION, type AgentEvals } from "./agent.tsx";
import type { Drawing } from "./drawing.ts";

/** The variance reporter's own evals, holding the three cases its eval run runs. */
const VARIANCE_REPORTER_OWN_EVALS = (() => {
  const evals = clone(EvalSchema, VARIANCE_REPORTER_EVALS);
  if (evals.status !== undefined) evals.status.caseCount = 3;
  return evals;
})();

/** What the evals page's Run evals form offers on the variance reporter: its own cases, and its ledger plugin. */
const VARIANCE_REPORTER_EVAL_SOURCES: AgentEvals = { evals: VARIANCE_REPORTER_OWN_EVALS, plugins: [LEDGER] };

/** The variance reporter with no plugin attached and no cases of its own: nothing for its Evals tab to run yet. */
const VARIANCE_REPORTER_NO_PLUGINS = (() => {
  const agent = clone(AgentSchema, VARIANCE_REPORTER);
  if (agent.spec !== undefined) agent.spec.plugins = [];
  return agent;
})();

/** One try of the variance reporter's eval run: graded with the server's reading of its first failing check, or still waiting. */
function failedTry(index: number, failure: string) {
  return { index, runId: `run_report_${index}`, sessionId: `ses_report_${index}`, state: EvalRunTryState.graded, score: 0, failure, costUsd: 0.14 };
}
function waitingTry(index: number) {
  return { index, state: EvalRunTryState.pending };
}

const SONNET_TARGET = { harness: Harness.STIGMER, modelName: "claude-sonnet-4-6" };

/**
 * The variance reporter's eval run of variance-reporter-evals, still
 * running: never-wrote-the-report failed all three tries, each with the
 * judge's reason; rent-over-budget and late-invoice have no try finished.
 */
const VARIANCE_REPORTER_EVAL_RUN: EvalRun = create(EvalRunSchema, {
  metadata: { id: "evr_00000000000000000000000095", org: ORGANIZATION.metadata?.id ?? "" },
  spec: { subject: { case: "agentId", value: VARIANCE_REPORTER.metadata?.id ?? "" }, maxCostUsd: 5 },
  status: {
    phase: EvalRunPhase.running,
    agentVersionHash: VARIANCE_REPORTER_VERSIONS.entries[0]?.versionHash ?? "",
    costUsd: 0.42,
    triesFinished: 3,
    triesTotal: 7,
    aggregates: { casesPassed: 0, casesTotal: 1, overallScore: 0 },
    // Ada started it, so outside the cloud she opens its tries too.
    audit: { specAudit: { createdAt: timestampFromDate(sampleDate(-20 * 60 * 1000)), createdBy: { id: ACCOUNT.metadata?.id ?? "" } } },
    evals: [
      {
        evalId: VARIANCE_REPORTER_EVALS.metadata?.id ?? "",
        evalDigest: "3f9a1c2b".padEnd(64, "0"),
        aggregates: { casesPassed: 0, casesTotal: 1, overallScore: 0 },
        cases: [
          {
            caseName: "never-wrote-the-report",
            targets: [
              {
                target: SONNET_TARGET,
                passed: false,
                passK: false,
                withPlugin: {
                  score: 0,
                  gradedTries: 3,
                  perfectRuns: 0,
                  tries: [
                    failedTry(1, "criteria: 0 of 3 votes passed: answered in chat and wrote no report file"),
                    failedTry(2, "criteria: 1 of 3 votes passed: asked which option to use; no report file"),
                    failedTry(3, "criteria: wrote a summary in chat and no report file"),
                  ],
                },
              },
            ],
          },
          {
            caseName: "rent-over-budget",
            targets: [{ target: SONNET_TARGET, withPlugin: { tries: [waitingTry(1), waitingTry(2), waitingTry(3)] } }],
          },
          {
            caseName: "late-invoice",
            targets: [{ target: SONNET_TARGET, withPlugin: { tries: [waitingTry(1)] } }],
          },
        ],
      },
    ],
  },
});

/**
 * The variance reporter's Evals tab, answered for `state`: `first`, the
 * reporter with no plugin and no cases of its own, the tab open on the
 * ways to a first test; `pick`, the same reporter with cases of its own,
 * its form shown with "This agent's cases (3)" on;
 * `failing`, the reporter's running eval run, a case failed with its
 * reasons (two of them the AI judge's, its vote tally on the wire and lifted
 * off on screen) and two not finished, the tab opening on that run.
 */
export function varianceReporterEvalsScene(state: "first" | "pick" | "failing"): Drawing {
  const agent = state === "failing" ? VARIANCE_REPORTER : VARIANCE_REPORTER_NO_PLUGINS;
  const evals =
    state === "first"
      ? { evals: null, plugins: [] }
      : state === "pick"
        ? { evals: VARIANCE_REPORTER_OWN_EVALS, plugins: [LEDGER] }
        : { ...VARIANCE_REPORTER_EVAL_SOURCES, evalRuns: [VARIANCE_REPORTER_EVAL_RUN] };
  return {
    inOrganization: true,
    routes: agentRoutes("owner", { agent, versions: VARIANCE_REPORTER_VERSIONS, evals }),
    render: () => (
      <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.5rem" }}>
        <AgentDetailView headingLevel={1}
          org={ORGANIZATION.metadata?.slug ?? ""}
          slug={VARIANCE_REPORTER.metadata?.slug ?? ""}
          editable
          primaryAction={START_SESSION}
          actions={MENU}
          onNavigateToRun={openRun}
        />
      </div>
    ),
  };
}

/** The console opens a try's conversation; the gallery has nowhere to go. */
function openRun(): void {}

/**
 * The variance reporter's page, as its owner sees it in the console; with
 * `evals`, its Evals tab answered; with `shares`, its server taking a new
 * visibility (the one-organization-per-customer page shares it with every
 * child organization).
 */
export function varianceReporterScene(answers?: "evals" | "shares"): Drawing {
  return {
    inOrganization: true,
    routes: agentRoutes("owner", {
      agent: VARIANCE_REPORTER,
      versions: VARIANCE_REPORTER_VERSIONS,
      ...(answers === "evals" ? { evals: VARIANCE_REPORTER_EVAL_SOURCES } : {}),
      takesVisibility: answers === "shares",
    }),
    render: () => (
      <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.5rem" }}>
        <AgentDetailView headingLevel={1}
          org={ORGANIZATION.metadata?.slug ?? ""}
          slug={VARIANCE_REPORTER.metadata?.slug ?? ""}
          editable
          primaryAction={START_SESSION}
          actions={MENU}
        />
      </div>
    ),
  };
}
