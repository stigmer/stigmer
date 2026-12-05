// The agents page's Agent (docs/agents.mdx), as its owner sees its
// page in the console: the page says each section of the detail page is one
// of the YAML fields it prints, so the scene draws that very Agent
// (docs-fixtures.ts), framed and answered as the gallery's own agent page
// is (agent.tsx). The evals page (docs/guides/evals/test-with-evals.mdx)
// runs its eval on the same Agent, so its Evals tab offers that eval beside
// the Agent's plugin.
import { AgentDetailView } from "@stigmer/react-sdk";
import { LEDGER, VARIANCE_REPORTER, VARIANCE_REPORTER_EVALS, VARIANCE_REPORTER_VERSIONS } from "../docs-fixtures.ts";
import { ORGANIZATION } from "../fixtures.ts";
import { agentRoutes, MENU, START_SESSION, type AgentEvals } from "./agent.tsx";
import type { Drawing } from "./drawing.ts";

/** What the evals page's Run evals form offers on the variance reporter: its eval, and its ledger plugin. */
const VARIANCE_REPORTER_EVAL_SOURCES: AgentEvals = { evals: [VARIANCE_REPORTER_EVALS], plugins: [LEDGER] };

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
