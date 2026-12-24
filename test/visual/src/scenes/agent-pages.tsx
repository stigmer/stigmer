// The agents page's Agent (docs/agents.mdx), as its owner sees its
// page in the console: the page says each section of the detail page is one
// of the YAML fields it prints, so the scene draws that very Agent
// (docs-fixtures.ts), framed and answered as the gallery's own agent page
// is (agent.tsx). The evals page (docs/guides/evals/test-with-evals.mdx)
// runs the Agent's own cases on it, so its Quality tab's Run evals offers
// them beside the Agent's plugin.
import { clone, create } from "@bufbuild/protobuf";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCaseSummarySchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PluginEvalSuiteSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { AgentQualityReportSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { AgentDetailView } from "@stigmer/react-sdk";
import { LEDGER, VARIANCE_REPORTER, VARIANCE_REPORTER_EVALS, VARIANCE_REPORTER_VERSIONS } from "../docs-fixtures.ts";
import { ORGANIZATION } from "../fixtures.ts";
import { agentRoutes, MENU, START_SESSION, type AgentEvals } from "./agent.tsx";
import type { Drawing } from "./drawing.ts";

/** The variance reporter's own evals: its "own three cases", as the evals page counts them. */
const VARIANCE_REPORTER_OWN_EVALS = (() => {
  const evals = clone(EvalSchema, VARIANCE_REPORTER_EVALS);
  if (evals.status !== undefined) {
    evals.status.cases = ["never-wrote-the-report", "rent-over-budget", "late-invoice"].map((caseName) => create(EvalCaseSummarySchema, { caseName, path: caseName }));
    evals.status.caseCount = evals.status.cases.length;
  }
  return evals;
})();

/** What the evals page's Run evals form offers on the variance reporter: its own cases, and its ledger plugin. */
const VARIANCE_REPORTER_EVAL_SOURCES: AgentEvals = { evals: VARIANCE_REPORTER_OWN_EVALS, plugins: [LEDGER] };

/** The variance reporter's month before anyone used it: nothing answered, nothing to look at. */
const NOTHING_ANSWERED = create(AgentQualityReportSchema, { fromDate: "2026-04-22", toDate: "2026-07-20", total: { runs: 0 } });

/**
 * The variance reporter's Quality tab, its Cases room open on its own three
 * cases and its plugin's, for the evals page's Run evals pop-up: nobody has
 * used it, the AI judge is off and no eval run has run yet.
 */
export function varianceReporterQualityScene(): Drawing {
  // Its plugin ledger came with cases of its own, so Run evals offers them.
  const ledger = clone(PluginSchema, LEDGER);
  if (ledger.status !== undefined) {
    const cases = ["balanced-entries", "closed-period"];
    ledger.status.evals = create(PluginEvalSuiteSchema, {
      caseCount: cases.length,
      cases: cases.map((caseName) => ({ caseName, path: `evals/${caseName}` })),
    });
  }
  return {
    inOrganization: true,
    routes: agentRoutes("owner", {
      agent: VARIANCE_REPORTER,
      versions: VARIANCE_REPORTER_VERSIONS,
      evals: { ...VARIANCE_REPORTER_EVAL_SOURCES, plugins: [ledger], evalRuns: [] },
      quality: { report: NOTHING_ANSWERED, flagged: [] },
      parts: { plugins: [ledger] },
    }),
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
 * `shares`, its server taking a new visibility (the
 * one-organization-per-customer page shares it with every child
 * organization).
 */
export function varianceReporterScene(answers?: "shares"): Drawing {
  return {
    inOrganization: true,
    routes: agentRoutes("owner", {
      agent: VARIANCE_REPORTER,
      versions: VARIANCE_REPORTER_VERSIONS,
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
