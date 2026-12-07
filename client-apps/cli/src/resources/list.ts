// `list` dispatch: render a collection of resources for a kind.
//
// Every listable kind has its own list RPC with one page shape (page_size,
// page_token, entries, next_page_token), registered in LIST_HANDLERS with
// its table. Search is for finding by words (`stigmer search`); a list
// browses. Same map-dispatch shape as the get, delete, and apply
// registries, so the conformance test in registry/registry.test.ts can hold
// all four to the verb matrix.
//
// Handlers FETCH, the dispatcher RENDERS: every handler walks its pages up
// to --limit through readCursorPages (0 walks every page) and returns
// entries plus its schema/table pair, and listResources alone applies
// --limit and renders. That split is deliberate (stigmer/stigmer#312): when
// handlers owned rendering, honoring --limit was per-handler discipline.
//
// Rows carry organizations by id. The human table names each by slug, one
// lookup per distinct organization in the listing; json and yaml stay the
// wire as-is.
//
// Each table names its free-text columns (`shrink`): on a narrow terminal
// those give up width and end in "…", while ids, slugs and `org/slug` names,
// which a person copies into the next command, keep every character. Free
// text is folded onto one line here, piped or not, since a line break in a
// cell breaks the row for a script too.

import { printableCell } from "../output/printable.js";
import { create, type DescMessage, type Message } from "@bufbuild/protobuf";
import { ChannelSchema } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { ListChannelsRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/io_pb";
import { EnvironmentSchema } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import { FileSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/api_pb";
import { ListFilesRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/io_pb";
import { ListEnvironmentsRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/io_pb";
import { ChannelAppSchema } from "@stigmer/apis/ai/stigmer/agentic/channelapp/v1/api_pb";
import { ListChannelAppsInputSchema } from "@stigmer/apis/ai/stigmer/agentic/channelapp/v1/io_pb";
import { RoutineSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { ListRoutinesRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/io_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ListSessionsRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { VaultSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { ListVaultsRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ListAgentsRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { ListEvalsRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { ListPluginsRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { ListSkillsRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/io_pb";
import { ApiKeySchema } from "@stigmer/apis/ai/stigmer/iam/apikey/v1/api_pb";
import { ListApiKeysInputSchema } from "@stigmer/apis/ai/stigmer/iam/apikey/v1/io_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { ListMyOrganizationsInputSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/io_pb";
import { BUILT_IN_ASSISTANT_NAME, type Stigmer } from "@stigmer/client";
import { UsageError } from "../errors/index.js";
import type { OutputFormat } from "../output/index.js";
import { readCursorPages } from "./cursor-pages.js";
import {
  bool,
  type JsonObject,
  obj,
  type OrgLabel,
  renderCollection,
  str,
  tableOrganizations,
  type TableShape,
} from "./render.js";
import { organizationLabels } from "../client/organizations.js";
import { requireOrganization } from "../client/single-org.js";
import { formatBytes } from "./skill.js";

// One fetched page of a listing: what to render (entries + schema) and how
// (table). Rendering and --limit truncation happen centrally in
// listResources — a handler cannot opt out of either.
interface ListPage {
  readonly schema: DescMessage;
  readonly entries: readonly Message[];
  readonly table: TableShape;
}

/**
 * What narrows a listing beyond its organization. Every handler takes the
 * same shape, so the dispatcher never special-cases a kind: a handler reads
 * the filters its list request carries, and the command layer refuses a
 * filter for a kind that has none (`--session` names a conversation, and
 * only Files belong to one).
 */
export interface ListFilters {
  /**
   * The --label filter: the server answers only resources carrying every
   * pair, each matched exactly; empty filters nothing.
   */
  readonly labels: Record<string, string>;
  /** The --session filter: one conversation's Files; "" filters nothing. */
  readonly sessionId: string;
}

const NO_FILTERS: ListFilters = { labels: {}, sessionId: "" };

// The handler walks pages up to `limit` (0: every page), so the
// dispatcher's slice is a no-op it keeps as the one place the flag binds.
type ListFn = (
  client: Stigmer,
  org: string,
  limit: number,
  filters: ListFilters,
) => Promise<ListPage>;

// The list handlers. Every kind declaring List in the verb matrix must
// appear here — the conformance test enforces it, so the two cannot drift.
export const LIST_HANDLERS: ReadonlyMap<ApiResourceKind, ListFn> = new Map<
  ApiResourceKind,
  ListFn
>([
  [
    ApiResourceKind.organization,
    async (client, _org, limit, { labels }) => {
      // listMine is caller-scoped: the organizations the caller belongs to.
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.organization.listMine(create(ListMyOrganizationsInputSchema, { pageSize, pageToken, labels })),
      );
      return {
        schema: OrganizationSchema,
        entries,
        table: ORG_TABLE,
      };
    },
  ],
  [
    ApiResourceKind.api_key,
    async (client, _org, limit, { labels }) => {
      // list is caller-scoped: the keys that speak for the caller.
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.apiKey.list(create(ListApiKeysInputSchema, { pageSize, pageToken, labels })),
      );
      return {
        schema: ApiKeySchema,
        entries,
        table: APIKEY_TABLE,
      };
    },
  ],
  [
    ApiResourceKind.channel,
    async (client, org, limit, { labels }) => {
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.channel.list(create(ListChannelsRequestSchema, { org, pageSize, pageToken, labels })),
      );
      return {
        schema: ChannelSchema,
        entries,
        table: CHANNEL_TABLE,
      };
    },
  ],
  [
    ApiResourceKind.channel_app,
    async (client, org, limit, { labels }) => {
      // `channelapp` (not `channelApp`) is a recorded SDK codegen naming quirk.
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.channelapp.list(create(ListChannelAppsInputSchema, { org, pageSize, pageToken, labels })),
      );
      return {
        schema: ChannelAppSchema,
        entries,
        table: CHANNEL_APP_TABLE,
      };
    },
  ],
  [
    ApiResourceKind.routine,
    async (client, org, limit, { labels }) => {
      // ListRoutinesRequest requires an org (min_len 1): a server that holds
      // one fills it, and on one that holds several an unset context is
      // refused with actionable copy instead of the server's raw validation
      // error.
      await requireOrganization(client, org, [
        "stigmer list routines --org <org>",
        "stigmer config context set --org <org>",
      ]);
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.routine.list(create(ListRoutinesRequestSchema, { org, pageSize, pageToken, labels })),
      );
      return {
        schema: RoutineSchema,
        entries,
        table: ROUTINE_TABLE,
      };
    },
  ],
  [
    ApiResourceKind.environment,
    async (client, org, limit, { labels }) => {
      // ListEnvironmentsRequest requires an org (min_len 1), as routines' does.
      await requireOrganization(client, org, [
        "stigmer list environments --org <org>",
        "stigmer config context set --org <org>",
      ]);
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.environment.list(create(ListEnvironmentsRequestSchema, { org, pageSize, pageToken, labels })),
      );
      return {
        schema: EnvironmentSchema,
        entries,
        table: ENVIRONMENT_TABLE,
      };
    },
  ],
  [
    ApiResourceKind.vault,
    async (client, org, limit, { labels }) => {
      // Vaults are never search-indexed (a person's own vault names their
      // keys), so the dedicated list answers: the caller's own vault and the
      // shared vaults they may see. The request requires an org.
      await requireOrganization(client, org, [
        "stigmer list vaults --org <org>",
        "stigmer config context set --org <org>",
      ]);
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.vault.list(create(ListVaultsRequestSchema, { org, pageSize, pageToken, labels })),
      );
      return {
        schema: VaultSchema,
        entries,
        table: VAULT_TABLE,
      };
    },
  ],
  [
    ApiResourceKind.session,
    async (client, _org, limit, { labels }) => {
      // The session list is caller-scoped like organization and api_key
      // above. Promoted from a bespoke pre-gate route in commands/list.ts by
      // stigmer/stigmer#469 (it had shipped working-but-unadvertised).
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.session.list(create(ListSessionsRequestSchema, { pageSize, pageToken, labels })),
      );
      return {
        schema: SessionSchema,
        entries,
        table: SESSION_TABLE,
      };
    },
  ],
  [
    ApiResourceKind.agent,
    async (client, org, limit, { labels }) => {
      await requireOrganization(client, org, [
        "stigmer list agents --org <org>",
        "stigmer config context set --org <org>",
      ]);
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.agent.list(create(ListAgentsRequestSchema, { org, pageSize, pageToken, labels })),
      );
      return { schema: AgentSchema, entries, table: libraryTable("agents") };
    },
  ],
  [
    ApiResourceKind.skill,
    async (client, org, limit, { labels }) => {
      await requireOrganization(client, org, [
        "stigmer list skills --org <org>",
        "stigmer config context set --org <org>",
      ]);
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.skill.list(create(ListSkillsRequestSchema, { org, pageSize, pageToken, labels })),
      );
      return { schema: SkillSchema, entries, table: libraryTable("skills") };
    },
  ],
  [
    ApiResourceKind.plugin,
    async (client, org, limit, { labels }) => {
      await requireOrganization(client, org, [
        "stigmer list plugins --org <org>",
        "stigmer config context set --org <org>",
      ]);
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.plugin.list(create(ListPluginsRequestSchema, { org, pageSize, pageToken, labels })),
      );
      return { schema: PluginSchema, entries, table: libraryTable("plugins") };
    },
  ],
  [
    ApiResourceKind.file,
    async (client, org, limit, { labels, sessionId }) => {
      if (sessionId !== "") {
        // A conversation names its own organization, so its Files are
        // listed there whatever the context organization is.
        const session = await client.session.get(sessionId);
        const sessionOrg = session.metadata?.org ?? "";
        const entries = await readCursorPages(limit, (pageSize, pageToken) =>
          client.file.list(create(ListFilesRequestSchema, { org: sessionOrg, sessionId, pageSize, pageToken, labels })),
        );
        return { schema: FileSchema, entries, table: SESSION_FILE_TABLE };
      }
      // Without a conversation, the Files kept for reuse: uploaded through
      // the API, the CLI or the console's Library and never given to a
      // conversation. A conversation's uploads and outputs live with it.
      await requireOrganization(client, org, [
        "stigmer list files --org <org>",
        "stigmer config context set --org <org>",
      ]);
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.file.list(create(ListFilesRequestSchema, { org, withoutSession: true, pageSize, pageToken, labels })),
      );
      return { schema: FileSchema, entries, table: FILE_TABLE };
    },
  ],
  [
    ApiResourceKind.eval,
    async (client, org, limit, { labels }) => {
      await requireOrganization(client, org, [
        "stigmer list evals --org <org>",
        "stigmer config context set --org <org>",
      ]);
      const entries = await readCursorPages(limit, (pageSize, pageToken) =>
        client.eval.list(create(ListEvalsRequestSchema, { org, pageSize, pageToken, labels })),
      );
      return { schema: EvalSchema, entries, table: EVAL_TABLE };
    },
  ],
]);

