// The docs pages' world: the resources their pictures draw, built from the
// values each page prints (docs-examples.ts), so a picture names nothing
// its page does not. Times are stamped from the samples' instant, as the
// rest of the gallery's data is, so nothing reads the clock.
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { AgentSchema, type Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ListAgentVersionsResponseSchema, type ListAgentVersionsResponse } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { RoutineSchema, type Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import {
  RoutineFireListSchema,
  RoutineFireOrigin,
  RoutineFireOutcome,
  type RoutineFireList,
} from "@stigmer/apis/ai/stigmer/agentic/routine/v1/io_pb";
import { EnvironmentSchema, type Environment } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/api_pb";
import { NetworkingType } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/spec_pb";
import { SkillSchema, type Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { sampleDate } from "@stigmer/react-sdk/test";
import { ChannelSchema, type Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { ChannelAudience } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/spec_pb";
import { ChannelInstallState } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/status_pb";
import { ChannelAppSchema, type ChannelApp } from "@stigmer/apis/ai/stigmer/agentic/channelapp/v1/api_pb";
import { VaultSchema, type Vault } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { ApiKeySchema, type ApiKey } from "@stigmer/apis/ai/stigmer/iam/apikey/v1/api_pb";
import { IdentityAccountSchema, type IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { EvalSchema, type Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { PluginSchema, type Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { HookConfigSchema, HookFormat } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import {
  McpServerEntrySchema,
  McpServerSignInSchema,
  PluginAgentSchema,
  PluginSkillSchema,
  PluginStatusSchema,
  PluginWarningSchema,
} from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { EnvVarDeclarationSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/declaration_pb";
import { ChannelTemplatesSchema, type ChannelTemplates } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/message_io_pb";
import {
  AccessChange,
  AccessChangeCause,
  AccessHistoryEntrySchema,
  PrincipalAccessSchema,
  type AccessHistoryEntry,
  type PrincipalAccess,
} from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";
import {
  ACCESS_HISTORY_EXAMPLE,
  AGENT_EXAMPLE,
  API_KEY_EXAMPLE,
  CHAT_LINK_EXAMPLE,
  ENVIRONMENT_EXAMPLE,
  EVALS_EXAMPLE,
  FIRST_AGENT,
  FIRST_AGENT_INSTRUCTIONS,
  HOOKS_EXAMPLE,
  MCP_SERVER_EXAMPLE,
  META_APP_SETUP_EXAMPLE,
  PROACTIVE_EXAMPLE,
  ROUTINE_API_EXAMPLE,
  ROUTINE_EXAMPLE,
  SERVICE_ACCOUNT_EXAMPLE,
  SKILL_EXAMPLE,
  SLACK_APP_EXAMPLE,
  SLACK_EXAMPLE,
  WHATSAPP_EXAMPLE,
} from "./docs-examples.ts";
import { ORGANIZATION } from "./fixtures.ts";

const ORG_ID = ORGANIZATION.metadata?.id ?? "";
const ORG_SLUG = ORGANIZATION.metadata?.slug ?? "";
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Ada, who made every resource the docs' pages make: the gallery's account. */
const ADA = { id: "ia-ada", displayName: "Ada Lovelace", email: "ada@acme.example" } as const;

/** Made `daysAgo` days before the samples' instant by Ada, and not changed since. */
function madeBy(daysAgo: number) {
  const at = timestampFromDate(sampleDate(-daysAgo * DAY_MS));
  return { specAudit: { createdBy: ADA, createdAt: at, updatedBy: ADA, updatedAt: at } };
}

/** The Agent the agents page prints as YAML, each field of its detail page one of the file's. */
export const VARIANCE_REPORTER: Agent = create(AgentSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Agent",
  metadata: {
    id: "agt_00000000000000000000000051",
    name: AGENT_EXAMPLE.name,
    slug: AGENT_EXAMPLE.name,
    org: ORG_ID,
    visibility: ApiResourceVisibility.visibility_org,
  },
  spec: {
    description: AGENT_EXAMPLE.description,
    instructions: AGENT_EXAMPLE.instructions.join("\n\n"),
    skillRefs: AGENT_EXAMPLE.skills.map((slug) => ({ org: ORG_ID, kind: ApiResourceKind.skill, slug })),
    plugins: [{ org: ORG_ID, kind: ApiResourceKind.plugin, slug: AGENT_EXAMPLE.plugin }],
    tools: [...AGENT_EXAMPLE.tools],
    env: Object.fromEntries(
      AGENT_EXAMPLE.envNames.map((name, index) => [
        name,
        { isSecret: name.endsWith("_KEY"), description: AGENT_EXAMPLE.envDescriptions[index] },
      ]),
    ),
  },
  status: { audit: madeBy(30) },
});

/** The run the routine's first start began. */
const FIRST_RUN_ID = "run_00000000000000000000000062";

/** The Skill the skills page prints as one SKILL.md, pushed by Ada a month ago. */
export const VARIANCE_REPORT_SKILL: Skill = create(SkillSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Skill",
  metadata: {
    id: "skl_00000000000000000000000052",
    name: SKILL_EXAMPLE.name,
    slug: SKILL_EXAMPLE.name,
    org: ORG_ID,
    visibility: ApiResourceVisibility.visibility_org,
  },
  spec: { name: SKILL_EXAMPLE.name, description: SKILL_EXAMPLE.description, skillMd: SKILL_EXAMPLE.skillMd },
  status: { audit: madeBy(30) },
});

/** The Environment the environments page makes: pandas and poppler, GitHub and the team's own API only. */
export const DATA_SCIENCE: Environment = create(EnvironmentSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Environment",
  metadata: {
    id: "env_00000000000000000000000053",
    name: ENVIRONMENT_EXAMPLE.name,
    slug: ENVIRONMENT_EXAMPLE.slug,
    org: ORG_ID,
    visibility: ApiResourceVisibility.visibility_org,
  },
  spec: {
    description: ENVIRONMENT_EXAMPLE.description,
    networking: { type: NetworkingType.limited, allowedHosts: [...ENVIRONMENT_EXAMPLE.hosts], allowPackageManagers: true },
    packages: { apt: [...ENVIRONMENT_EXAMPLE.apt], pip: [...ENVIRONMENT_EXAMPLE.pip] },
  },
  status: { audit: madeBy(1) },
});

/** The data team's Agent the environments page makes data-science the default of. */
export const DATA_ANALYST: Agent = create(AgentSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Agent",
  metadata: {
    id: "agt_00000000000000000000000054",
    name: ENVIRONMENT_EXAMPLE.agent,
    slug: ENVIRONMENT_EXAMPLE.agent,
    org: ORG_ID,
    visibility: ApiResourceVisibility.visibility_org,
  },
  spec: {
    instructions: "You answer the data team's questions from its reports and its API.",
    environmentRef: { org: ORG_ID, kind: ApiResourceKind.environment, slug: ENVIRONMENT_EXAMPLE.slug },
  },
  status: { audit: madeBy(30) },
});

/**
 * The Agent both self-hosting pages apply from `agent.yaml` and run: a name
 * and instructions, nothing else, made moments before the reader reloads the
 * console to find it in the Library.
 */
export const MY_FIRST_AGENT: Agent = create(AgentSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Agent",
  metadata: {
    id: "agt_00000000000000000000000055",
    name: FIRST_AGENT,
    slug: FIRST_AGENT,
    org: ORG_ID,
    visibility: ApiResourceVisibility.visibility_org,
  },
  spec: {
    // A YAML block scalar (`|`): each line, then a newline after the last.
    instructions: `${FIRST_AGENT_INSTRUCTIONS.join("\n")}\n`,
  },
  status: { audit: madeBy(0) },
});

/** The variance reporter's one version: the YAML the agents page prints, applied once. */
export const VARIANCE_REPORTER_VERSIONS: ListAgentVersionsResponse = create(ListAgentVersionsResponseSchema, {
  entries: [{ versionHash: "5d0e8b31", number: 1, appliedAt: timestampFromDate(sampleDate(-30 * DAY_MS)), isCurrent: true, message: "First version" }],
});

/**
 * The routine the routines page makes: `enabled` off as the page's form
 * leaves it, or on once Enable & run now has started its first run.
 */
export function varianceRoutine(enabled: boolean): Routine {
  return create(RoutineSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Routine",
    metadata: {
      id: "rtn_00000000000000000000000061",
      name: ROUTINE_EXAMPLE.name,
      slug: ROUTINE_EXAMPLE.name,
      org: ORG_ID,
    },
    spec: {
      cron: ROUTINE_EXAMPLE.cron,
      timeZone: ROUTINE_EXAMPLE.timeZone,
      enabled,
      agent: {
        agentRef: { org: ORG_ID, kind: ApiResourceKind.agent, slug: ROUTINE_EXAMPLE.agent },
        message: ROUTINE_EXAMPLE.message,
      },
    },
    status: {
      // 09:00 in Kolkata is 03:30 UTC: the next one after the samples' instant (11:00 UTC) is tomorrow's.
      ...(enabled ? { nextFireAt: timestampFromDate(new Date(sampleDate(DAY_MS).toISOString().slice(0, 10) + "T03:30:00.000Z")) } : {}),
      ...(enabled ? { lastFireAt: timestampFromDate(sampleDate(-5 * MINUTE_MS)), lastRunId: FIRST_RUN_ID } : {}),
      audit: madeBy(0),
    },
  });
}

/** The routine's history after Enable & run now: one start, by hand, by Ada, five minutes ago. */
export function firstRunHistory(): RoutineFireList {
  return create(RoutineFireListSchema, {
    entries: [
      {
        routineId: "rtn_00000000000000000000000061",
        org: ORG_ID,
        nominalFireTime: timestampFromDate(sampleDate(-5 * MINUTE_MS)),
        origin: RoutineFireOrigin.MANUAL,
        outcome: RoutineFireOutcome.STARTED,
        runId: FIRST_RUN_ID,
        recordedAt: timestampFromDate(sampleDate(-5 * MINUTE_MS)),
        fireId: "fire_00000000000000000000000063",
        firedBy: ADA,
      },
    ],
  });
}

/**
 * The routine the start-from-another-system page sets up for its alerting
 * tool: made from a manifest with no schedule, switched on, running the
 * agents page's Agent (the page names none) with the page's message, and
 * started once by the tool five minutes ago.
 */
export const TRIAGE_ROUTINE: Routine = create(RoutineSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Routine",
  metadata: {
    id: ROUTINE_API_EXAMPLE.routineId,
    name: ROUTINE_API_EXAMPLE.routine,
    slug: ROUTINE_API_EXAMPLE.routine,
    org: ORG_ID,
  },
  spec: {
    enabled: true,
    agent: {
      agentRef: { org: ORG_ID, kind: ApiResourceKind.agent, slug: AGENT_EXAMPLE.name },
      message: ROUTINE_API_EXAMPLE.message,
    },
  },
  status: {
    lastFireAt: timestampFromDate(sampleDate(-5 * MINUTE_MS)),
    lastRunId: "run_00000000000000000000000065",
    audit: madeBy(1),
  },
});

