// The agent page's Where it runs tab, on the approved drawing's world: the
// ledger reviewer at version 8, with `stable` on version 7 (the Versions
// scenes' own world, so the two tabs name one version alike), and the
// places that start it: the "Month-end questions" chat link, following the
// current version; Slack #finance, following `stable`; the "Month-end
// check" routine, Ada's, following the current version; Grace's "Nightly
// sweep", held on version 5, which a reader can't see; and Grace's
// "Month-end close", which lists the reviewer as a subagent saved with
// version 6.
//
// Three people look at it: Ada, an admin who may edit the agent; a
// colleague who may only read it; and someone at Globex, an organization
// the agent is shared with, whose own "Globex controller" lists it. A
// channel or routine lives in the agent's own organization, so the guest
// is shown none (the server refuses another organization's), and their
// rooms say whose they are.
//
// The acts in the catalogue open each room and dialog as the page's reader
// does: Change version on a channel or a routine, Update on the listing
// agent, Delete, New routine; and one save, Slack moved to the current
// version, which the fake server keeps.
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { clone, create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { AgentSchema, type Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ChannelSchema, type Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { ChannelCommandController } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/command_pb";
import { ChannelQueryController } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/query_pb";
import { ChannelAudience } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/spec_pb";
import { ChannelInstallState } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/status_pb";
import { RoutineSchema, type Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { RoutineQueryController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/query_pb";
import { ChannelAppQueryController } from "@stigmer/apis/ai/stigmer/agentic/channelapp/v1/query_pb";
import { EnvironmentQueryController } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/query_pb";
import { FileQueryController } from "@stigmer/apis/ai/stigmer/agentic/file/v1/query_pb";
import { AgentVersionEntrySchema, ListAgentVersionsResponseSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { AgentDetailView } from "@stigmer/react-sdk";
import { ACCOUNT, ORGANIZATION } from "../fixtures.ts";
import { agentRoutes, MENU, START_SESSION, type AgentPage } from "./agent.tsx";
import { LOADED_READS } from "./agent-anatomy.tsx";
import { GUEST_ORG, hashOf, RECEIPT_MATCHER_V2, worldOf, type World } from "./agent-versions.tsx";
import type { Drawing } from "./drawing.ts";

/** The states the drawing draws on its own world; the dialogs are the catalogue's acts on `main`. */
export type WhereState = "main" | "none" | "many" | "notag" | "loading" | "failch" | "failrt" | "failag" | "oss";

/** Who is looking: Ada, who may edit it; a colleague who may only read it; someone at Globex. */
export type WhereViewer = "editor" | "reader" | "guest";

const ORG_ID = ORGANIZATION.metadata?.id ?? "";
const GUEST_ORG_ID = GUEST_ORG.metadata?.id ?? "";
const DAY_MS = 86_400_000;
/** The drawing's today, the samples' instant's day. */
const NOW = Date.UTC(2026, 6, 20, 11);

const PEOPLE = {
  ada: { id: "ia-ada", displayName: "Ada Lovelace", email: "ada@acme.example" },
  grace: { id: "ia-grace", displayName: "Grace Hopper", email: "grace@acme.example" },
  hedy: { id: "ia-hedy", displayName: "Hedy Lamarr", email: "hedy@globex.example" },
} as const;
type Person = (typeof PEOPLE)[keyof typeof PEOPLE];

/** The colleague who may only read the agent: no routine of theirs runs it. */
const READER_ACCOUNT = create(IdentityAccountSchema, {
  metadata: { id: "ia-alan", name: "Alan Turing", slug: "alan", org: ORG_ID },
  spec: { idpId: "auth0|alan", email: "alan@acme.example" },
});
const GUEST_ACCOUNT = create(IdentityAccountSchema, {
  metadata: { id: PEOPLE.hedy.id, name: PEOPLE.hedy.displayName, slug: "hedy", org: GUEST_ORG_ID },
  spec: { idpId: "auth0|hedy", email: PEOPLE.hedy.email },
});

const at = (day: string, time = "10:00") => timestampFromDate(new Date(`${day}T${time}:00.000Z`));
const daysAgo = (days: number) => new Date(NOW - days * DAY_MS).toISOString().slice(0, 10);
const audit = (by: Person, day: string) => ({ specAudit: { createdBy: by, createdAt: at(day), updatedBy: by, updatedAt: at(day) } });

/** What a place's reference names: the current version (""), a tag, or version N held. */
type Ref = "" | `v${number}` | (string & {});
const versionOf = (ref: Ref) => (/^v\d+$/.test(ref) ? hashOf(Number(ref.slice(1))) : ref);

function agentRefOf(agent: Agent, ref: Ref) {
  return { org: ORG_ID, kind: ApiResourceKind.agent, slug: agent.metadata?.slug ?? "", id: agent.metadata?.id ?? "", version: versionOf(ref) };
}

/** A chat link for the organization's members (on the open-source server, everyone signed in to it). */
function chatLink(agent: Agent, id: string, name: string, by: Person, ref: Ref, day: string): Channel {
  return create(ChannelSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Channel",
    metadata: { id, name, slug: id.replace(/_/g, "-"), org: ORG_ID, etag: "etag-1" },
    spec: { agentRef: agentRefOf(agent, ref), enabled: true, type: { case: "web", value: { audience: ChannelAudience.org } } },
    status: { installState: ChannelInstallState.installed, audit: audit(by, day) },
  });
}

/** A channel in a workspace through the platform's Stigmer app: Slack, or the business's WhatsApp number. */
function vendorChannel(agent: Agent, id: string, name: string, kind: "slack" | "whatsapp", by: Person, ref: Ref, day: string): Channel {
  const installedAt = at(day);
  return create(ChannelSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Channel",
    metadata: { id, name, slug: id.replace(/_/g, "-"), org: ORG_ID, etag: "etag-1" },
    spec: {
      agentRef: agentRefOf(agent, ref),
      enabled: true,
      type: kind === "slack" ? { case: "slack", value: {} } : { case: "whatsapp", value: { phoneNumberId: "105550134" } },
    },
    status: {
      installState: ChannelInstallState.installed,
      typeStatus:
        kind === "slack"
          ? { case: "slack", value: { teamId: "T07ACME0001", teamName: "Acme", botUserId: "U07STIGMER1", installedAt } }
          : { case: "whatsapp", value: { phoneNumberId: "105550134", displayPhoneNumber: "+1 415-555-0134", verifiedName: "Acme", installedAt } },
      audit: audit(by, day),
    },
  });
}

/** A routine of the agent's organization, on `cron` (UTC), with its next start. */
function routine(agent: Agent, id: string, name: string, by: Person, ref: Ref, day: string, cron: string, next: string, on = true): Routine {
  return create(RoutineSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Routine",
    metadata: { id, name, slug: id.replace(/_/g, "-"), org: ORG_ID, etag: "etag-1" },
    spec: { cron, timeZone: "UTC", enabled: on, agent: { agentRef: agentRefOf(agent, ref), message: `${name}: run it.` } },
    status: { ...(on ? { nextFireAt: timestampFromDate(new Date(next)) } : {}), audit: audit(by, day) },
  });
}

/** An agent that lists `agent` as a subagent, saved with version `pin`. */
function lister(agent: Agent, org: string, id: string, name: string, slug: string, by: Person, pin: number, day: string, description: string): Agent {
  return create(AgentSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Agent",
    metadata: { id, name, slug, org, etag: "etag-1" },
    spec: { description, subagents: [{ ...agentRefOf(agent, ""), version: hashOf(pin) }] },
    status: { audit: audit(by, day) },
  });
}

/** The places of one world: the channels, routines and listing agents the server holds. */
interface Places {
  readonly channels: readonly Channel[];
  readonly routines: readonly Routine[];
  /** Each organization's listing agents, the agent's own and Globex's. */
  readonly listers: readonly Agent[];
  /** The routines a person who may only read the agent can't see. */
  readonly hiddenFromReader: readonly string[];
}

const NOTHING: Places = { channels: [], routines: [], listers: [], hiddenFromReader: [] };

/** The drawing's five places (and Globex's agent), with the chat link naming `chatRef`. */
function placesOf(agent: Agent, chatRef: Ref, oss: boolean): Places {
  const sweep = routine(agent, "rtn_where_sweep", "Nightly sweep", PEOPLE.grace, "v5", "2026-06-14", "0 2 * * *", "2026-07-21T02:00:00.000Z");
  return {
    channels: [
      chatLink(agent, "chn_where_chat", "Month-end questions", PEOPLE.ada, chatRef, "2026-05-02"),
      ...(oss ? [] : [vendorChannel(agent, "chn_where_slack", "Slack #finance", "slack", PEOPLE.grace, "stable", "2026-06-03")]),
    ],
    routines: [routine(agent, "rtn_where_check", "Month-end check", PEOPLE.ada, "", "2026-04-28", "0 7 28 * *", "2026-07-28T07:00:00.000Z"), sweep],
    listers: [
      lister(agent, ORG_ID, "agt_where_close", "Month-end close", "month-end-close", PEOPLE.grace, 6, "2026-07-02", "Runs the close checklist and hands each ledger question to the ledger reviewer."),
      lister(agent, GUEST_ORG_ID, "agt_where_globex", "Globex controller", "globex-controller", PEOPLE.hedy, 7, "2026-07-10", "Globex's own close; hands ledger questions to Acme's ledger reviewer."),
    ],
    hiddenFromReader: [sweep.metadata?.id ?? ""],
  };
}

/** Twelve channels, thirty routines and three listing agents, on the twelve-version world (`stable` on 10). */
function manyPlacesOf(agent: Agent): Places {
  const chats = ["Month-end questions", "Audit questions", "AP help", "AR help", "Close desk", "Payroll questions", "Tax desk"];
  const slacks = ["#finance", "#ap", "#ar", "#controllers"];
  const ents = ["Acme US", "Acme UK", "Acme DE", "Acme IN", "Acme JP", "Acme BR", "Acme CA", "Acme AU", "Acme FR", "Acme MX"];
  const jobs: readonly (readonly [string, string, string])[] = [
    ["Daily cash check", "30 6 * * 1-5", "2026-07-21T06:30:00.000Z"],
    ["Weekly accruals", "0 8 * * 1", "2026-07-27T08:00:00.000Z"],
    ["Month-end check", "0 7 28 * *", "2026-07-28T07:00:00.000Z"],
  ];
  const channels = [
    ...chats.map((name, i) => chatLink(agent, `chn_many_c${i}`, name, i % 3 ? PEOPLE.ada : PEOPLE.grace, i === 5 ? "v11" : "", daysAgo(60 + i * 5))),
    ...slacks.map((name, i) => vendorChannel(agent, `chn_many_s${i}`, `Slack ${name}`, "slack", PEOPLE.grace, i < 2 ? "stable" : "", daysAgo(40 + i * 3))),
    vendorChannel(agent, "chn_many_w0", "WhatsApp +1 415 555 0134", "whatsapp", PEOPLE.ada, "v11", daysAgo(20)),
  ];
  const routines = jobs.flatMap(([job, cron, next], j) =>
    ents.map((ent, i) => {
      const k = j * 10 + i;
      const ref: Ref = k % 10 === 3 ? "stable" : k % 10 === 7 && j < 2 ? "v9" : k === 29 ? "stable" : "";
      return routine(agent, `rtn_many_${k}`, `${job}: ${ent}`, k % 4 === 1 ? PEOPLE.grace : PEOPLE.ada, ref, daysAgo(90 - k), cron, next, k !== 18);
    }),
  );
  const listers = [
    lister(agent, ORG_ID, "agt_many_close", "Month-end close", "month-end-close", PEOPLE.grace, 11, "2026-07-02", "Runs the close checklist and hands each ledger question to the ledger reviewer."),
    lister(agent, ORG_ID, "agt_many_audit", "Audit prep", "audit-prep", PEOPLE.ada, 12, "2026-07-18", "Gathers the evidence each auditor asks for."),
    lister(agent, ORG_ID, "agt_many_vendor", "Vendor review", "vendor-review", PEOPLE.ada, 9, "2026-06-21", "Reviews a vendor's first quarter of invoices."),
  ];
  return { channels, routines, listers, hiddenFromReader: [] };
}

/** The versions world and the places a state draws. */
function stateOf(state: WhereState): { readonly world: World; readonly places: Places } {
  if (state === "none") return { world: worldOf("one"), places: NOTHING };
  if (state === "many") {
    const world = worldOf("twelve");
    return { world, places: manyPlacesOf(world.agent) };
  }
  const world = worldOf("main");
  return { world, places: placesOf(world.agent, state === "notag" ? "nightly" : "", state === "oss") };
}

/** A channel after an update of its agent reference by field path, as the server keeps it. */
function updated(stored: Channel, sent: Channel | undefined, paths: readonly string[]): Channel {
  const next = clone(ChannelSchema, stored);
  if (sent?.spec?.agentRef !== undefined && next.spec !== undefined && paths.includes("spec.agent_ref")) next.spec.agentRef = sent.spec.agentRef;
  if (next.metadata !== undefined) next.metadata.etag = "etag-2";
  return next;
}

/** The chat link's address the console gives it. */
const chatLinkUrl = (channelId: string): string => `https://app.stigmer.ai/chat/${channelId}`;

/**
 * The ledger reviewer's page in `state`, as `viewer` sees it, opened on
 * Where it runs (the catalogue's acts press the tab and the room).
 */
export function agentWhereScene(state: WhereState, viewer: WhereViewer = "editor"): Drawing {
  const { world, places } = stateOf(state);
  const agent = world.agent;
  const org = ORGANIZATION.metadata?.slug ?? "";
  const slug = agent.metadata?.slug ?? "";
  const guest = viewer === "guest";
  const routinesSeen = viewer === "reader" ? places.routines.filter((each) => !places.hiddenFromReader.includes(each.metadata?.id ?? "")) : places.routines;
  let channels = [...places.channels];
  const hangs = <T,>() => new Promise<T>(() => undefined);
  const down = (what: string) => new ConnectError(`the ${what} store did not answer`, Code.Unavailable);
  const options: AgentPage = {
    agent,
    versions: create(ListAgentVersionsResponseSchema, { entries: [...world.entries] }),
    parts: LOADED_READS,
    // receipt-matcher's own version 2, which the ledger reviewer's versions 4 to 6 pin, named as Versions names it.
    versionReads: {
      get: (versionHash) => {
        if (versionHash === RECEIPT_MATCHER_V2) return create(AgentVersionEntrySchema, { versionHash, number: 2 });
        throw new ConnectError("no such version", Code.NotFound);
      },
    },
    routines: routinesSeen,
    listers: places.listers,
    ...(state === "loading" ? { listersRead: "hangs" as const } : state === "failag" ? { listersRead: "fails" as const } : {}),
    may: (relation) => viewer === "editor" || relation === "can_view",
    ...(guest ? { orgs: [GUEST_ORG, ORGANIZATION] } : {}),
  };
  const page = agentRoutes(viewer === "editor" ? "owner" : "reader", options);
  return {
    inOrganization: true,
    ...(state === "oss" ? { deploymentMode: "local" as const } : {}),
    ...(state === "loading" ? { uncounted: ["listByAgent", "listBySubagent", "listVersions"] } : {}),
    routes: (router: ConnectRouter) => {
      page(router);
      router.service(IdentityAccountQueryController, { whoAmI: () => (viewer === "reader" ? READER_ACCOUNT : guest ? GUEST_ACCOUNT : ACCOUNT) });
      router.service(ChannelQueryController, {
        listByAgent: () => {
          if (state === "loading") return hangs();
          if (state === "failch") throw down("channel");
          return { entries: [...channels] };
        },
      });
      router.service(ChannelCommandController, {
        update: (input) => {
          const id = input.resource?.metadata?.id ?? "";
          const stored = channels.find((each) => each.metadata?.id === id);
          if (stored === undefined) throw new ConnectError(`no channel ${id}`, Code.NotFound);
          const next = updated(stored, input.resource, input.updateMask?.paths ?? []);
          channels = channels.map((each) => (each === stored ? next : each));
          return next;
        },
      });
      router.service(RoutineQueryController, {
        listByAgent: () => {
          if (state === "loading") return hangs();
          if (state === "failrt") throw down("routine");
          return { entries: [...routinesSeen], nextPageToken: "" };
        },
      });
      router.service(ChannelAppQueryController, { list: () => ({ entries: [] }) });
      // What New routine's form reads beyond the agent: none of the organization's files or environments.
      router.service(FileQueryController, { list: () => ({ entries: [] }) });
      router.service(EnvironmentQueryController, { list: () => ({ entries: [] }) });
    },
    render: () => (
      <div style={{ maxWidth: "72rem", margin: "0 auto", padding: "2rem 1.5rem" }}>
        <AgentDetailView
          headingLevel={1}
          org={org}
          slug={slug}
          editable
          primaryAction={START_SESSION}
          actions={MENU}
          onDeleted={() => undefined}
          buildChatLinkUrl={chatLinkUrl}
          channelAppsHref="/settings/channel-apps"
        />
      </div>
    ),
  };
}