export async function listResources(
  client: Stigmer,
  kind: ApiResourceKind,
  org: string,
  limit: number,
  format: OutputFormat,
  filters: Partial<ListFilters> = {},
): Promise<string> {
  const page = await fetchListPage(client, kind, org, limit, { ...NO_FILTERS, ...filters });
  // The single point where --limit binds the output (0: every entry). The
  // handler already walked at most `limit` entries, so this is a no-op;
  // binding it here rather than per-handler is what keeps the flag honest
  // for every kind (stigmer/stigmer#312).
  const entries = limit === 0 ? page.entries : page.entries.slice(0, limit);
  return renderCollection(
    page.schema,
    entries,
    format,
    page.table,
    await organizationLabels(client, tableOrganizations(page.schema, entries, format, page.table)),
  );
}

async function fetchListPage(
  client: Stigmer,
  kind: ApiResourceKind,
  org: string,
  limit: number,
  filters: ListFilters,
): Promise<ListPage> {
  const handler = LIST_HANDLERS.get(kind);
  if (handler === undefined) {
    throw new UsageError("list is not implemented for this resource type");
  }
  return handler(client, org, limit, filters);
}

// Agents, skills and plugins: what a person browses a library by. The
// description is the spec's, as search shows it.
export function libraryTable(resourceName: string): TableShape {
  return {
    resourceName,
    headers: ["NAME", "DESCRIPTION", "VISIBILITY", "CREATED"],
    shrink: ["DESCRIPTION"],
    orgs: (json) => [str(obj(json, "metadata"), "org")],
    row: (json, orgLabel) => {
      const metadata = obj(json, "metadata");
      return [
        `${orgLabel(str(metadata, "org"))}/${str(metadata, "slug")}`,
        oneLine(str(obj(json, "spec"), "description")),
        str(metadata, "visibility"),
        date(str(obj(obj(obj(json, "status"), "audit"), "spec_audit"), "created_at")),
      ];
    },
  };
}