/** The service account the page's alerting tool calls as: created by Ada as Viewer, as the routine's API tab offers. */
export const ALERTING: IdentityAccount = create(IdentityAccountSchema, {
  apiVersion: "iam.stigmer.ai/v1",
  kind: "IdentityAccount",
  metadata: { id: "ia_00000000000000000000000083", name: ROUTINE_API_EXAMPLE.account, slug: ROUTINE_API_EXAMPLE.account, org: ORG_ID },
  spec: { provisioningMode: IdentityAccountProvisioningMode.service_account },
  status: { audit: madeBy(0) },
});

/** The alerting account as an access list names it: a service account, so the grant's picker files it under Service accounts. */
export function alertingAccess(role: string): PrincipalAccess {
  return create(PrincipalAccessSchema, {
    principal: {
      kind: "identity_account",
      id: ALERTING.metadata?.id ?? "",
      name: ROUTINE_API_EXAMPLE.account,
      identityOrigin: { provisioningMode: IdentityAccountProvisioningMode.service_account },
    },
    roles: [{ role: { code: role.toLowerCase(), name: role } }],
  });
}

/** The routine's history after the tool's call: one start, by hand, by the alerting account, five minutes ago. */
export function alertingFire(): RoutineFireList {
  return create(RoutineFireListSchema, {
    entries: [
      {
        routineId: ROUTINE_API_EXAMPLE.routineId,
        org: ORG_ID,
        nominalFireTime: timestampFromDate(sampleDate(-5 * MINUTE_MS)),
        origin: RoutineFireOrigin.MANUAL,
        outcome: RoutineFireOutcome.STARTED,
        runId: "run_00000000000000000000000065",
        recordedAt: timestampFromDate(sampleDate(-5 * MINUTE_MS)),
        fireId: "fire_00000000000000000000000066",
        firedBy: { id: ALERTING.metadata?.id ?? "", displayName: ROUTINE_API_EXAMPLE.account },
      },
    ],
  });
}

