// The console's frame, in each state a person meets it in: the top bar over
// a page (an owner in Acme, two conversations wanting a person, the Library
// open with its sections' tab row), on a server that holds one organization,
// with an organization whose name is longer than the bar gives it, while the
// organizations load and when they fail, with the account menu open, and on a
// phone with the areas' sheet open; the Library's trail on an agent's own
// page; and the Settings area's list beside a settings page (an owner's, a
// member's and a one-organization server's), with a phone's landing and its
// way back. The frame is drawn as the web console composes it
// (`client-apps/web/src/domain/_shared/layout/AppShell.tsx`): the bar, the
// area's tab row, then the page. The desktop app's frame
// (`client-apps/desktop/src/shell/AppShell.tsx`) is the same parts with its
// agents' status in the bar: each of its six states, the first three areas
// and More below 1280px (More open), the status as its dot below 1024px (the
// dot open on why the agents couldn't start), and the bar at 1024 with the
// longest organization name and the longest status words, the fit that put
// the desktop's fold at 1280. Last, the shell's side panel beside the ledger
// reviewer's page, one screen tall as the shell lays it: closed, opened by
// Start session on the kit's own first view, and answering once the first
// message is sent, Open as a page and the line under the panel then naming
// the conversation as one of the person's own.
import { useEffect, type ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunCommandController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/command_pb";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import {
  GetServerInfoOutputSchema,
  PlatformQueryController,
  ServerEdition,
} from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import {
  AgentDetailView,
  ErrorMessage,
  LibraryBreadcrumbProvider,
  PageHeader,
  useBreadcrumbOverride,
} from "@stigmer/react-sdk";
import {
  ConsoleAreaTabs,
  ConsoleSidePanel,
  ConsoleSidePanelProvider,
  ConsoleStatusChip,
  ConsoleTopBar,
  LIBRARY_SECTIONS,
  LibraryBreadcrumb,
  PageFrame,
  SETTINGS_NAV_GROUPS,
  SINGLE_ORG_SETTINGS_NAV_GROUPS,
  SettingsArea,
  SettingsOverview,
  SettingsPage,
  UserMenu,
  useConsoleSidePanel,
  type ConsoleStatusChipProps,
  type SettingsNavGroup,
  type NavLinkRenderProps,
} from "@stigmer/react-sdk/console";
import { ledgerStory, samples, upTo } from "@stigmer/react-sdk/test";
import { HELP_EXAMPLE } from "../docs-examples.ts";
import { LEDGER_AGENT, ORGANIZATION } from "../fixtures.ts";
import { MENU, START_SESSION, agentRoutes } from "./agent.tsx";
import type { Drawing } from "./drawing.ts";
import { sessionRoutes } from "./session.tsx";
import {
  OWNER_SETTINGS_NAV_GROUPS,
  ownerSettingsNavGroups,
} from "./settings-pages.tsx";

const ACME = samples.organization({
  id: "org_00000000000000000000000011",
  name: "Acme",
  slug: "acme",
});
const ACME_LAB = samples.organization({
  id: "org_00000000000000000000000012",
  name: "Acme Lab",
  slug: "acme-lab",
});
const GLOBEX = samples.organization({
  id: "org_00000000000000000000000013",
  name: "Globex",
  slug: "globex",
});
/** An organization whose name is longer than the bar's 240px for it. */
const LONG = samples.organization({
  id: "org_00000000000000000000000014",
  name: "Acme Trading and Logistics International",
  slug: "acme-trading-and-logistics-intl",
});

/** Who is signed in: Ada owns Acme; Grace is a member of Acme Lab. */
type Person = { readonly name: string; readonly email: string };
const ADA: Person = { name: "Ada Lovelace", email: "ada@acme.example" };
const GRACE: Person = { name: "Grace Hopper", email: "grace@acme.example" };

/** What the organizations' read does: answer with these, never answer, or fail. */
type Organizations =
  | readonly ReturnType<typeof samples.organization>[]
  | "loading"
  | "failed";

function frameRoutes({
  organizations = [ACME, ACME_LAB, GLOBEX],
  singleOrg = false,
}: { organizations?: Organizations; singleOrg?: boolean } = {}) {
  return (router: ConnectRouter) => {
    router.service(PlatformQueryController, {
      getServerInfo: () =>
        create(GetServerInfoOutputSchema, {
          edition: ServerEdition.cloud,
          version: "dev",
          authenticationRequired: true,
          singleOrg,
          help: { url: HELP_EXAMPLE.url, label: HELP_EXAMPLE.label },
        }),
    });
    router.service(OrganizationQueryController, {
      listMine: () => {
        if (organizations === "loading") return new Promise<never>(() => {});
        if (organizations === "failed")
          throw new ConnectError(
            "the organization store did not answer",
            Code.Unavailable,
          );
        return samples.organizationList([...organizations]);
      },
      get: () => (Array.isArray(organizations) ? organizations[0] : ACME),
    });
  };
}

