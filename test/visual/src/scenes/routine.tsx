// The routines pages' screens, framed as the console's Library frames a page
// (a centred column). The schedule page
// (docs/routines/run-an-agent-on-a-schedule.mdx): the New routine form,
// filled by the scene's acts with the page's own example; the routine it
// makes, switched off, offering Enable & run now; and its History tab after
// that first run. The start-from-another-system page
// (docs/routines/start-a-routine-from-another-system.mdx): its triage
// routine's API tab, where the acts make the alerting tool's service account
// and its key and give it Participant, and its History after the tool's call.
//
// Ada makes each routine in the gallery's organization; its Agent is the one
// the agents page prints, and every value a page names comes from
// docs-examples.ts.
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { FileQueryController } from "@stigmer/apis/ai/stigmer/agentic/file/v1/query_pb";
import { EnvironmentQueryController } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/query_pb";
import { RoutineCommandController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/command_pb";
import { RoutineQueryController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/query_pb";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { RoutineFireListSchema, type RoutineFireList } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/io_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { ApiKeyCommandController } from "@stigmer/apis/ai/stigmer/iam/apikey/v1/command_pb";
import { GrantCommandController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/command_pb";
import { PrincipalAccessSchema, type PrincipalAccess } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { IdentityAccountCommandController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/command_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { TeamQueryController } from "@stigmer/apis/ai/stigmer/iam/team/v1/query_pb";
import { PlatformQueryController } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { create } from "@bufbuild/protobuf";
import { PageHeader, RoutineDetailView, RoutineForm } from "@stigmer/react-sdk";
import { samples } from "@stigmer/react-sdk/test";
import type { ReactElement } from "react";
import { ROUTINE_API_EXAMPLE } from "../docs-examples.ts";
import {
  ALERTING,
  ALERTING_TOOL_KEY_CREATED,
  alertingAccess,
  alertingFire,
  firstRunHistory,
  TRIAGE_ROUTINE,
  VARIANCE_REPORTER,
  varianceRoutine,
} from "../docs-fixtures.ts";
import { ACCOUNT, nameTakenRefusal, ORGANIZATION } from "../fixtures.ts";
import { serviceAccountServer } from "./access.tsx";
import type { Drawing } from "./drawing.ts";

const ORG_SLUG = ORGANIZATION.metadata?.slug ?? "";

/** The console's Library column, as agent.tsx frames the agent's page. */
function libraryColumn(page: ReactElement): ReactElement {
  return <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.5rem" }}>{page}</div>;
}

/**
 * A routine's page: the routine, what its History reads (its fires, or a
 * read that fails), and, for a page whose API tab sets callers up, who
 * holds access to the organization and to the routine.
 */
export interface RoutinePage {
  readonly routine: Routine;
  readonly fires: RoutineFireList | "failed";
  readonly access?: RoutineAccess;
}

/** Who holds access: the organization's list, which the grant's picker offers, and the routine's own. */
interface RoutineAccess {
  readonly organization: readonly PrincipalAccess[];
  readonly routine: () => readonly PrincipalAccess[];
}

/** No fires yet. */
const NO_FIRES: RoutineFireList = create(RoutineFireListSchema);

/** The schedule page's routine: as made (off) with no runs, or on after its first run, or its History failing to read. */
function variancePage(enabled: boolean, fires: "first-run" | "none" | "failed" = enabled ? "first-run" : "none"): RoutinePage {
  return {
    routine: varianceRoutine(enabled),
    fires: fires === "failed" ? "failed" : fires === "first-run" ? firstRunHistory() : NO_FIRES,
  };
}

/** The calls every routine screen makes: who is looking, their organization, the routine and its Agent. */
function routineRoutes(page: RoutinePage, mayEditAgent = true) {
  return (router: ConnectRouter) => {
    router.service(OrganizationQueryController, { listMine: () => samples.organizationList([ORGANIZATION]), get: () => ORGANIZATION });
    router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
    // A person who may not change the Agent is refused a routine that runs it.
    router.service(GrantQueryController, {
      checkMyPermission: () => ({ isAuthorized: mayEditAgent }),
      ...(page.access === undefined
        ? {}
        : {
            listResourceAccessByPrincipal: (input) => ({
              entries: [...(input.resource?.kind === "organization" ? page.access!.organization : page.access!.routine())],
            }),
          }),
    });
    router.service(AgentQueryController, {
      getByReference: () => VARIANCE_REPORTER,
      get: () => VARIANCE_REPORTER,
      list: () => ({ entries: [VARIANCE_REPORTER] }),
    });
    router.service(FileQueryController, { list: () => ({ entries: [] }) });
    router.service(RoutineQueryController, {
      getByReference: () => page.routine,
      get: () => page.routine,
      listFires: () => {
        if (page.fires === "failed") throw new ConnectError("the routine store did not answer", Code.Unavailable);
        return page.fires;
      },
    });
    router.service(EnvironmentQueryController, { list: () => ({ entries: [] }) });
    router.service(PlatformQueryController, { getServerInfo: () => ({}) });
    router.service(VaultQueryController, {
      list: () => ({ entries: [] }),
      getMine: () => {
        throw new ConnectError("no My vault yet", Code.NotFound);
      },
    });
  };
}

/** New routine, as the console's Library → Routines → New routine draws it; the scene's acts fill it. */
export function routineNewScene(mayEditAgent = true): Drawing {
  return {
    inOrganization: true,
    routes: routineRoutes(variancePage(false), mayEditAgent),
    render: () => libraryColumn(
        <>
          <PageHeader
            className="stg:mb-6"
            headingLevel={1}
            title="New routine"
            description="Start an agent on a schedule, by hand, or from another system."
          />
          <RoutineForm org={ORG_SLUG} onCancel={() => {}} />
        </>,
      ),
  };
}

/** What a routine's page shows: as made (off), its History after a first run, with no runs, or failed to read, and its API tab. */
export type RoutineDetailState = "disabled" | "history" | "history-none" | "history-failed" | "api";

/** The schedule page's routine in each {@link RoutineDetailState}. */
function variancePageIn(state: RoutineDetailState): RoutinePage {
  if (state === "history") return variancePage(true);
  return variancePage(false, state === "history-failed" ? "failed" : "none");
}

/** A routine's page in one of its {@link RoutineDetailState}s: the schedule page's routine unless `page` names another. */
export function routineDetailScene(state: RoutineDetailState, page: RoutinePage = variancePageIn(state), publicBaseUrl?: string): Drawing {
  const tab = state.startsWith("history") ? "history" : state === "api" ? "api" : undefined;
  return {
    inOrganization: true,
    routes: routineRoutes(page),
    ...(publicBaseUrl === undefined ? {} : { publicBaseUrl }),
    render: () =>
      libraryColumn(
        <RoutineDetailView headingLevel={1}
          org={ORG_SLUG}
          slug={page.routine.metadata?.slug ?? ""}
          editable
          defaultTab={tab}
          onNavigateToAgent={() => {}}
          onNavigateToRun={() => {}}
        />,
      ),
  };
}

/** Ada, who made the triage routine, as its access list names her: its owner. */
const ADA_OWNS: PrincipalAccess = create(PrincipalAccessSchema, {
  principal: { kind: "identity_account", id: ACCOUNT.metadata?.id ?? "", name: ACCOUNT.metadata?.name ?? "" },
  roles: [{ role: { code: "owner", name: "Owner" } }],
});

/**
 * The start-from-another-system page's triage routine, on its API tab or
 * its History. On the API tab, Create a service account makes the alerting
 * account and its first key, and Give it Participant offers the account,
 * which the organization already lists, and grants it: the routine's access
 * list then holds it as Participant. History holds the tool's one call.
 * The tab's call names Stigmer Cloud's API, as the page's does.
 */
export function triageRoutineScene(state: "api" | "history"): Drawing {
  const server = serviceAccountServer(ALERTING, ALERTING_TOOL_KEY_CREATED);
  let granted = false;
  const page: RoutinePage = {
    routine: TRIAGE_ROUTINE,
    fires: alertingFire(),
    access: {
      organization: [ADA_OWNS, alertingAccess(ROUTINE_API_EXAMPLE.role)],
      routine: () => (granted ? [ADA_OWNS, alertingAccess(ROUTINE_API_EXAMPLE.grant)] : [ADA_OWNS]),
    },
  };
  const drawing = routineDetailScene(state, page, ROUTINE_API_EXAMPLE.address);
  return {
    ...drawing,
    routes: (router: ConnectRouter) => {
      drawing.routes?.(router);
      router.service(IdentityAccountCommandController, { createServiceAccount: server.createServiceAccount });
      router.service(ApiKeyCommandController, { createForServiceAccount: server.createForServiceAccount });
      // The organization has no teams: the picker offers its people and service accounts.
      router.service(TeamQueryController, { list: () => ({ entries: [] }) });
      router.service(GrantCommandController, {
        create: (spec) => {
          granted = true;
          return { spec, metadata: { id: "grt_00000000000000000000000086" } };
        },
      });
    },
  };
}

/**
 * New routine filled in and sent, refused by the server: because the name is
 * taken (said under it), or because the agent was deleted meanwhile (said
 * above the buttons, as any other refusal is).
 */
export function routineNewRefusedScene(why: "taken" | "agent-gone"): Drawing {
  const routes = routineRoutes(variancePage(false));
  return {
    inOrganization: true,
    routes: (router) => {
      routes(router);
      router.service(RoutineCommandController, {
        create: () => {
          if (why === "taken") throw nameTakenRefusal("Routine", "daily-variance-report", "rtn_00000000000000000000000001");
          throw new ConnectError("Agent not found: variance-reporter", Code.NotFound);
        },
      });
    },
    render: () => libraryColumn(
        <>
          <PageHeader
            className="stg:mb-6"
            headingLevel={1}
            title="New routine"
            description="Start an agent on a schedule, by hand, or from another system."
          />
          <RoutineForm org={ORG_SLUG} routineHref={({ org, slug }) => `/library/routines/${org}/${slug}`} onCancel={() => {}} />
        </>,
      ),
  };
}
