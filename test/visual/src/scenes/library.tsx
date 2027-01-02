// The Library's pages as they are today, framed as the console's Library
// frames a page (`PageFrame`, the wide column): the landing, and each kind's
// list full, empty for someone who may create one and for a member who may
// not, with nothing matching a search, failed to load, and while it loads;
// the new and upload pages at their first step; and two of the dialogs a list
// opens. They are the pictures a redesign of these pages is measured from.
//
// Every list belongs to the gallery's organization (Acme Corp, `acme`), whose
// owner is Ada; a member is a person the server refuses every create and
// delete but a File's upload, as the organization model has it. Each agent
// names who made it and when, on the drawing's days where its agents are the
// gallery's (two this week, the rest by day); two have pictures of their own
// and one is private. A typed agents search answers from the same agents, by
// name or description, as the server's does.
import { clone, create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { AgentSchema, type Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import { PluginSkillSchema, PluginStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { SkillStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/status_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { EnvironmentQueryController } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/query_pb";
import { FileSchema, type File as StigmerFile } from "@stigmer/apis/ai/stigmer/agentic/file/v1/api_pb";
import { FileQueryController } from "@stigmer/apis/ai/stigmer/agentic/file/v1/query_pb";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import { RoutineQueryController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/query_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { ApiResourceAuditActorSchema, ApiResourceAuditInfoSchema, ApiResourceAuditSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import { SearchResultSchema, type SearchResult } from "@stigmer/apis/ai/stigmer/search/v1/io_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { PlatformQueryController } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { SearchService } from "@stigmer/apis/ai/stigmer/search/v1/query_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import {
  NewAgentPage,
  PageHeader,
  PluginUploader,
  SkillCreationDenied,
  SkillUploader,
} from "@stigmer/react-sdk";
import {
  LibraryAgentsSection,
  LibraryEnvironmentsSection,
  LibraryFilesSection,
  LibraryOverview,
  LibraryPluginsSection,
  LibraryRoutinesSection,
  LibrarySkillsSection,
  PageFrame,
} from "@stigmer/react-sdk/console";
import { samples, sampleDate } from "@stigmer/react-sdk/test";
import type { ReactElement, ReactNode } from "react";
import { DATA_ANALYST, DATA_SCIENCE, MY_FIRST_AGENT, VARIANCE_REPORT_SKILL, VARIANCE_REPORTER, varianceRoutine } from "../docs-fixtures.ts";
import { ACCOUNT, LEDGER_AGENT, nameTakenRefusal, ORGANIZATION } from "../fixtures.ts";
import type { Drawing } from "./drawing.ts";

const ORG_ID = ORGANIZATION.metadata?.id ?? "";
const ORG_SLUG = ORGANIZATION.metadata?.slug ?? "";
const DAY_MS = 86_400_000;

/** A Library kind with a list page. */
export type LibraryKind = "agents" | "skills" | "plugins" | "routines" | "environments" | "files";

/**
 * The state a list is pictured in. `member`: full, for a member who may not
 * create; `many`: more agents than a page holds, on page 1 (Next opens page
 * 2, and `page-two-fails` fails that read); `still-listed`: the delete of the
 * variance reporter refused because two agents hand work to it.
 */
export type LibraryListState =
  | "full"
  | "member"
  | "empty"
  | "empty-member"
  | "no-match"
  | "failed"
  | "loading"
  | "many"
  | "page-two-fails"
  | "still-listed"
  | "one"
  | "delete";

/** A small monochrome picture an agent was given: one letter on a quiet square. */
function picture(letter: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#e5e5e5"/><text x="16" y="21.5" font-family="system-ui,sans-serif" font-size="15" font-weight="600" text-anchor="middle" fill="#262626">${letter}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

/** Who made an agent and when, and what else its row shows: its own picture, or that only its owner sees it. */
interface Made {
  readonly by: string;
  /** How long before the gallery's clock it was made. */
  readonly ago: number;
  readonly picture?: string;
  readonly private?: boolean;
}

/** The agent as its maker left it: stamped with who made it and when, with its picture and visibility. */
function made(agent: Agent, { by, ago, picture: iconUrl, private: hidden }: Made): Agent {
  const copy = clone(AgentSchema, agent);
  if (hidden === true && copy.metadata !== undefined) copy.metadata.visibility = ApiResourceVisibility.visibility_private;
  if (iconUrl !== undefined && copy.spec !== undefined) copy.spec.iconUrl = iconUrl;
  const createdBy = create(ApiResourceAuditActorSchema, { id: `ia-${by.split(" ")[0]?.toLowerCase() ?? ""}`, displayName: by });
  // The gallery's clock is the samples' instant plus 90 seconds (SCENARIO_CLOCK).
  const createdAt = timestampFromDate(sampleDate(90_000 - ago));
  copy.status ??= create(AgentStatusSchema);
  copy.status.audit ??= create(ApiResourceAuditSchema);
  copy.status.audit.specAudit ??= create(ApiResourceAuditInfoSchema);
  copy.status.audit.specAudit.createdBy = createdBy;
  copy.status.audit.specAudit.createdAt = createdAt;
  return copy;
}

/**
 * The organization's agents, newest first: the ledger agent, the docs' data
 * analyst and variance reporter, and two more, each with who made it and
 * when, on the drawing's days for the drawing's agents. Only this scene's
 * copies carry them; the docs' samples elsewhere are unchanged.
 */
const AGENTS = [
  made(LEDGER_AGENT, { by: "Ada Lovelace", ago: 3 * DAY_MS, picture: picture("L") }),
  made(DATA_ANALYST, { by: "Grace Hopper", ago: 5 * DAY_MS }),
  made(VARIANCE_REPORTER, { by: "Ada Lovelace", ago: 9 * DAY_MS, picture: picture("V") }),
  made(
    samples.agent({
      id: "agt_00000000000000000000000071",
      name: "Support triage",
      slug: "support-triage",
      org: ORG_ID,
      description: "Reads each new support ticket, labels it, and drafts a first reply for a person to send.",
    }),
    { by: "Grace Hopper", ago: 14 * DAY_MS, private: true },
  ),
  made(
    samples.agent({
      id: "agt_00000000000000000000000072",
      name: "Release notes",
      slug: "release-notes",
      org: ORG_ID,
      description: "Turns a week's merged pull requests into release notes in the team's voice.",
    }),
    { by: "Grace Hopper", ago: 60 * DAY_MS },
  ),
];

/** An agent as search answers it: its summary is its description, else its instructions, as the server's extractor reads it. */
function agentResult(agent: Agent): SearchResult {
  const spec = agent.spec;
  const audit = agent.status?.audit?.specAudit;
  return create(SearchResultSchema, {
    kind: ApiResourceKind.agent,
    id: agent.metadata?.id ?? "",
    slug: agent.metadata?.slug ?? "",
    org: agent.metadata?.org ?? "",
    name: agent.metadata?.name ?? "",
    description: spec === undefined ? "" : spec.description !== "" ? spec.description : spec.instructions,
    visibility: agent.metadata?.visibility,
    iconUrl: spec?.iconUrl ?? "",
    createdAt: audit?.createdAt,
    updatedAt: audit?.updatedAt,
    createdBy: audit?.createdBy,
  });
}

/** The agents whose name or summary holds the typed words, case aside. */
function searchAgents(agents: readonly Agent[], query: string): SearchResult[] {
  const words = query.toLowerCase();
  return agents.map(agentResult).filter((result) => result.name.toLowerCase().includes(words) || result.description.toLowerCase().includes(words));
}

/** The organization's skills. */
const SKILLS = [
  VARIANCE_REPORT_SKILL,
  samples.skill({
    id: "skl_00000000000000000000000073",
    name: "Brand voice",
    slug: "brand-voice",
    org: ORG_ID,
    description: "How Acme writes: short sentences, plain words, no exclamation marks.",
  }),
  samples.skill({
    id: "skl_00000000000000000000000074",
    name: "Invoice rounding",
    slug: "invoice-rounding",
    org: ORG_ID,
    description: "Round at the invoice total only, half-even to the cent.",
  }),
];

/**
 * The drawing's list: the sample organization's nine skills, each shared
 * with its child organizations, changed on the drawing's days. The skills
 * scenes read these; the overview and the other lists keep the three above.
 */
const DRAWN_SKILLS = (
  [
    ["purchase-orders", "How a purchase order is read, line by line.", 1],
    ["vendor-terms", "Each vendor's payment terms.", 1],
    ["vendor-onboarding", "What a new vendor must send before the first payment.", 1],
    ["tax-codes", "Acme's tax codes by country.", 1],
    ["spreadsheet-export", "Hands back a table as a .csv file anyone can open.", 1],
    ["capitalization-rules", "When a purchase is an asset, not an expense.", 1],
    ["expense-policy", "What staff may claim, and the limits.", 1],
    ["month-end-close", "The close, step by step, with who signs off.", 1],
    ["chart-of-accounts", "How Acme numbers its accounts and what belongs in each.", 2],
  ] as const
).map(([slug, description, daysAgo], index) => {
  const skill = samples.skill({ id: `skl_drawn_${String(index).padStart(2, "0")}`, name: slug, slug, org: ORG_ID, description });
  if (skill.metadata !== undefined) skill.metadata.visibility = ApiResourceVisibility.visibility_child_orgs;
  skill.status ??= create(SkillStatusSchema);
  skill.status.audit ??= create(ApiResourceAuditSchema);
  skill.status.audit.specAudit ??= create(ApiResourceAuditInfoSchema);
  skill.status.audit.specAudit.updatedAt = timestampFromDate(sampleDate(-daysAgo * DAY_MS));
  return skill;
});

/** The drawing's plugins, four of them carrying ten skills between them, and one carrying none. */
const DRAWN_PLUGINS = (
  [
    ["ledger-tools", 4],
    ["month-end", 3],
    ["audit-trail", 1],
    ["github-review", 2],
    ["slack-notify", 0],
  ] as const
).map(([name, skills], index) => {
  const plugin = samples.plugin({ id: `plg_drawn_${String(index).padStart(2, "0")}`, name, slug: name, org: ORG_ID });
  plugin.status ??= create(PluginStatusSchema);
  plugin.status.skills = Array.from({ length: skills }, (_, n) => create(PluginSkillSchema, { name: `${name}-${n + 1}` }));
  return plugin;
});

/** The agents that name chart-of-accounts, as the drawing's Delete names them: one follows the newest, one a tag, one is held. */
const CHART_USERS: readonly Agent[] = (
  [
    ["Ledger reviewer", "ledger-reviewer", ""],
    ["Variance Reporter", "variance-reporter", "stable"],
    ["Month-end close", "month-end-close", "a".repeat(64)],
  ] as const
).map(([name, slug, version], index) =>
  create(AgentSchema, {
    metadata: { id: `agt_chart_user_${index}`, org: ORG_ID, slug, name },
    spec: { skillRefs: [{ id: DRAWN_SKILLS.at(-1)?.metadata?.id ?? "", version }] },
  }),
);

/** The organization's installed plugins. */
const PLUGINS = [
  samples.plugin({
    id: "plg_00000000000000000000000075",
    name: "linear",
    org: ORG_ID,
    description: "Read and update Linear issues from a conversation.",
    serverUrl: "https://mcp.linear.app/mcp",
  }),
  samples.plugin({
    id: "plg_00000000000000000000000076",
    name: "github",
    org: ORG_ID,
    description: "Pull requests, issues and code search on GitHub.",
    serverUrl: "https://api.githubcopilot.com/mcp/",
  }),
];

/** The organization's routines: the docs' daily variance report, on, and a weekly one switched off. */
function routines() {
  const weekly = varianceRoutine(false);
  return [
    varianceRoutine(true),
    {
      ...weekly,
      metadata: { ...weekly.metadata, id: "rtn_00000000000000000000000077", name: "weekly-release-notes", slug: "weekly-release-notes" },
      spec: weekly.spec ? { ...weekly.spec, cron: "0 16 * * 5" } : weekly.spec,
    },
  ] as ReturnType<typeof varianceRoutine>[];
}

/** A File kept in the Library: its name, its type, its size, made `daysAgo` days ago. */
function keptFile(id: string, filename: string, mimeType: string, sizeBytes: bigint, daysAgo: number): StigmerFile {
  const at = timestampFromDate(sampleDate(-daysAgo * DAY_MS));
  return create(FileSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "File",
    metadata: { id, name: filename, slug: id, org: ORG_ID, visibility: ApiResourceVisibility.visibility_org },
    spec: { filename, mimeType },
    status: { sizeBytes, audit: { specAudit: { createdAt: at, updatedAt: at } } },
  });
}

/** The organization's kept Files. */
const FILES = [
  keptFile("fil_00000000000000000000000078", "q3-budget.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 48_213n, 2),
  keptFile("fil_00000000000000000000000079", "chart-of-accounts.csv", "text/csv", 6_410n, 9),
  keptFile("fil_00000000000000000000000080", "brand-guide.pdf", "application/pdf", 1_284_116n, 30),
];

/** A list call that never answers: the page as it reads. */
const NEVER = () => new Promise<never>(() => {});

/** A list call the server fails. */
function down(): never {
  throw new ConnectError("the library service did not answer", Code.Unavailable);
}

/** The data a Library scene's server answers with. */
interface LibraryData {
  /** Every list empty. */
  readonly empty?: boolean;
  /** A member, refused every create and delete but a File's upload. */
  readonly member?: boolean;
  /** Every read fails. */
  readonly failed?: boolean;
  /** Every list read stays in flight. */
  readonly loading?: boolean;
  /** A plugin of the uploaded one's name the organization already holds (another version); none when absent. */
  readonly installedPlugin?: Plugin;
  /** How a skill's name check answers an upload: never, or failing; else no skill has the name. */
  readonly skillCheck?: "checking" | "fails";
  /** The organization's agents, in place of the gallery's five; the list and the Library's count both read them. */
  readonly agents?: readonly Agent[];
  /** Agents come 20 a page, by the server's token; with `pageTwoFails`, the second page's read fails. */
  readonly paged?: boolean;
  readonly pageTwoFails?: boolean;
  /** Deleting an agent is refused: the agents named here hand work to it. */
  readonly stillListedBy?: readonly Agent[];
  /** The server never says whether this person may do anything. */
  readonly checking?: boolean;
  /** What reading an agent by its name answers: these agents first (`hidden`: none, as for one the viewer can't see). */
  readonly readable?: readonly Agent[] | "hidden";
  /** The drawing's skills and plugins in place of the gallery's (the Skills list's own record); `one` keeps only its last skill. */
  readonly drawnSkills?: "all" | "one";
}

/** A page of the agents list holds this many. */
const PAGE_SIZE = 20;

/** 24 agents, newest first: the gallery's five and 19 more, so a second page holds four. */
const MANY_AGENTS: readonly Agent[] = [
  ...AGENTS,
  ...Array.from({ length: 19 }, (_, index) =>
    made(
      samples.agent({
        id: `agt_000000000000000000000001${String(index).padStart(2, "0")}`,
        name: `Close checklist ${index + 1}`,
        slug: `close-checklist-${index + 1}`,
        org: ORG_ID,
        description: "Walks one entity's month-end close checklist and says what's left.",
      }),
      { by: "Katherine Johnson", ago: (61 + index) * DAY_MS },
    ),
  ),
];

/** The two agents that hand work to the variance reporter, when its delete is refused. */
const LISTING_AGENTS: readonly Agent[] = [
  samples.agent({ id: "agt_00000000000000000000000081", name: "Month-end close", slug: "month-end-close", org: ORG_ID, description: "Runs the month-end close and hands the variance report to the reporter." }),
  samples.agent({ id: "agt_00000000000000000000000082", name: "Board pack", slug: "board-pack", org: ORG_ID, description: "Assembles the board pack from each team's reports." }),
];

/** The calls the Library's pages make, answered from `data`. */
function libraryRoutes(data: LibraryData) {
  const list = <T,>(entries: readonly T[]) => (data.failed ? down : data.loading ? NEVER : () => ({ entries: data.empty ? [] : [...entries], nextPageToken: "" }));
  const agents = data.agents ?? AGENTS;
  const skills = data.drawnSkills === "all" ? DRAWN_SKILLS : data.drawnSkills === "one" ? DRAWN_SKILLS.slice(-1) : SKILLS;
  const plugins = data.drawnSkills !== undefined ? DRAWN_PLUGINS : PLUGINS;
  const counts: Record<string, number> = data.empty
    ? {}
    : { [ApiResourceKind[ApiResourceKind.agent]]: agents.length, [ApiResourceKind[ApiResourceKind.skill]]: skills.length, [ApiResourceKind[ApiResourceKind.plugin]]: plugins.length };
  return (router: ConnectRouter) => {
    router.service(OrganizationQueryController, { listMine: () => samples.organizationList([ORGANIZATION]), get: () => ORGANIZATION });
    router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
    router.service(GrantQueryController, {
      checkMyPermission: data.checking ? NEVER : (input) => ({ isAuthorized: !data.member || input.relation === "can_create_file" || input.relation === "can_view" }),
    });
    router.service(PlatformQueryController, { getServerInfo: () => ({}) });
    router.service(AgentQueryController, {
      list: data.paged
        ? (input) => {
            if (input.pageToken === "") return { entries: agents.slice(0, PAGE_SIZE), nextPageToken: "page-2" };
            if (data.pageTwoFails) down();
            return { entries: agents.slice(PAGE_SIZE), nextPageToken: "" };
          }
        : list(agents),
      // Who names a skill: the drawing's three for chart-of-accounts, none for the rest.
      listBySkill: (input) => ({ entries: CHART_USERS.filter((agent) => agent.spec?.skillRefs.some((ref) => ref.id === input.skillId)), nextPageToken: "" }),
      getByReference: (input) => {
        const readable = data.readable === "hidden" ? [] : [...(data.readable ?? []), ...agents, ...(data.stillListedBy ?? [])];
        const found = readable.find((agent) => agent.metadata?.slug === input.slug);
        if (found === undefined) throw new ConnectError(`no agent ${input.slug}`, Code.NotFound);
        return found;
      },
    });
    if (data.stillListedBy !== undefined) {
      const listers = data.stillListedBy;
      router.service(AgentCommandController, {
        delete: (input) => {
          const target = agents.find((agent) => agent.metadata?.id === input.value);
          throw new ConnectError(
            `agent '${target?.metadata?.slug ?? ""}' is still used by ${listers.map((agent) => `agent '${agent.metadata?.slug ?? ""}'`).join(", ")}; remove it from their subagents first`,
            Code.FailedPrecondition,
            undefined,
            [
              {
                desc: ErrorInfoSchema,
                value: { reason: "STILL_LISTED", domain: "stigmer.ai", metadata: { listed_by: listers.map((agent) => `${ORG_SLUG}/${agent.metadata?.slug ?? ""}`).join(",") } },
              },
            ],
          );
        },
      });
    }
    router.service(SkillQueryController, {
      list: list(skills),
      // An upload's name check: no skill of acme has the dropped package's name.
      getByReference: (input) => {
        if (data.skillCheck === "checking") return new Promise<never>(() => {});
        if (data.skillCheck === "fails") throw new ConnectError("the skill service did not answer", Code.Unavailable);
        throw new ConnectError(`skill ${input.slug} not found`, Code.NotFound);
      },
    });
    router.service(PluginQueryController, {
      // The Skills list's plugins stay installed while it has no skill of its own, or its read fails or loads, as drawn.
      list: data.drawnSkills !== undefined ? () => ({ entries: [...plugins], nextPageToken: "" }) : list(plugins),
      getByReference: (input) => {
        if (data.installedPlugin !== undefined && data.installedPlugin.metadata?.slug === input.slug) return data.installedPlugin;
        throw new ConnectError(`no plugin ${input.slug}`, Code.NotFound);
      },
    });
    router.service(RoutineQueryController, { list: list(routines()) });
    router.service(EnvironmentQueryController, { list: list([DATA_SCIENCE]) });
    router.service(FileQueryController, { list: list(FILES) });
    router.service(SearchService, {
      // A count is a one-row search for one kind; a typed agents search answers from the scene's agents, and any other matches nothing.
      search: data.failed
        ? down
        : (input) =>
            input.query
              ? { entries: input.kinds.includes(ApiResourceKind.agent) ? searchAgents(agents, input.query) : [], countsByKind: {} }
              : { entries: [], countsByKind: counts },
    });
  };
}

/** A press the overview's cards and Add menu make go nowhere: the gallery has no routes. */
const stay = () => {};
/** Links drawn as plain anchors that go nowhere. */
const stayLink = ({ href, className, children }: { readonly href: string; readonly className: string; readonly children: ReactNode }) => (
  <a href={href} className={className} onClick={(event) => event.preventDefault()}>
    {children}
  </a>
);

/** One Library list page in the console's frame. */
function ListPage({ kind }: { readonly kind: LibraryKind }): ReactElement {
  const props = { onOpen: stay, renderLink: stayLink };
  const section = {
    agents: <LibraryAgentsSection {...props} onStartSession={stay} />,
    skills: <LibrarySkillsSection {...props} />,
    plugins: <LibraryPluginsSection {...props} />,
    routines: <LibraryRoutinesSection {...props} />,
    environments: <LibraryEnvironmentsSection {...props} />,
    files: <LibraryFilesSection {...props} />,
  }[kind];
  return <PageFrame width="wide">{section}</PageFrame>;
}

/** A Library list in one state. */
export function libraryListScene(kind: LibraryKind, state: LibraryListState): Drawing {
  return {
    inOrganization: true,
    routes: libraryRoutes({
      empty: state === "empty" || state === "empty-member",
      member: state === "empty-member" || state === "member",
      failed: state === "failed",
      loading: state === "loading",
      paged: state === "many" || state === "page-two-fails",
      pageTwoFails: state === "page-two-fails",
      agents: state === "many" || state === "page-two-fails" ? MANY_AGENTS : undefined,
      stillListedBy: state === "still-listed" ? LISTING_AGENTS : undefined,
      drawnSkills: kind !== "skills" ? undefined : state === "one" ? "one" : "all",
    }),
    uncounted: state === "loading" ? ["list"] : undefined,
    render: () => <ListPage kind={kind} />,
  };
}

/**
 * The Agents list as a self-hosting reader finds it after the page's first
 * run: their one Agent, `my-first-agent`, made a minute ago by the signed-in
 * person, in an organization that holds nothing else yet.
 */
export function libraryFirstAgentScene(): Drawing {
  return {
    inOrganization: true,
    routes: libraryRoutes({ agents: [made(MY_FIRST_AGENT, { by: "Ada Lovelace", ago: 60_000 })] }),
    render: () => <ListPage kind="agents" />,
  };
}

/** The Library's landing: for an owner, for a member, or with its counts failed. */
export function libraryLandingScene(state: "owner" | "member" | "failed"): Drawing {
  return {
    inOrganization: true,
    routes: libraryRoutes({ member: state === "member", failed: state === "failed" }),
    render: () => (
      <PageFrame width="wide">
        <LibraryOverview onNavigate={stay} />
      </PageFrame>
    ),
  };
}

/** The agent that has the name Ledger reviewer when New agent asks for it: the ledger agent, made three days ago by Ada. */
const LEDGER_HOLDER = create(AgentSchema, {
  metadata: LEDGER_AGENT.metadata,
  spec: LEDGER_AGENT.spec,
  status: { audit: { specAudit: { createdBy: { id: "ia-ada", displayName: "Ada Lovelace" }, createdAt: timestampFromDate(sampleDate(-3 * DAY_MS)) } } },
});

/**
 * How New agent's Create is answered: not at all (still creating), refused,
 * no answer, or refused because the name is taken, by an agent the viewer
 * can see (`taken`) or one they can't (`taken-hidden`).
 */
export type AgentCreate = "creating" | "refused" | "no-answer" | "taken" | "taken-hidden";

/** Who opens New agent: someone who may create, a member who may not, or anyone while the server is asked. */
export type AgentNewViewer = "creator" | "member" | "checking";

/** The console's New agent page, the kit's, as the Library frames it; with `answer`, its Create agent answered so. */
export function agentNewScene(viewer: AgentNewViewer = "creator", answer?: AgentCreate): Drawing {
  const library = libraryRoutes({
    member: viewer === "member",
    checking: viewer === "checking",
    readable: answer === "taken-hidden" ? "hidden" : answer === "taken" ? [LEDGER_HOLDER] : undefined,
  });
  return {
    inOrganization: true,
    uncounted: answer === "creating" ? ["create"] : viewer === "checking" ? ["checkMyPermission"] : undefined,
    routes: (router) => {
      library(router);
      router.service(AgentCommandController, {
        create: (input) => {
          if (answer === "creating") return new Promise<never>(() => {});
          if (answer === "taken" || answer === "taken-hidden") throw nameTakenRefusal("Agent", input.metadata?.slug ?? "", "agt_00000000000000000000000001");
          if (answer === "no-answer") throw new ConnectError("the agent service did not answer", Code.Unavailable);
          // The organization stopped letting this person create agents while the page was open.
          throw new ConnectError("unauthorized to create agent in this organization", Code.PermissionDenied);
        },
      });
    },
    render: () => (
      <PageFrame width="wide">
        <NewAgentPage
          org={ORG_ID}
          agentHref={({ slug }) => `/library/agents/${ORG_SLUG}/${slug}`}
          listHref="/library/agents"
          renderLink={stayLink}
          onComplete={stay}
          onCancel={stay}
        />
      </PageFrame>
    ),
  };
}

/** The console's Upload skill page at its first step; for a member, told who uploads. */
export function skillUploadScene(member = false, skillCheck?: LibraryData["skillCheck"]): Drawing {
  return {
    inOrganization: true,
    routes: libraryRoutes({ member, skillCheck }),
    render: () => (
      <PageFrame width="wide">
        <PageHeader
          className="stg:mb-6"
          headingLevel={1}
          title="Upload skill"
          description="A skill package is a folder with a SKILL.md. Uploading it makes a new skill, or a new version of one your organization has; an agent uses it once the agent names it."
        />
        <div style={{ maxWidth: 768 }}>
          {member ? <SkillCreationDenied org={ORG_SLUG} /> : <SkillUploader org={ORG_SLUG} onComplete={stay} onCancel={stay} />}
        </div>
      </PageFrame>
    ),
  };
}

/** The console's Upload plugin page at its first step; with `installedPlugin`, the organization already holds a version of the one dropped. */
export function pluginUploadScene(installedPlugin?: Plugin): Drawing {
  return {
    inOrganization: true,
    routes: libraryRoutes({ installedPlugin }),
    render: () => (
      <PageFrame width="wide">
        <PageHeader
          className="stg:mb-6"
          headingLevel={1}
          title="Upload a plugin"
          description={
            <>
              A plugin folder from your computer, or a .zip of one, installed into {ORG_SLUG}. A Cursor, Claude Code, Codex or Agent
              Plugins folder installs unchanged.
            </>
          }
        />
        <PluginUploader org={ORG_SLUG} onComplete={stay} onCancel={stay} />
      </PageFrame>
    ),
  };
}