// An eval has no description: its row says how many cases its current
// version holds and the tag that version carries.
const EVAL_TABLE: TableShape = {
  resourceName: "evals",
  headers: ["NAME", "CASES", "TAG", "VISIBILITY", "CREATED"],
  orgs: (json) => [str(obj(json, "metadata"), "org")],
  row: (json, orgLabel) => {
    const metadata = obj(json, "metadata");
    const status = obj(json, "status");
    const cases = status["case_count"];
    return [
      `${orgLabel(str(metadata, "org"))}/${str(metadata, "slug")}`,
      typeof cases === "number" ? String(cases) : "0",
      str(obj(json, "spec"), "tag"),
      str(metadata, "visibility"),
      date(str(obj(obj(status, "audit"), "spec_audit"), "created_at")),
    ];
  },
};

// A File is named by its id, so the id leads, and its NAME (the filename
// the upload carried) is the free text that shrinks. TYPE is the media type
// the upload recorded, SIZE its bytes in a human unit.
const FILE_TABLE: TableShape = {
  resourceName: "files",
  headers: ["ID", "NAME", "TYPE", "SIZE", "VISIBILITY", "CREATED"],
  shrink: ["NAME"],
  row: (json) => fileRow(json),
};

// One conversation's Files: what was given to it and what its turns saved.
// OUTPUT is where a turn saved the File under its outputs folder, empty for
// one given to the conversation.
const SESSION_FILE_TABLE: TableShape = {
  resourceName: "files",
  headers: ["ID", "NAME", "OUTPUT", "TYPE", "SIZE", "VISIBILITY", "CREATED"],
  shrink: ["NAME"],
  row: (json) => {
    const [id, name, ...rest] = fileRow(json);
    return [id, name, str(obj(json, "status"), "output_path") || "-", ...rest];
  },
};