/** A link that stays on the picture. */
function renderLink({
  id,
  href,
  className,
  children,
  "aria-current": ariaCurrent,
}: NavLinkRenderProps) {
  return (
    <a
      key={id}
      href={href}
      className={className}
      aria-current={ariaCurrent}
      onClick={(event) => event.preventDefault()}
    >
      {children}
    </a>
  );
}

/**
 * The frame around a page: the bar, the area's tab row where it has one, then
 * the page, as the console's shell lays them. `status` draws the desktop
 * app's frame: its agents' status in the bar, and three areas and More below
 * 1280px.
 */
function Frame({
  pathname,
  waiting = 0,
  person = ADA,
  status,
  screen = false,
  children,
}: {
  readonly pathname: string;
  readonly waiting?: number;
  readonly person?: Person;
  readonly status?: ConsoleStatusChipProps;
  /** One screen tall, the page scrolling inside it, as the shell holds a page beside its side panel. */
  readonly screen?: boolean;
  readonly children: ReactNode;
}) {
  const inLibrary = pathname.startsWith("/library");
  return (
    <div style={{ display: "flex", flexDirection: "column", ...(screen ? { height: "calc(100vh - 48px)" } : { minHeight: 800 }) }}>
      <ConsoleTopBar
        pathname={pathname}
        renderLink={renderLink}
        narrow={status === undefined ? "menu" : "more"}
        status={status === undefined ? undefined : <ConsoleStatusChip {...status} />}
        wantsHumanCount={waiting}
        account={
          <UserMenu
            variant="avatar"
            user={person}
            onSignOut={() => {}}
            onSettingsClick={() => {}}
          />
        }
      />
      {inLibrary && (
        <ConsoleAreaTabs
          tabs={LIBRARY_SECTIONS}
          pathname={pathname}
          ariaLabel="Library sections"
          renderLink={renderLink}
        />
      )}
      {children}
    </div>
  );
}

/** A Library list page's place in the frame: its heading, the page's own content left out. */
function AgentsPage() {
  return (
    <PageFrame width="wide">
      <PageHeader
        title="Agents"
        description="Each agent is a job you hand off: what it should do, the model it uses, and the skills and tools it can reach."
      />
    </PageFrame>
  );
}

/** The bar over the Library's agents, as an owner in Acme sees it with two conversations wanting a person. */
export function frameBarScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes(),
    render: () => (
      <Frame pathname="/library/agents" waiting={2}>
        <AgentsPage />
      </Frame>
    ),
  };
}

/** The agents' read when the store does not answer, under the page's heading. */
const UNAVAILABLE = new ConnectError(
  "the agent store did not answer",
  Code.Unavailable,
);

/**
 * The deployment's help link where the web console shows it: the bar's help
 * icon, named with its words (its tooltip shows them), and "Stuck? <words>"
 * at the end of a failure note on the page under it.
 */
export function frameHelpScene(): Drawing {
  return {
    inOrganization: true,
    showHelpLink: true,
    routes: frameRoutes(),
    render: () => (
      <Frame pathname="/library/agents">
        <PageFrame width="wide">
          <PageHeader
            title="Agents"
            description="Each agent is a job you hand off: what it should do, the model it uses, and the skills and tools it can reach."
          />
          <div style={{ marginTop: "var(--stgm-space-6, 24px)" }}>
            <ErrorMessage
              error={UNAVAILABLE}
              title="Couldn't load your agents."
              retry={() => {}}
            />
          </div>
        </PageFrame>
      </Frame>
    ),
  };
}

/** The bar over the Library's agents on a server that holds one organization: no organization to name. */
export function frameBarSingleOrgScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes({ organizations: [ACME], singleOrg: true }),
    render: () => (
      <Frame pathname="/library/agents">
        <AgentsPage />
      </Frame>
    ),
  };
}

/** An organization whose name is longer than the bar gives it: cut, its whole name on hover. */
export function frameBarOrgLongScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes({ organizations: [LONG, ACME] }),
    render: () => (
      <Frame pathname="/library/agents" waiting={104}>
        <AgentsPage />
      </Frame>
    ),
  };
}