/** The variance reporter, as the Agent a channel serves. */
const REPORTER_REF = { org: ORG_ID, kind: ApiResourceKind.agent, slug: AGENT_EXAMPLE.name } as const;

/** The shared vault the channel pages attach for the variance reporter's tools, usable across the organization. */
export const LEDGER_KEYS: Vault = create(VaultSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Vault",
  metadata: { id: "vlt_00000000000000000000000073", name: SLACK_EXAMPLE.vault, slug: SLACK_EXAMPLE.vault, org: ORG_ID, visibility: ApiResourceVisibility.visibility_org },
  spec: { owner: { case: "org", value: ORG_ID } },
  status: { audit: madeBy(5) },
});

/** A channel's binding of the ledger keys. */
const LEDGER_KEYS_REF = { org: ORG_ID, kind: ApiResourceKind.vault, slug: SLACK_EXAMPLE.vault } as const;

/**
 * The Meta app the WhatsApp channel answers through: the Channel App the
 * Meta page registers by its name, which the WhatsApp page's manifest names
 * by its slug, so a reader who follows one page and then the other sees one
 * app.
 */
export const META_APP: ChannelApp = create(ChannelAppSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "ChannelApp",
  metadata: { id: "cha_00000000000000000000000071", name: META_APP_SETUP_EXAMPLE.name, slug: WHATSAPP_EXAMPLE.app, org: ORG_ID },
  spec: { providerConfig: { case: "whatsapp", value: { appId: "1234567890123456" } } },
  status: { audit: madeBy(7) },
});