function fileRow(json: JsonObject): string[] {
  const metadata = obj(json, "metadata");
  const spec = obj(json, "spec");
  const status = obj(json, "status");
  return [
    str(metadata, "id"),
    oneLine(str(spec, "filename")),
    str(spec, "mime_type") || "-",
    formatBytes(Number(str(status, "size_bytes") || "0")),
    str(metadata, "visibility"),
    date(str(obj(obj(status, "audit"), "spec_audit"), "created_at")),
  ];
}

// The `stigmer search` table: SearchService results.
export const SEARCH_TABLE: TableShape = {
  resourceName: "resources",
  headers: ["NAME", "DESCRIPTION", "VISIBILITY", "CREATED"],
  shrink: ["DESCRIPTION"],
  orgs: (json) => [str(json, "org")],
  row: (json, orgLabel) => [
    qualifiedName(json, orgLabel),
    oneLine(str(json, "description")),
    str(json, "visibility"),
    date(str(json, "created_at")),
  ],
};

// A session's identity for follow-up commands is its ID (`stigmer session
// resume <id>`), so the ID leads; agent and subject are how a human
// recognizes which conversation it was.
// STATE is whether the session works (running) or waits for input (idle),
// which the server computes from the session's events on every read
// (SessionStatus.state); a server that predates it sends none, shown "-".
export const SESSION_TABLE: TableShape = {
  resourceName: "sessions",
  headers: ["SESSION ID", "STATE", "AGENT", "SUBJECT", "CREATED"],
  shrink: ["SUBJECT"],
  orgs: (json) => [str(obj(obj(json, "spec"), "agent_ref"), "org")],
  row: (json, orgLabel) => [
    str(obj(json, "metadata"), "id"),
    str(obj(json, "status"), "state") || "-",
    sessionAgent(json, orgLabel),
    oneLine(str(obj(json, "spec"), "subject")) || "-",
    date(str(obj(obj(obj(json, "status"), "audit"), "spec_audit"), "created_at")),
  ],
};

// The agent a session names, as `org/slug`, or the built-in assistant's
// name when it names none and pins none (the reading `isBuiltInAssistant`
// gives a Session). A session that pins an agent its reference no longer
// carries shows the pinned id rather than claiming the assistant.
function sessionAgent(json: JsonObject, orgLabel: OrgLabel): string {
  const agentRef = obj(obj(json, "spec"), "agent_ref");
  if (str(agentRef, "slug") !== "" || str(agentRef, "id") !== "") {
    return agentLabel(agentRef, orgLabel);
  }
  const pinned = str(obj(json, "status"), "agent_id");
  return pinned !== "" ? pinned : BUILT_IN_ASSISTANT_NAME;
}