/** The bar while the person's organizations load. */
export function frameBarOrgLoadingScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes({ organizations: "loading" }),
    uncounted: ["listMine"],
    render: () => (
      <Frame pathname="/library/agents">
        <AgentsPage />
      </Frame>
    ),
  };
}

/** The bar when the person's organizations could not be read, with the way to read them again. */
export function frameBarOrgFailedScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes({ organizations: "failed" }),
    render: () => (
      <Frame pathname="/library/agents">
        <AgentsPage />
      </Frame>
    ),
  };
}

/** Sets the page's own words in the trail, as an agent's page does once it has read the agent. */
function TrailWords({ words }: { readonly words: string }) {
  const { setLabel } = useBreadcrumbOverride();
  useEffect(() => {
    setLabel(words);
    return () => setLabel(null);
  }, [setLabel, words]);
  return null;
}

/** An agent's own page: the Agents tab lit, and the trail back through the Library. */
export function frameLibraryTrailScene(): Drawing {
  const pathname = "/library/agents/acme/ledger-reviewer";
  return {
    inOrganization: true,
    routes: frameRoutes(),
    render: () => (
      <Frame pathname={pathname}>
        <LibraryBreadcrumbProvider>
          <TrailWords words="Ledger reviewer" />
          <PageFrame width="wide">
            <LibraryBreadcrumb pathname={pathname} renderLink={renderLink} />
            <PageHeader
              title="Ledger reviewer"
              description="Reviews each journal entry against the chart of accounts before the books close."
            />
          </PageFrame>
        </LibraryBreadcrumbProvider>
      </Frame>
    ),
  };
}

/** The Settings area in the frame, as the console lays it. */
function Settings({
  groups,
  pathname,
  person,
  children,
}: {
  readonly groups: readonly SettingsNavGroup[];
  readonly pathname: string;
  readonly person?: Person;
  readonly children: ReactNode;
}) {
  return (
    <Frame pathname={pathname} person={person}>
      <SettingsArea
        groups={groups}
        activePath={pathname}
        renderLink={renderLink}
      >
        {children}
      </SettingsArea>
    </Frame>
  );
}

const MEMBERS_PAGE = (
  <SettingsPage
    title="Members"
    description="Who belongs to this organization and the role each holds: owner, admin, member or viewer. Only an owner grants or removes owner."
  >
    <></>
  </SettingsPage>
);

/** An owner's Settings: every group, Members the page open. */
export function frameSettingsScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes(),
    render: () => (
      <Settings groups={OWNER_SETTINGS_NAV_GROUPS} pathname="/settings/members">
        {MEMBERS_PAGE}
      </Settings>
    ),
  };
}

/** Grace's Settings in Acme Lab, where she is a member: the organization's pages without the ones an owner's permissions add. */
export function frameSettingsMemberScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes({ organizations: [ACME_LAB, ACME, GLOBEX] }),
    render: () => (
      <Settings
        groups={SETTINGS_NAV_GROUPS}
        pathname="/settings/members"
        person={GRACE}
      >
        {MEMBERS_PAGE}
      </Settings>
    ),
  };
}

/** Settings as its owner sees it on a server that holds one organization. */
export function frameSettingsSingleOrgScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes({ organizations: [ACME], singleOrg: true }),
    render: () => (
      <Settings
        groups={ownerSettingsNavGroups(SINGLE_ORG_SETTINGS_NAV_GROUPS)}
        pathname="/settings/members"
      >
        {MEMBERS_PAGE}
      </Settings>
    ),
  };
}

/** The Settings landing, which on a phone is the list. */
export function frameSettingsLandingScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes(),
    render: () => (
      <Settings groups={OWNER_SETTINGS_NAV_GROUPS} pathname="/settings">
        <SettingsOverview
          groups={OWNER_SETTINGS_NAV_GROUPS}
          renderLink={renderLink}
        />
      </Settings>
    ),
  };
}

/** The desktop app's agents' status in each state, in the runner's words (`client-apps/desktop/src/hooks/runner-state.ts`). */
const RUNNER = {
  idle: { tone: "quiet", label: "Agents start with a conversation" },
  starting: { tone: "quiet", label: "Starting agents…" },
  ready: { tone: "live", label: "Agents ready" },
  working: { tone: "live", label: "Agents working on 2 conversations" },
  stopped: { tone: "alert", label: "Agents stopped", action: { label: "Restart", onClick: () => {} } },
  failed: {
    tone: "alert",
    label: "Agents couldn't start",
    detail: "The agents' process exited: port 7466 is in use by another app.",
    action: { label: "Try again", onClick: () => {} },
  },
} as const satisfies Record<string, ConsoleStatusChipProps>;