/** The bring-your-own-Slack-app page's app, registered and waiting for its events URL. */
export const ACME_BOOKS_SLACK_APP: ChannelApp = create(ChannelAppSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "ChannelApp",
  metadata: { id: "cha_00000000000000000000000072", name: SLACK_APP_EXAMPLE.name, slug: "acme-books", org: ORG_ID },
  spec: { providerConfig: { case: "slack", value: { clientId: "7012345678901.7012345678902" } } },
  status: { audit: madeBy(0) },
});

/** The variance reporter's chat link: the chat link page's ID, open to anyone, embeddable on acme.com. */
export const CHAT_LINK: Channel = create(ChannelSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Channel",
  metadata: { id: CHAT_LINK_EXAMPLE.channelId, name: AGENT_EXAMPLE.name, slug: AGENT_EXAMPLE.name, org: ORG_ID },
  spec: {
    agentRef: REPORTER_REF,
    enabled: true,
    type: { case: "web", value: { audience: ChannelAudience.public, allowedOrigins: [CHAT_LINK_EXAMPLE.origin] } },
    vaults: [LEDGER_KEYS_REF],
  },
  status: { installState: ChannelInstallState.installed, audit: madeBy(3) },
});

/** The variance reporter in the organization's Slack workspace, through the platform's Stigmer app. */
export const SLACK_CHANNEL: Channel = create(ChannelSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Channel",
  metadata: { id: "chn_01j9z3k8f2q4m6n7p8r9s0t1v3", name: SLACK_EXAMPLE.channel, slug: SLACK_EXAMPLE.channel, org: ORG_ID },
  spec: { agentRef: REPORTER_REF, enabled: true, type: { case: "slack", value: {} }, vaults: [LEDGER_KEYS_REF] },
  status: {
    installState: ChannelInstallState.installed,
    typeStatus: { case: "slack", value: { teamId: "T07ACME0001", teamName: "Acme", botUserId: "U07STIGMER1", installedAt: timestampFromDate(sampleDate(-2 * DAY_MS)) } },
    audit: madeBy(2),
  },
});

