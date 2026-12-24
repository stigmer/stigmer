// The agent's page, framed as the console's Library frames a detail page
// (a centred column), with the header acts the web console passes: Start
// session first, then the menu's Copy, Edit YAML, Export and Delete, each
// act that changes the agent declaring the relation it needs, as the web
// host declares them.
//
// Two people look at it: the agent's owner, and a person who may only read
// it. The server answers each one's self-checks (`can_edit`, `can_delete`,
// `can_view_access`) by who they are; the page offers each only the acts
// the server allows: the owner every act and the inline edits, the reader
// Start session, the copies and the exports, on a read-only page.
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { ChannelQueryController } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/query_pb";
import { EnvironmentQueryController } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/query_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { ScoreQueryController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/query_pb";
import { ScoringRuleQueryController } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/query_pb";
import { EvalRunQueryController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/query_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import type { Environment } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import type { AgentQualityReport } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import type { ScoringRule } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import { PlatformQueryController } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { Computer, Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { PrincipalAccessSchema, type PrincipalAccess } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { clone, create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import {
  ListAgentVersionsResponseSchema,
  type AgentVersionEntry,
  type ListAgentVersionsResponse,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { RoutineQueryController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/query_pb";
import type { Vault } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { AgentDetailView, type DetailAction } from "@stigmer/react-sdk";
import { samples } from "@stigmer/react-sdk/test";
import { ANTHROPIC_ONLY } from "./models.tsx";
import {
  ACCOUNT,
  LEDGER_AGENT,
  LEDGER_AGENT_VERSIONS,
  LEDGER_FLAGGED_TITLES,
  LEDGER_UNTITLED_REQUEST,
  ORGANIZATION,
} from "../fixtures.ts";
import { SessionQueryController } from "@stigmer/apis/ai/stigmer/agentic/session/v1/query_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { RunQueryController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/query_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { Drawing } from "./drawing.ts";

/** The sub-agent the ledger agent hands receipts to. */
const RECEIPT_MATCHER = samples.agent({
  id: "agt_00000000000000000000000043",
  name: "Receipt matcher",
  slug: "receipt-matcher",
  org: ORGANIZATION.metadata?.id,
  description: "Matches each card transaction to its receipt and flags the ones with none.",
});

/** Who is looking: the agent's owner, or a person the organization lets read it. */
export type AgentViewer = "owner" | "reader";

function inert(): void {}

/** The acts the web console's agent page passes to the view, in its order. */
export const START_SESSION: DetailAction = { id: "start-session", label: "Start session", onAction: inert };
export const MENU: readonly DetailAction[] = [
  { id: "copy-id", label: "Copy ID", group: "clipboard", onAction: inert },
  { id: "copy-slug", label: "Copy slug", group: "clipboard", onAction: inert },
  { id: "edit-yaml", label: "Edit YAML", group: "export", requires: "can_edit", onAction: inert },
  { id: "export-yaml", label: "Export YAML", group: "export", onAction: inert },
  { id: "export-json", label: "Export JSON", group: "export", onAction: inert },
  { id: "download-yaml", label: "Download YAML", group: "export", onAction: inert },
  { id: "delete", label: "Delete", variant: "destructive", group: "danger", requires: "can_delete", onAction: inert },
];

/** One principal and its direct role on the agent. */
function access(id: string, name: string, kind: string, role: string): PrincipalAccess {
  return create(PrincipalAccessSchema, { principal: { kind, id, name }, roles: [{ role: { code: role, name: role } }] });
}

/** Who may use the ledger agent, as its Manage access dialog lists them: Ada, who owns it, and the finance team. */
const AGENT_ACCESS: readonly PrincipalAccess[] = [
  access(ACCOUNT.metadata?.id ?? "", ACCOUNT.metadata?.name ?? "", "identity_account", "owner"),
  access("team_finance", "Finance", "team", "viewer"),
];

/** What the Quality tab reads: the month's report, the flagged runs, and the AI grading rule (none: grading is off). */
export interface AgentQuality {
  readonly report: AgentQualityReport;
  readonly flagged: readonly Score[];
  readonly scoringRule?: ScoringRule;
}

/** The agent a page shows, its versions, its channels and the vaults they bind: the ledger agent's, with none, unless a scene names others. */
export interface AgentPage {
  readonly agent?: Agent;
  readonly versions?: ListAgentVersionsResponse;
  readonly channels?: readonly Channel[];
  /** The routines that run it (Where it runs); none unless set. */
  readonly routines?: readonly Routine[];
  /** The agents that list it as a subagent (Where it runs), each answered to its own organization's read; none unless set. */
  readonly listers?: readonly Agent[];
  /** How the read of `listers` answers when it doesn't: held open, or refused by a server that didn't answer. */
  readonly listersRead?: "hangs" | "fails";
  readonly vaults?: readonly Vault[];
  /** What its Quality tab reads; unanswered unless a scene opens that tab. */
  readonly quality?: AgentQuality;
  /** What its Evals tab reads beyond the agent; unanswered unless a scene opens that tab. */
  readonly evals?: AgentEvals;
  /** Whether its server takes a new visibility, the page then reading the agent at it; unanswered unless a scene sets one. */
  readonly takesVisibility?: boolean;
  /** What the overview reads one by one beyond the agent: its plugins, skills, subagents and environments, and the viewer's My vault. */
  readonly parts?: AgentPartReads;
  /** How a save answers; saved unless a scene says otherwise. */
  readonly save?: AgentSave;
  /** The page's version reads beyond one page of history; `versions` alone answers every page unless set. */
  readonly versionReads?: AgentVersionReads;
  /** Whether the viewer holds a permission; every one an owner's, none a reader's, unless set. */
  readonly may?: (relation: string) => boolean;
  /** The viewer's organizations, the first active; the scene's organization alone unless set. */
  readonly orgs?: readonly Organization[];
}

/**
 * The version reads a Versions scene answers: the history page by page (a
 * page that fails, or never answers), one version by its hash (a subagent's
 * pin, named by its number), and Tag it.
 */
export interface AgentVersionReads {
  readonly list?: (pageToken: string) => ListAgentVersionsResponse | Promise<ListAgentVersionsResponse>;
  readonly get?: (versionHash: string) => AgentVersionEntry;
  readonly tag?: (versionHash: string, tag: string) => Agent;
}

/**
 * The reads behind an agent's anatomy. A plugin, skill or subagent not
 * listed here, or named in `hidden`, answers not found, as the server does
 * for one the viewer may not see; `myVault` unset answers that the viewer
 * has none yet; `toolsRefusal` is what Check tools answers, every server's
 * tools listed when unset.
 */
export interface AgentPartReads {
  readonly plugins?: readonly Plugin[];
  readonly skills?: readonly Skill[];
  readonly subagents?: readonly Agent[];
  readonly hidden?: readonly string[];
  readonly environments?: readonly Environment[];
  readonly myVault?: Vault;
  readonly toolsRefusal?: ConnectError;
  /** What the editors' pickers list: the organization's skills, plugins and agents. */
  readonly orgSkills?: readonly Skill[];
  readonly orgPlugins?: readonly Plugin[];
  readonly orgAgents?: readonly Agent[];
  /** Every list an editor reads fails, as a server that doesn't answer. */
  readonly listsDown?: boolean;
}

/**
 * How the agent's save answers: saved (the default), still in flight,
 * refused because someone saved first (the page then reads `theirs`), or
 * refused because writes kept landing while it was written.
 */
export type AgentSave =
  | { readonly kind: "saves" }
  | { readonly kind: "hangs" }
  | { readonly kind: "stale"; readonly theirs: Agent; readonly theirHistory?: ListAgentVersionsResponse }
  | { readonly kind: "conflict" };

/** A save refused with `reason`, as the server says it. */
function refusedSave(reason: string, message: string): ConnectError {
  return new ConnectError(message, Code.Aborted, undefined, [{ desc: ErrorInfoSchema, value: { domain: "stigmer.ai", reason } }]);
}

/** What a list read answers: the entries, or the server not answering. */
function listOf<T>(entries: readonly T[] | undefined, down: boolean | undefined) {
  if (down) throw new ConnectError("the store did not answer", Code.Unavailable);
  return { entries: [...(entries ?? [])], nextPageToken: "" };
}

/** The one of `resources` with `slug`, or the server's not found. */
function bySlug<T extends { readonly metadata?: { readonly slug: string } }>(resources: readonly T[], slug: string, hidden: readonly string[], kind: string): T {
  const found = hidden.includes(slug) ? undefined : resources.find((resource) => resource.metadata?.slug === slug);
  if (found === undefined) throw new ConnectError(`${kind} ${slug} not found`, Code.NotFound);
  return found;
}

/** What the Evals tab's Run evals form offers: the agent's own evals (`null` when it has none) and the organization's plugins; and the agent's eval runs, none unless a scene names them. */
export interface AgentEvals {
  readonly evals: Eval | null;
  readonly plugins: readonly Plugin[];
  readonly evalRuns?: readonly EvalRun[];
}

/** The calls the agent's page makes, answered for `viewer`. */
export function agentRoutes(viewer: AgentViewer, { agent = LEDGER_AGENT, versions = LEDGER_AGENT_VERSIONS, channels = [], routines = [], listers = [], listersRead, vaults = [], quality, evals, takesVisibility = false, parts, save = { kind: "saves" }, versionReads, may, orgs }: AgentPage = {}) {
  return (router: ConnectRouter) => {
    let current = agent;
    let history = versions;
    const memberOf = orgs ?? [ORGANIZATION];
    router.service(OrganizationQueryController, {
      listMine: () => samples.organizationList([...memberOf]),
      get: (input) => memberOf.find((org) => org.metadata?.id === input.value) ?? ORGANIZATION,
    });
    router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
    router.service(GrantQueryController, {
      checkMyPermission: (input) => ({ isAuthorized: may !== undefined ? may(input.relation) : viewer === "owner" }),
      listResourceAccessByPrincipal: () => ({ entries: [...AGENT_ACCESS] }),
    });
    const hidden = parts?.hidden ?? [];
    router.service(AgentQueryController, {
      getByReference: (input) => {
        if (hidden.includes(input.slug)) throw new ConnectError(`agent ${input.slug} not found`, Code.NotFound);
        const listed = parts?.subagents?.find((candidate) => candidate.metadata?.slug === input.slug);
        if (listed !== undefined) return listed;
        return input.slug === RECEIPT_MATCHER.metadata?.slug ? RECEIPT_MATCHER : current;
      },
      get: () => current,
      listVersions: (input) => (versionReads?.list !== undefined && history === versions ? versionReads.list(input.pageToken) : history),
      getVersion: (input) => {
        if (versionReads?.get === undefined) throw new ConnectError("version reads are not served here", Code.NotFound);
        return versionReads.get(input.versionHash);
      },
      list: () => listOf(parts?.orgAgents, parts?.listsDown),
      // The listers of the organization asked about, as the server scans only that one's agents.
      listBySubagent: (input) => {
        if (listersRead === "hangs") return new Promise<never>(() => undefined);
        if (listersRead === "fails") throw new ConnectError("the agent store did not answer", Code.Unavailable);
        return { entries: listers.filter((lister) => lister.metadata?.org === input.org), nextPageToken: "" };
      },
    });
    router.service(RoutineQueryController, { listByAgent: () => ({ entries: [...routines], nextPageToken: "" }) });
    router.service(SkillQueryController, {
      getByReference: (input) => {
        // A scene that names no skills answers as a server without the read, as before the pickers listed any.
        if (parts?.skills === undefined) throw new ConnectError("skill reads are not served here", Code.Unimplemented);
        return bySlug(parts.skills, input.slug, hidden, "skill");
      },
      list: () => listOf(parts?.orgSkills, parts?.listsDown),
    });
    router.service(AgentCommandController, {
      update: (input) => {
        if (save.kind === "hangs") return new Promise<never>(() => undefined);
        if (save.kind === "stale") {
          current = save.theirs;
          if (save.theirHistory !== undefined) history = save.theirHistory;
          throw refusedSave("ETAG_MISMATCH", "the agent changed since it was read");
        }
        if (save.kind === "conflict") throw refusedSave("WRITE_CONFLICT", "another write landed while this one was saved");
        if (input.resource === undefined) throw new ConnectError("no agent to save", Code.InvalidArgument);
        current = masked(current, input.resource, input.updateMask?.paths ?? []);
        // As the server stamps a save: a new definition, updated now.
        if (current.status !== undefined) current.status.versionHash = "c95e2b18";
        const audit = current.status?.audit?.specAudit;
        if (audit !== undefined) audit.updatedAt = timestampNow();
        // A save makes a new version on top, carrying its note, as the server's history does.
        history = create(ListAgentVersionsResponseSchema, {
          entries: [
            { versionHash: "c95e2b18", appliedAt: timestampNow(), isCurrent: true, message: input.resource.metadata?.version?.message ?? "" },
            ...history.entries.map((entry) => ({ ...entry, isCurrent: false })),
          ],
        });
        return current;
      },
      ...(takesVisibility
        ? {
            updateVisibility: (input) => {
              const next = clone(AgentSchema, current);
              if (next.metadata !== undefined) next.metadata.visibility = input.visibility;
              current = next;
              return next;
            },
          }
        : {}),
      tagVersion: (input) => {
        if (versionReads?.tag === undefined) throw new ConnectError("tagging is not served here", Code.Unimplemented);
        return versionReads.tag(input.versionHash, input.tag);
      },
      listServerTools: (input) => {
        if (parts?.toolsRefusal !== undefined) throw parts.toolsRefusal;
        return { tools: [{ name: `list_${input.server}_entries`, description: `Lists ${input.server}'s entries.` }] };
      },
    });
    router.service(EnvironmentQueryController, { list: () => listOf(parts?.environments, parts?.listsDown) });
    router.service(ChannelQueryController, {
      listByAgent: () => ({ entries: [...channels] }),
      list: () => ({ entries: [...channels] }),
    });
    router.service(PlatformQueryController, { getServerInfo: () => ({}), getModelReadiness: () => ANTHROPIC_ONLY });
    router.service(VaultQueryController, {
      list: () => ({ entries: [...vaults] }),
      getByReference: (input) => {
        const vault = vaults.find((candidate) => candidate.metadata?.slug === input.slug);
        if (vault === undefined) throw new ConnectError(`no vault ${input.slug}`, Code.NotFound);
        return vault;
      },
      getMine: () => {
        if (parts?.myVault !== undefined) return parts.myVault;
        throw new ConnectError("no My vault yet", Code.NotFound);
      },
    });
    if (quality !== undefined) {
      router.service(ScoreQueryController, {
        getAgentQualityReport: () => quality.report,
        listFlaggedByAgent: () => ({ entries: [...quality.flagged], nextPageToken: "" }),
      });
      router.service(ScoringRuleQueryController, {
        getByAgent: () => {
          if (quality.scoringRule === undefined) throw new ConnectError("the agent has no scoring rule: AI grading is off", Code.NotFound);
          return quality.scoringRule;
        },
      });
      router.service(EvalRunQueryController, { listByAgent: () => ({ entries: [...(evals?.evalRuns ?? [])], nextPageToken: "" }) });
      // A flagged row names its conversation, else its request's first words.
      router.service(SessionQueryController, {
        get: (input) => create(SessionSchema, { metadata: { id: input.value }, spec: { subject: LEDGER_FLAGGED_TITLES[input.value] ?? "" } }),
      });
      router.service(RunQueryController, {
        get: (input) => create(RunSchema, { metadata: { id: input.value }, spec: { message: LEDGER_UNTITLED_REQUEST } }),
      });
    }
    if (evals === undefined) {
      router.service(PluginQueryController, {
        getByReference: (input) => {
          if (parts?.plugins === undefined) throw new ConnectError("plugin reads are not served here", Code.Unimplemented);
          return bySlug(parts.plugins, input.slug, hidden, "plugin");
        },
        list: () => listOf(parts?.orgPlugins, parts?.listsDown),
      });
    }
    if (evals !== undefined) {
      router.service(EvalQueryController, {
        getByAgent: () => {
          // As the server refuses it: the reason tells an agent with no evals from one that is gone.
          if (evals.evals === null) {
            throw new ConnectError("the agent has no evals yet", Code.NotFound, undefined, [
              { desc: ErrorInfoSchema, value: { domain: "stigmer.ai", reason: "AGENT_HAS_NO_EVALS" } },
            ]);
          }
          return evals.evals;
        },
      });
      router.service(PluginQueryController, {
        list: () => ({ entries: [...evals.plugins], nextPageToken: "" }),
        getByReference: (input) => bySlug(parts?.plugins ?? [], input.slug, hidden, "plugin"),
      });
      if (quality === undefined) {
        const evalRuns = evals.evalRuns ?? [];
        router.service(EvalRunQueryController, {
          listByAgent: () => ({ entries: [...evalRuns], nextPageToken: "" }),
          get: (input) => {
            const evalRun = evalRuns.find((candidate) => candidate.metadata?.id === input.value);
            if (evalRun === undefined) throw new ConnectError(`no eval run ${input.value}`, Code.NotFound);
            return evalRun;
          },
        });
      }
    }
  };
}

/**
 * `stored` with the fields `paths` names (proto field names, as an update's
 * mask writes them) taken from `sent`, as the server applies an update: the
 * kit sends only what it changed, so the rest of the agent stays as it was.
 */
function masked(stored: Agent, sent: Agent, paths: readonly string[]): Agent {
  const next = clone(AgentSchema, stored);
  const camel = (name: string) => name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
  for (const path of paths) {
    const keys = path.split(".").map(camel);
    const leaf = keys.pop();
    if (leaf === undefined) continue;
    let from: Record<string, unknown> = sent as unknown as Record<string, unknown>;
    let to: Record<string, unknown> = next as unknown as Record<string, unknown>;
    for (const key of keys) {
      from = (from[key] ?? {}) as Record<string, unknown>;
      to = to[key] as Record<string, unknown>;
    }
    to[leaf] = from[leaf];
  }
  return next;
}

/** The ledger agent's page, as `viewer` sees it in the console, its server answering `page` beyond the agent. */
export function agentProfileScene(viewer: AgentViewer, page: AgentPage = {}): Drawing {
  const org = ORGANIZATION.metadata?.slug ?? "";
  const slug = LEDGER_AGENT.metadata?.slug ?? "";
  return {
    inOrganization: true,
    routes: agentRoutes(viewer, page),
    // A save held open has no answer to wait for; the picture is its "Saving…".
    ...(page.save?.kind === "hangs" ? { uncounted: ["update"] } : {}),
    render: () => (
      <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.5rem" }}>
        <AgentDetailView headingLevel={1} org={org} slug={slug} editable primaryAction={START_SESSION} actions={MENU} />
      </div>
    ),
  };
}

/**
 * The ledger agent's page with instructions far longer than the Overview
 * shows: they stop at their height with a fade into the card and "Show more"
 * under them, for its owner (the editable field) and for a person who may
 * only read it (the reader's view), never running into the card's border.
 */
export function agentLongInstructionsScene(viewer: AgentViewer): Drawing {
  const agent = clone(AgentSchema, LEDGER_AGENT);
  agent.spec!.instructions = LONG_INSTRUCTIONS;
  return agentProfileScene(viewer, { agent });
}

/** Thirty numbered rules, some long enough to wrap: more than any bound shows. */
const LONG_INSTRUCTIONS = Array.from({ length: 30 }, (_, i) =>
  i % 3 === 0
    ? `${i + 1}. Before you post an adjustment, read the ledger line it changes and the invoice it came from, and say in one sentence why the two disagree.`
    : `${i + 1}. Round each invoice's total once, never its lines.`,
).join("\n");

/**
 * The ledger agent's page with its computer off, as its owner sees it: the
 * Computer switch off with what that means, the Environment section saying
 * it doesn't apply, and no subagent (one with a computer couldn't be
 * listed). `refused` is the owner turning the computer off on an agent
 * whose save the server refuses: the switch springs back on, the server's
 * sentence under it. `reread` is the same switch saved, then the page's read
 * of the saved agent failing: the page keeps the agent it held and says so
 * under its header.
 */
export function agentComputerScene(state: "off" | "refused" | "reread"): Drawing {
  const agent = clone(AgentSchema, LEDGER_AGENT);
  agent.spec!.subagents = [];
  agent.spec!.harness = Harness.STIGMER;
  agent.spec!.computer = state === "off" ? Computer.NONE : Computer.REQUIRED;
  const org = ORGANIZATION.metadata?.slug ?? "";
  const slug = LEDGER_AGENT.metadata?.slug ?? "";
  const routes = agentRoutes("owner", { agent });
  return {
    inOrganization: true,
    routes: (router) => {
      routes(router);
      if (state === "reread") {
        let reads = 0;
        router.service(AgentQueryController, {
          getByReference: () => {
            reads += 1;
            if (reads > 1) throw new ConnectError("the agent store did not answer", Code.Unavailable);
            return agent;
          },
          get: () => agent,
          listVersions: () => LEDGER_AGENT_VERSIONS,
        });
        router.service(AgentCommandController, {
          update: (input) => {
            if (input.resource === undefined) throw new ConnectError("no agent to save", Code.InvalidArgument);
            return input.resource;
          },
        });
        return;
      }
      router.service(AgentCommandController, {
        update: () => {
          throw new ConnectError(
            "this agent has no computer, so it can't use plugin 'code-style', which runs hooks; remove the plugin, or give the agent a computer",
            Code.FailedPrecondition,
          );
        },
      });
    },
    render: () => (
      <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.5rem" }}>
        <AgentDetailView headingLevel={1} org={org} slug={slug} editable primaryAction={START_SESSION} actions={MENU} />
      </div>
    ),
  };
}