/** One of the runner's states. */
export type RunnerFace = keyof typeof RUNNER;

/**
 * The desktop app's frame over the Library's agents, its agents' status in
 * the bar: in words at 1024px and up, its dot below; below 1280px the first
 * three areas stay and the rest go under More.
 */
export function desktopFrameScene(face: RunnerFace = "ready"): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes(),
    render: () => (
      <Frame pathname="/library/agents" status={RUNNER[face]}>
        <AgentsPage />
      </Frame>
    ),
  };
}

/** The desktop app's bar at 1024 with the longest organization name, the longest status words and over 99 conversations waiting: the fit the fold point is chosen by. */
export function desktopFrameOrgLongScene(): Drawing {
  return {
    inOrganization: true,
    routes: frameRoutes({ organizations: [LONG, ACME] }),
    render: () => (
      <Frame pathname="/library/agents" waiting={104} status={RUNNER.working}>
        <AgentsPage />
      </Frame>
    ),
  };
}

/** Where the ledger reviewer's page lives. */
const TRY_PATH = `/library/agents/${ORGANIZATION.metadata?.slug ?? ""}/${LEDGER_AGENT.metadata?.slug ?? ""}`;

/**
 * The agent's own page in the frame, with the shell's side panel beside it,
 * as each app's shell hosts it (`client-apps/web/src/domain/_shared/layout/AppShell.tsx`):
 * the page and the panel share the room under the bar and the tab row, one
 * screen tall, the page scrolling on its own. Start session opens the panel.
 */
function PanelFrame({ children }: { readonly children: ReactNode }) {
  return (
    <ConsoleSidePanelProvider>
      <Frame pathname={TRY_PATH} screen>
        {/* Positioned, so the panel covers the page below 1024px, as in the shell. */}
        <div className="stg:relative stg:flex stg:min-h-0 stg:flex-1">
          <main className="stg:min-h-0 stg:min-w-0 stg:flex-1 stg:overflow-y-auto">{children}</main>
          <ConsoleSidePanel
            pathname={TRY_PATH}
            org={ORGANIZATION.metadata?.id ?? ""}
            sessionHref={(id) => `/sessions/${id}`}
            newSessionHref={({ org, slug }) => `/?agent=${encodeURIComponent(`${org}/${slug}`)}`}
            renderLink={renderLink}
          />
        </div>
      </Frame>
    </ConsoleSidePanelProvider>
  );
}

/** The ledger reviewer's page, whose Start session opens the agent in the side panel, as both apps' agent pages do. */
function TryablePage() {
  const { tryAgent } = useConsoleSidePanel();
  const org = ORGANIZATION.metadata?.slug ?? "";
  const slug = LEDGER_AGENT.metadata?.slug ?? "";
  return (
    <PageFrame width="wide">
      <AgentDetailView
        headingLevel={1}
        org={org}
        slug={slug}
        editable
        primaryAction={{ ...START_SESSION, onAction: () => tryAgent({ org, slug }, { scope: TRY_PATH }) }}
        actions={MENU}
      />
    </PageFrame>
  );
}

/**
 * The ledger reviewer's page in the frame, the side panel closed or (by its
 * case's press) open on the kit's first view. `answering` sends the first
 * message: the server starts the conversation and the panel follows the turn
 * at work, Open as a page now naming the conversation and the line under
 * the panel saying it is one of the person's own. The case types the first
 * job's own question (`LEDGER_MESSAGE`), so the turn the server answers with
 * is the one it asked.
 */
export function frameSidePanelScene(answering = false): Drawing {
  const turn = upTo(ledgerStory(), 2);
  return {
    inOrganization: true,
    routes: (router: ConnectRouter) => {
      // The conversation's reads first: the agent's page answers the rest,
      // a later route taking a method an earlier one served.
      if (answering) sessionRoutes(turn)(router);
      agentRoutes("owner")(router);
      if (!answering) return;
      router.service(RunCommandController, {
        create: () =>
          create(RunSchema, {
            metadata: { id: turn.runs[0]?.metadata?.id ?? "", org: turn.session?.metadata?.org ?? "" },
            spec: { target: { case: "sessionId", value: turn.session?.metadata?.id ?? "" } },
          }),
      });
    },
    render: () => (
      <PanelFrame>
        <TryablePage />
      </PanelFrame>
    ),
  };
}