/** The variance reporter on the business's WhatsApp number, through its Meta app. */
export const WHATSAPP_CHANNEL: Channel = create(ChannelSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Channel",
  metadata: { id: "chn_01j9z3k8f2q4m6n7p8r9s0t1v4", name: WHATSAPP_EXAMPLE.channel, slug: WHATSAPP_EXAMPLE.channel, org: ORG_ID },
  spec: {
    agentRef: REPORTER_REF,
    enabled: true,
    type: { case: "whatsapp", value: { phoneNumberId: WHATSAPP_EXAMPLE.phoneNumberId, appRef: { org: ORG_ID, kind: ApiResourceKind.channel_app, slug: WHATSAPP_EXAMPLE.app } } },
    vaults: [LEDGER_KEYS_REF],
  },
  status: {
    installState: ChannelInstallState.installed,
    typeStatus: {
      case: "whatsapp",
      value: { phoneNumberId: WHATSAPP_EXAMPLE.phoneNumberId, displayPhoneNumber: "+1 555-010-0199", verifiedName: "Acme", channelAppId: META_APP.metadata?.id ?? "", installedAt: timestampFromDate(sampleDate(-DAY_MS)) },
    },
    audit: madeBy(1),
  },
});

/**
 * The proactive messaging page's channel, as its manifest makes it: on
 * WhatsApp through its own Meta app, switched on, and allowed to send
 * first. Its Agent is the agents page's, since the channel's own Agent is
 * on no picture.
 */
export const ISC_WHATSAPP: Channel = create(ChannelSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Channel",
  metadata: { id: "chn_01j9z3k8f2q4m6n7p8r9s0t1v5", name: PROACTIVE_EXAMPLE.channel, slug: PROACTIVE_EXAMPLE.channel, org: ORG_ID },
  spec: {
    agentRef: REPORTER_REF,
    enabled: true,
    type: {
      case: "whatsapp",
      value: {
        phoneNumberId: WHATSAPP_EXAMPLE.phoneNumberId,
        appRef: { org: ORG_ID, kind: ApiResourceKind.channel_app, slug: PROACTIVE_EXAMPLE.app },
        proactiveMessagingEnabled: true,
      },
    },
  },
  status: {
    installState: ChannelInstallState.installed,
    typeStatus: {
      case: "whatsapp",
      value: { phoneNumberId: WHATSAPP_EXAMPLE.phoneNumberId, displayPhoneNumber: "+1 555-010-0199", verifiedName: "ISC", installedAt: timestampFromDate(sampleDate(-DAY_MS)) },
    },
    audit: madeBy(1),
  },
});

/**
 * The channel's templates as WhatsApp reports them, in the provider's own
 * words: the page's fee reminder, a Utility template of body placeholders,
 * approved and sendable; and an approved template with a video header, a
 * shape the page says Stigmer cannot send yet, with the reason the server
 * gives it.
 */