// A referenced agent as `org/slug`. A reference holds its agent's id and
// the server names it by the agent's current slug; an agent deleted since
// comes back with no slug, and reads "deleted agent".
function agentLabel(agentRef: JsonObject, orgLabel: OrgLabel): string {
  const slug = str(agentRef, "slug");
  if (slug === "" && str(agentRef, "id") !== "") return "deleted agent";
  return `${orgLabel(str(agentRef, "org"))}/${slug}`;
}

// A channel's TYPE is the arm its spec carries (web, slack or whatsapp).
// STATE is what decides who reaches the agent: a web channel's audience
// (public or org), or a Slack or WhatsApp channel's install state. Such a
// channel serves traffic only when installed AND enabled (the install
// lifecycle and the owner's serving switch are deliberately distinct), so
// the table surfaces both signals side by side.
const CHANNEL_TABLE: TableShape = {
  resourceName: "channels",
  headers: ["ID", "SLUG", "AGENT", "TYPE", "STATE", "ENABLED"],
  orgs: (json) => [str(obj(obj(json, "spec"), "agent_ref"), "org")],
  row: (json, orgLabel) => {
    const metadata = obj(json, "metadata");
    const spec = obj(json, "spec");
    const agentRef = obj(spec, "agent_ref");
    const type = channelTypeOf(spec);
    return [
      str(metadata, "id"),
      str(metadata, "slug"),
      agentLabel(agentRef, orgLabel),
      type,
      type === "web" ? webAudience(obj(spec, "web")) : str(obj(json, "status"), "install_state") || "-",
      bool(spec, "enabled") ? "true" : "false",
    ];
  },
};

// The type oneof serializes as exactly one type-named key in protojson.
// Extend this list when a new type arm lands in the protos.
const CHANNEL_TYPE_KEYS = ["web", "slack", "whatsapp"] as const;

function channelTypeOf(spec: JsonObject): string {
  return CHANNEL_TYPE_KEYS.find((key) => key in spec) ?? "-";
}

// A web channel's audience without the enum's prefix. Zero-valued enums are
// omitted from protojson, and an omitted audience means the organization's
// members (the server writes org in its place), so absent reads "org".
function webAudience(web: JsonObject): string {
  const audience = str(web, "audience");
  return audience === "" ? "org" : audience.replace(/^channel_audience_/, "");
}

// Secret fields never reach this table: list responses are redacted
// server-side in both editions (the RedactChannelApp pipeline).
const CHANNEL_APP_TABLE: TableShape = {
  resourceName: "channel apps",
  headers: ["ID", "SLUG", "PROVIDER", "CREATED"],
  row: (json) => {
    const metadata = obj(json, "metadata");
    return [
      str(metadata, "id"),
      str(metadata, "slug"),
      providerOf(obj(json, "spec")),
      date(
        str(obj(obj(obj(json, "status"), "audit"), "spec_audit"), "created_at"),
      ),
    ];
  },
};

// ENABLED is the owner's switch (spec.enabled); STATE is the platform's
// failure latch, derived from status.paused_reason. They are different
// states with different remedies — re-apply with `enabled: true` versus
// `stigmer routine resume` — so the table keeps them as two columns. An
// auto-paused routine with ENABLED true is exactly the condition this
// surface exists to make visible (stigmer/stigmer#352). CRON is empty for a
// routine that runs only when fired.
const ROUTINE_TABLE: TableShape = {
  resourceName: "routines",
  headers: ["ID", "SLUG", "AGENT", "CRON", "TZ", "ENABLED", "STATE"],
  orgs: (json) => [str(routineAgentRef(json), "org")],
  row: (json, orgLabel) => {
    const metadata = obj(json, "metadata");
    const spec = obj(json, "spec");
    const agentRef = routineAgentRef(json);
    return [
      str(metadata, "id"),
      str(metadata, "slug"),
      agentLabel(agentRef, orgLabel),
      str(spec, "cron"),
      str(spec, "time_zone"),
      bool(spec, "enabled") ? "true" : "false",
      str(obj(json, "status"), "paused_reason") === "" ? "active" : "paused",
    ];
  },
};