export const ISC_TEMPLATES: ChannelTemplates = create(ChannelTemplatesSchema, {
  entries: [
    {
      name: "fee_reminder",
      language: "en",
      category: "UTILITY",
      status: "APPROVED",
      parameterFormat: "POSITIONAL",
      parameterNames: ["1", "2", "3"],
      bodyText: "Hi {{1}}, your {{2}} fee of {{3}} is due today.",
    },
    {
      name: "term_welcome_video",
      language: "en",
      category: "MARKETING",
      status: "APPROVED",
      parameterFormat: "POSITIONAL",
      parameterNames: ["1"],
      bodyText: "Welcome to the new term, {{1}}! Watch this short video to see what's ahead.",
      headerFormat: "VIDEO",
      unsupportedReason: "this template requires a video header asset at send time, which this platform version cannot supply",
    },
  ],
});

/** The service accounts page's CI account, made by Ada at the samples' instant. */
export const CI_DEPLOY: IdentityAccount = create(IdentityAccountSchema, {
  apiVersion: "iam.stigmer.ai/v1",
  kind: "IdentityAccount",
  metadata: { id: "ia_00000000000000000000000081", name: SERVICE_ACCOUNT_EXAMPLE.name, slug: SERVICE_ACCOUNT_EXAMPLE.name, org: ORG_ID },
  status: { audit: madeBy(0) },
});

/**
 * A key a "shown once" picture prints, named for what it is for. A real key
 * is `stk_` and 32 random bytes in base64url, 43 characters (the server's
 * `domain/apikey/keymaterial.ts`); this one has that length and shape, and
 * its body reads as an example, so a public picture of it never looks like
 * a leaked key.
 */
function docsRawKey(purpose: string): string {
  return `stk_${`docs-example-key-for-${purpose}`.padEnd(43, "0")}`;
}

/** The service accounts page's key, shown once. */
export const DOCS_EXAMPLE_RAW_KEY = docsRawKey(SERVICE_ACCOUNT_EXAMPLE.name);

/** The key the create returns: its raw value in `spec.keyHash` this once, expiring in 90 days. */
export const GITHUB_ACTIONS_KEY_CREATED: ApiKey = create(ApiKeySchema, {
  apiVersion: "iam.stigmer.ai/v1",
  kind: "ApiKey",
  metadata: { id: "ak_00000000000000000000000082", name: SERVICE_ACCOUNT_EXAMPLE.key, org: ORG_ID },
  // A service account's key is bound to its organization, as the server's create stores it.
  spec: { keyHash: DOCS_EXAMPLE_RAW_KEY, expiresAt: timestampFromDate(sampleDate(90 * DAY_MS)), boundOrg: ORG_ID },
  status: { audit: madeBy(0) },
});

/** The alerting tool's key as the create returns it: its raw value this once, expiring in the form's default 90 days. */
export const ALERTING_TOOL_KEY_CREATED: ApiKey = create(ApiKeySchema, {
  apiVersion: "iam.stigmer.ai/v1",
  kind: "ApiKey",
  metadata: { id: "ak_00000000000000000000000084", name: ROUTINE_API_EXAMPLE.key, org: ORG_ID },
  spec: { keyHash: docsRawKey(ROUTINE_API_EXAMPLE.key), expiresAt: timestampFromDate(sampleDate(90 * DAY_MS)), boundOrg: ORG_ID },
  status: { audit: madeBy(0) },
});

/** The editor's own API key as the create returns it: the person's key, its raw value this once. */
export const MY_EDITOR_KEY_CREATED: ApiKey = create(ApiKeySchema, {
  apiVersion: "iam.stigmer.ai/v1",
  kind: "ApiKey",
  metadata: { id: "ak_00000000000000000000000085", name: API_KEY_EXAMPLE.name, org: ORG_ID },
  spec: { keyHash: docsRawKey(API_KEY_EXAMPLE.name), expiresAt: timestampFromDate(sampleDate(90 * DAY_MS)) },
  status: { audit: madeBy(0) },
});

/** The same key as the account's page lists it two days later: created then, expiring 90 days on, used an hour ago. */
export const GITHUB_ACTIONS_KEY: ApiKey = create(ApiKeySchema, {
  apiVersion: "iam.stigmer.ai/v1",
  kind: "ApiKey",
  metadata: { id: "ak_00000000000000000000000082", name: SERVICE_ACCOUNT_EXAMPLE.key, org: ORG_ID },
  // The server's fingerprint is the key's last six characters (`fingerprintOf`).
  spec: { fingerprint: DOCS_EXAMPLE_RAW_KEY.slice(-6), expiresAt: timestampFromDate(sampleDate(88 * DAY_MS)), boundOrg: ORG_ID },
  status: { lastUsedAt: timestampFromDate(sampleDate(-60 * MINUTE_MS)), audit: madeBy(2) },
});

/**
 * The server the MCP server pages add, as `stigmer mcp add linear <url>`
 * installs it: a plugin of that one server with no description, completed
 * at install because its address answered with an OAuth challenge, so it
 * takes only a sign-in (`sign_in.oauth_only`), its login key named after the
 * server and sent in the `Authorization` header.
 */
export const LINEAR: Plugin = create(PluginSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Plugin",
  metadata: { id: "plg_00000000000000000000000091", name: MCP_SERVER_EXAMPLE.name, slug: MCP_SERVER_EXAMPLE.name, org: ORG_ID },
  spec: {},
  status: create(PluginStatusSchema, {
    digest: "4c".repeat(32),
    mcpServers: [
      create(McpServerEntrySchema, {
        name: MCP_SERVER_EXAMPLE.name,
        transport: {
          case: "http",
          value: { url: MCP_SERVER_EXAMPLE.url, headers: { Authorization: `Bearer \${${MCP_SERVER_EXAMPLE.loginKey}}` } },
        },
        env: [MCP_SERVER_EXAMPLE.loginKey],
        signIn: create(McpServerSignInSchema, { oauthOnly: true }),
      }),
    ],
    env: { [MCP_SERVER_EXAMPLE.loginKey]: create(EnvVarDeclarationSchema, { isSecret: true }) },
    audit: madeBy(0),
  }),
});

/** The two files `stigmer mcp add` writes for it: the manifest, which names it, and the one server at its address. */
export const LINEAR_FILES: ReadonlyMap<string, string> = new Map([
  [".claude-plugin/plugin.json", `${JSON.stringify({ name: MCP_SERVER_EXAMPLE.name }, null, 2)}\n`],
  [".mcp.json", `${JSON.stringify({ mcpServers: { [MCP_SERVER_EXAMPLE.name]: { type: "http", url: MCP_SERVER_EXAMPLE.url } } }, null, 2)}\n`],
]);

/**
 * Anthropic's hookify as the hooks page installs it, recorded as Stigmer's
 * reader records its folder: its skill and subagent, its two tool hooks with
 * each command as `hooks/hooks.json` writes it and its 10-second timeout,
 * and the four warnings `stigmer validate -f` prints for its folder, two of
 * them the events Stigmer leaves out.
 */