/** How many entries a protojson list field holds. */
function count(json: JsonObject, key: string): number {
  const value = json[key];
  return Array.isArray(value) ? value.length : 0;
}

// NETWORK is the enum's JSON name (`limited`, `unrestricted`); HOSTS and
// PACKAGES are counts, the lists themselves are `get`'s.
const ENVIRONMENT_TABLE: TableShape = {
  resourceName: "environments",
  headers: ["ID", "SLUG", "NETWORK", "HOSTS", "PACKAGES"],
  row: (json) => {
    const metadata = obj(json, "metadata");
    const spec = obj(json, "spec");
    const networking = obj(spec, "networking");
    const packages = obj(spec, "packages");
    const installed = ["apt", "cargo", "gem", "go", "npm", "pip"].reduce((sum, manager) => sum + count(packages, manager), 0);
    return [
      str(metadata, "id"),
      str(metadata, "slug"),
      str(networking, "type") === "limited" ? "limited" : "unrestricted",
      String(count(networking, "allowed_hosts")),
      String(installed),
    ];
  },
};

// Entry names only: a vault read never carries a value, and the table shows
// how many secrets and logins a vault holds, not what they are. NAME is the
// vault's display name; its SLUG is what a command takes.
const VAULT_TABLE: TableShape = {
  resourceName: "vaults",
  headers: ["ID", "SLUG", "NAME", "OWNER", "SECRETS", "LOGINS"],
  shrink: ["NAME"],
  row: (json) => {
    const metadata = obj(json, "metadata");
    const spec = obj(json, "spec");
    return [
      str(metadata, "id"),
      str(metadata, "slug"),
      oneLine(str(metadata, "name")),
      str(spec, "person") !== "" ? "you" : "organization",
      String(Object.keys(obj(spec, "secrets")).length),
      String(Object.keys(obj(spec, "connections")).length),
    ];
  },
};

// The agent the routine runs.
function routineAgentRef(json: JsonObject): JsonObject {
  return obj(obj(obj(json, "spec"), "agent"), "agent_ref");
}

// A search result's `org/slug` with the organization named by its label.
// The qualified slug leads with the org the row carries (an id); one that
// does not prints as the server gave it.
function qualifiedName(json: JsonObject, orgLabel: OrgLabel): string {
  const qualified = str(json, "qualified_slug");
  const org = str(json, "org");
  return org !== "" && qualified.startsWith(`${org}/`)
    ? `${orgLabel(org)}${qualified.slice(org.length)}`
    : qualified;
}

// The provider_config oneof serializes as exactly one provider-named key in
// protojson. Extend this list when a new provider arm lands in the protos.
const PROVIDER_KEYS = ["slack", "whatsapp"] as const;

function providerOf(spec: JsonObject): string {
  return PROVIDER_KEYS.find((key) => key in spec) ?? "-";
}

// An organization's NAME is its display name; the SLUG and ID name it in a command.
export const ORG_TABLE: TableShape = {
  resourceName: "organizations",
  headers: ["NAME", "SLUG", "ID"],
  shrink: ["NAME"],
  row: (json) => {
    const metadata = obj(json, "metadata");
    return [oneLine(str(metadata, "name")), str(metadata, "slug"), str(metadata, "id")];
  },
};

// A key's NAME is a note its maker wrote; the key is named by its ID.
const APIKEY_TABLE: TableShape = {
  resourceName: "API keys",
  headers: ["ID", "NAME", "FINGERPRINT", "EXPIRES"],
  shrink: ["NAME"],
  row: (json) => {
    const metadata = obj(json, "metadata");
    const spec = obj(json, "spec");
    const fingerprint = str(spec, "fingerprint");
    return [
      str(metadata, "id"),
      oneLine(str(metadata, "name")) || "-",
      fingerprint === "" ? "" : `***${fingerprint}`,
      apiKeyExpiry(spec),
    ];
  },
};

function apiKeyExpiry(spec: JsonObject): string {
  if (bool(spec, "never_expires")) return "Never";
  const expiresAt = str(spec, "expires_at");
  return expiresAt === "" ? "Never" : date(expiresAt);
}

// Free text as one table cell: every run of whitespace or control
// characters, a line break included, becomes one space (output/printable.ts).
// The table cuts it to the terminal, not this.
const oneLine = printableCell;

function date(timestamp: string): string {
  return timestamp === "" ? "-" : timestamp.slice(0, 10);
}