export const HOOKIFY: Plugin = create(PluginSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Plugin",
  metadata: { id: "plg_00000000000000000000000092", name: HOOKS_EXAMPLE.plugin, slug: HOOKS_EXAMPLE.plugin, org: ORG_ID },
  spec: { description: "Easily create hooks to prevent unwanted behaviors by analyzing conversation patterns" },
  status: create(PluginStatusSchema, {
    digest: "6b".repeat(32),
    skills: [
      create(PluginSkillSchema, {
        name: "writing-hookify-rules",
        description:
          'This skill should be used when the user asks to "create a hookify rule", "write a hook rule", "configure hookify", "add a hookify rule", or needs guidance on hookify rule syntax and patterns.',
      }),
    ],
    agents: [
      create(PluginAgentSchema, {
        name: "conversation-analyzer",
        description:
          'Use this agent when analyzing conversation transcripts to find behaviors worth preventing with hooks. Typical triggers include the /hookify command being invoked without arguments, or the user explicitly asking to look back at the current conversation and surface mistakes that should be prevented in the future. See "When to invoke" in the agent body for worked scenarios.',
      }),
    ],
    hooks: create(HookConfigSchema, {
      format: HookFormat.CLAUDE_CODE,
      groups: [
        { event: "PreToolUse", handlers: [{ command: HOOKS_EXAMPLE.commands[0], timeoutSeconds: 10 }] },
        { event: "PostToolUse", handlers: [{ command: HOOKS_EXAMPLE.commands[1], timeoutSeconds: 10 }] },
      ],
    }),
    warnings: [
      create(PluginWarningSchema, {
        kind: "skill-name-differs-from-directory",
        message: "skill 'writing-hookify-rules' in 'skills/writing-rules/SKILL.md' is named differently from its directory 'writing-rules'",
        path: "skills/writing-rules/SKILL.md",
      }),
      ...HOOKS_EXAMPLE.notRun.map((event) =>
        create(PluginWarningSchema, {
          kind: "hook-event-not-run",
          message: `hooks in 'hooks/hooks.json' on '${event}' are not run on Stigmer, which reads hooks on tool calls only`,
          path: "hooks/hooks.json",
        }),
      ),
      create(PluginWarningSchema, {
        kind: "sub-agent-field-ignored",
        message: "subagent 'conversation-analyzer' in 'agents/conversation-analyzer.md' has a field 'color' Stigmer does not read, ignored",
        path: "agents/conversation-analyzer.md",
      }),
    ],
    audit: madeBy(0),
  }),
});

/** The plugin the agents page's Agent lists: the ledger tools its instructions read the ledger with. */
export const LEDGER: Plugin = create(PluginSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Plugin",
  metadata: { id: "plg_00000000000000000000000094", name: AGENT_EXAMPLE.plugin, slug: AGENT_EXAMPLE.plugin, org: ORG_ID },
  spec: {},
  status: { audit: madeBy(30) },
});

/**
 * The Agent's own evals the evals page pushes, which its forms offer beside
 * the Agent's plugin, named and linked as the server makes them: the display
 * name "Evals", the slug from the Agent's id, and `spec.agent_id`.
 */
export const VARIANCE_REPORTER_EVALS: Eval = create(EvalSchema, {
  apiVersion: "agentic.stigmer.ai/v1",
  kind: "Eval",
  metadata: { id: "evs_00000000000000000000000093", name: "Evals", slug: "agt-00000000000000000000000051", org: ORG_ID },
  spec: { agentId: VARIANCE_REPORTER.metadata?.id ?? "" },
  status: { audit: madeBy(2) },
});

/**
 * The change the access history page's export prints as JSON: Ana Silva
 * removed Raj Patel's Member role on the organization, entry 42.
 */
export const RAJ_REMOVED: AccessHistoryEntry = create(AccessHistoryEntrySchema, {
  sequence: BigInt(ACCESS_HISTORY_EXAMPLE.sequence),
  occurredAt: timestampFromDate(new Date(ACCESS_HISTORY_EXAMPLE.occurredAt)),
  change: AccessChange.revoked,
  cause: AccessChangeCause.organization_access_revoked,
  actor: { kind: "identity_account", id: "ida_ana", name: ACCESS_HISTORY_EXAMPLE.actor, email: "ana@acme.example" },
  actorClass: "user",
  principal: { kind: "identity_account", id: "ida_raj", name: ACCESS_HISTORY_EXAMPLE.principal, email: "raj@acme.example" },
  role: { id: "member", code: "member", name: ACCESS_HISTORY_EXAMPLE.role },
  resource: { org: ORG_ID, kind: ApiResourceKind.organization, id: ORG_ID, slug: ORG_SLUG },
});
