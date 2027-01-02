// The API phase's structure: every row someone opens or that carries its
// own permission record, made through the API by the person the record
// says made it. Organizations and their members (by invitation, so
// each person redeems their own), provider keys, the library (skills,
// plugins, an environment, a vault), every agent and each of its versions
// applied in order by the person who saved it with their note, tags, the
// places an agent runs (chat link, Slack, routines, the agents that list
// it), and the judge's settings. A member who saves a version of an agent
// someone else made is first given an editor grant on it by the
// organization's admin, as a team shares an agent: the cloud lets only an
// agent's owner, an admin or an editor save it.
//
// Idempotent by name: each step reads what exists first, so a re-run adds
// nothing. A version is applied only past the agent's stored count, so a
// re-run applies none and a run cut short resumes where it stopped.
// Domain: development tool (the sample organization).
import { createHash } from "node:crypto";

import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import {
  AgentSpecSchema,
  type AgentSpec,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { ChannelAppCommandController } from "@stigmer/apis/ai/stigmer/agentic/channelapp/v1/command_pb";
import { ChannelAppQueryController } from "@stigmer/apis/ai/stigmer/agentic/channelapp/v1/query_pb";
import { ChannelCommandController } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/command_pb";
import { ChannelQueryController } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/query_pb";
import { ChannelAudience } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/spec_pb";
import { EnvironmentCommandController } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/command_pb";
import { EnvironmentQueryController } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/query_pb";
import { NetworkingType } from "@stigmer/apis/ai/stigmer/agentic/environment/v1/spec_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { HookFormat } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import { PluginCommandController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/command_pb";
import { PluginQueryController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/query_pb";
import { RoutineCommandController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/command_pb";
import { RoutineQueryController } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/query_pb";
import {
  ServiceTier,
  ThinkingMode,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ScoringRuleCommandController } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/command_pb";
import { ScoringRuleQueryController } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/query_pb";
import {
  Computer,
  Harness,
} from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { SkillCommandController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/command_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { VaultCommandController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/command_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { ProviderKeyCommandController } from "@stigmer/apis/ai/stigmer/billing/providerkey/v1/command_pb";
import { ProviderKeyQueryController } from "@stigmer/apis/ai/stigmer/billing/providerkey/v1/query_pb";
import { GrantCommandController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/command_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { IamRole } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";
import { InvitationCommandController } from "@stigmer/apis/ai/stigmer/iam/invitation/v1/command_pb";
import { OrganizationCommandController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/command_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";

import {
  chartArchive,
  evalArchive,
  pluginArchive,
  skillArchive,
} from "./archives.js";
import {
  LIBRARY,
  LOADED,
  PEOPLE,
  type RecordHook,
  type RunRow,
  type VersionDef,
  type VersionMeta,
} from "./record/agents.js";
import type { RecordCase } from "./record/quality.js";
import {
  CHART,
  CHART_FIRST,
  CHART_REPO,
  CHART_VERSIONS,
} from "./record/skills.js";
import { SAMPLE_LABEL } from "./store.js";
import { onModel, providerOf } from "./mode.js";
import type { Signers } from "./people.js";

/** What the API phase says as it goes. */
export type Say = (line: string) => void;

/** One sample organization: its slug, name, who makes it, and its parent. */
export interface SampleOrg {
  readonly slug: string;
  readonly name: string;
  readonly by: string;
  readonly parent?: string;
  /** Members besides the maker: record person → role. */
  readonly members: Readonly<Record<string, "admin" | "member" | "viewer">>;
  /** Provider keys it holds. */
  readonly keys: readonly string[];
}

// The drawing's reader uses the agent without editing it: on the cloud, a member who is not the agent's editor.
const ACME_TEAM = {
  grace: "member",
  katherine: "member",
  build: "member",
  deploy: "member",
  reader: "member",
} as const;

/** The four organizations. Acme exists already: the stack's preparation made it, to move it to Business. */
export const SAMPLE_ORGS: readonly SampleOrg[] = [
  {
    slug: "acme",
    name: "Acme",
    by: "ada",
    members: ACME_TEAM,
    keys: ["anthropic", "openai"],
  },
  // No OpenAI key: the judge of "judge has no key" grades with OpenAI's model.
  {
    slug: "acme-lab",
    name: "Acme Lab",
    by: "ada",
    members: ACME_TEAM,
    keys: ["anthropic"],
  },
  {
    slug: "globex",
    name: "Globex",
    by: "ada",
    parent: "acme",
    members: { hedy: "admin" },
    keys: ["anthropic"],
  },
  {
    slug: "acme-new",
    name: "Acme New",
    by: "ada",
    members: { grace: "member" },
    keys: ["anthropic"],
  },
];

const ROLE: Readonly<Record<"admin" | "member" | "viewer", IamRole>> = {
  admin: IamRole.admin,
  member: IamRole.member,
  viewer: IamRole.viewer,
};

const isCode = (error: unknown, code: Code): boolean =>
  ConnectError.from(error).code === code;

/** Runs `read`; a NOT_FOUND reads as undefined. */
async function found<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (isCode(error, Code.NotFound)) return undefined;
    throw error;
  }
}

/** The organizations' ids by slug, as the API phase made or found them. */
export type OrgIds = Readonly<Record<string, string>>;

/** Makes each sample organization that is missing, with the sample label, and returns every one's id. */
export async function ensureOrgs(api: Signers, say: Say): Promise<OrgIds> {
  const ids: Record<string, string> = {};
  for (const org of SAMPLE_ORGS) {
    // A child organization has no members until it grants them, so it is found among its parent's children.
    const listed =
      org.parent === undefined
        ? await api
            .as(org.by, OrganizationQueryController)
            .listMine({ pageSize: 200 })
        : await api
            .as(org.by, OrganizationQueryController)
            .listChildOrgs({ org: ids[org.parent] ?? "", pageSize: 200 });
    const existing = listed.entries.find((o) => o.metadata?.slug === org.slug);
    if (existing !== undefined) {
      if (existing.metadata?.labels[SAMPLE_LABEL] !== "true")
        throw new Error(
          `the organization ${org.slug} exists and was not made for the sample (no ${SAMPLE_LABEL} label)`,
        );
      ids[org.slug] = existing.metadata?.id ?? "";
      continue;
    }
    const parent = org.parent === undefined ? "" : (ids[org.parent] ?? "");
    const made = await api.as(org.by, OrganizationCommandController).create({
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: {
        name: org.name,
        slug: org.slug,
        labels: { [SAMPLE_LABEL]: "true" },
      },
      spec: { parentOrg: parent },
    });
    ids[org.slug] = made.metadata?.id ?? "";
    say(`made the organization ${org.name}`);
  }
  return ids;
}

/** Invites each member missing from each organization, and has them redeem it themselves. */
export async function ensureMembers(
  api: Signers,
  orgs: OrgIds,
  say: Say,
): Promise<void> {
  for (const org of SAMPLE_ORGS) {
    const orgId = orgs[org.slug] ?? "";
    for (const [who, role] of Object.entries(org.members)) {
      const theirs = await api
        .as(who, OrganizationQueryController)
        .listMine({ pageSize: 200 });
      if (theirs.entries.some((o) => o.metadata?.id === orgId)) {
        await grantRole(api, org.by, orgId, who, role);
        continue;
      }
      try {
        const invitation = await api
          .as(org.by, InvitationCommandController)
          .create({
            apiVersion: "iam.stigmer.ai/v1",
            kind: "Invitation",
            metadata: { org: orgId, name: `sample ${who}` },
            spec: {
              role: ROLE[role],
              maxRedemptions: 1,
              expiresAt: {
                seconds: BigInt(Math.floor(Date.now() / 1000) + 86_400),
              },
            },
          });
        await api
          .as(who, InvitationCommandController)
          .redeem({ token: invitation.status?.token ?? "" });
      } catch (error) {
        // A server with no invitations (a self-hosted library) takes the role from its admin directly.
        if (!isCode(error, Code.Unimplemented)) throw error;
        await grantRole(api, org.by, orgId, who, role);
      }
      say(`${who} joined ${org.name} as ${role}`);
    }
  }
}

/** Gives a member their role in the organization; a role already held is kept. */
async function grantRole(
  api: Signers,
  by: string,
  orgId: string,
  who: string,
  role: "admin" | "member" | "viewer",
): Promise<void> {
  try {
    await api.as(by, GrantCommandController).create({
      principal: { kind: "identity_account", id: await accountOf(api, who) },
      relation: role,
      resource: { kind: "organization", id: orgId },
    });
  } catch (error) {
    if (!isCode(error, Code.AlreadyExists)) throw error;
  }
}

/** Sets each organization's provider keys that are missing, from the people file. */
export async function ensureProviderKeys(
  api: Signers,
  orgs: OrgIds,
  say: Say,
): Promise<void> {
  for (const org of SAMPLE_ORGS) {
    const orgId = orgs[org.slug] ?? "";
    let held;
    try {
      held = await api
        .as(org.by, ProviderKeyQueryController)
        .list({ org: orgId });
    } catch (error) {
      // A server with no organization keys (a self-hosted library) answers with its own: "judge has no key" then reads as keyed.
      if (!isCode(error, Code.Unimplemented)) throw error;
      say(
        "this server keeps no organization provider keys: they were left out",
      );
      return;
    }
    for (const provider of org.keys) {
      if (held.entries.some((k) => k.provider === provider)) continue;
      const apiKey = api.file.providerKeys[provider] ?? "";
      // On one model, a key for another provider runs nothing.
      if (apiKey === "" && api.mode.model !== null) {
        say(
          `the people file has no ${provider} key: ${org.name} runs on ${api.mode.model} without it`,
        );
        continue;
      }
      if (apiKey === "")
        throw new Error(
          `the people file has no ${provider} key for ${org.name}`,
        );
      await api
        .as(org.by, ProviderKeyCommandController)
        .set({ org: orgId, provider, apiKey, baseUrl: "" });
      say(`set ${org.name}'s ${provider} key`);
    }
  }
}

const ref = (
  org: string,
  kind: ApiResourceKind,
  slug: string,
  version = "",
) => ({ org, kind, slug, version });

/** The library every agent of `org` names: skills, plugins, the environments and the vault their secrets are found in. */
export async function ensureLibrary(
  api: Signers,
  org: string,
  by: string,
  say: Say,
): Promise<void> {
  for (const [name] of LIBRARY.skills) {
    if (
      (await found(() =>
        api
          .as(by, SkillQueryController)
          .getByReference(ref(org, ApiResourceKind.skill, name)),
      )) !== undefined
    )
      continue;
    await api
      .as(by, SkillCommandController)
      .push({ org, artifact: skillArchive(name), message: "" });
    say(`pushed the skill ${name} to ${org}`);
  }
  for (const [name] of LIBRARY.plugins)
    await ensurePlugin(api, org, by, name, say);
  for (const [name, line] of LIBRARY.envs) {
    if (
      (await found(() =>
        api
          .as("ada", EnvironmentQueryController)
          .getByReference(ref(org, ApiResourceKind.environment, name)),
      )) !== undefined
    )
      continue;
    // An Environment is made by an admin; its packages are left out, so a sandbox starts without an install.
    await api.as("ada", EnvironmentCommandController).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Environment",
      metadata: {
        org,
        name,
        slug: name,
        visibility: ApiResourceVisibility.visibility_org,
      },
      spec: {
        description: line,
        networking: { type: NetworkingType.unrestricted },
      },
    });
    say(`made the environment ${name} in ${org}`);
  }
  await ensureVault(api, org, say);
}

/** Pushes the plugin unless the one stored is its archive: a plugin's digest is its archive's SHA-256. Returns its id. */
export async function ensurePlugin(
  api: Signers,
  org: string,
  by: string,
  name: string,
  say: Say,
): Promise<string> {
  const artifact = pluginArchive(name);
  const held = await found(() =>
    api
      .as(by, PluginQueryController)
      .getByReference(ref(org, ApiResourceKind.plugin, name)),
  );
  if (
    held?.status?.digest === createHash("sha256").update(artifact).digest("hex")
  )
    return held.metadata?.id ?? "";
  const pushed = await api
    .as(by, PluginCommandController)
    .push({ org, artifact, message: "" });
  say(`pushed the plugin ${name} to ${org}`);
  return pushed.metadata?.id ?? "";
}

/** The vault the ledger reviewer's secrets are found in. Its values are placeholders: no server they name exists. */
export const FINANCE_VAULT = "finance-keys";

async function ensureVault(api: Signers, org: string, say: Say): Promise<void> {
  const existing = await found(() =>
    api
      .as("ada", VaultQueryController)
      .getByReference(ref(org, ApiResourceKind.vault, FINANCE_VAULT)),
  );
  let id = existing?.metadata?.id ?? "";
  if (existing === undefined) {
    const made = await api.as("ada", VaultCommandController).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Vault",
      metadata: {
        org,
        name: "Finance keys",
        slug: FINANCE_VAULT,
        visibility: ApiResourceVisibility.visibility_org,
      },
      spec: {
        owner: { case: "org", value: org },
        description: "The ledger, banking and ERP keys the finance agents use.",
      },
    });
    id = made.metadata?.id ?? "";
    say(`made the vault ${FINANCE_VAULT} in ${org}`);
  }
  const held = new Set(Object.keys(existing?.spec?.secrets ?? {}));
  const wanted = LOADED.vars.filter((v) => v.secret === true && !held.has(v.k));
  if (wanted.length === 0) return;
  await api.as("ada", VaultCommandController).setSecrets({
    vault: { org, vault: { case: "id", value: id } },
    secrets: Object.fromEntries(
      wanted.map((v) => [
        v.k,
        { value: `sample-placeholder-${v.k.toLowerCase()}`, description: v.d },
      ]),
    ),
  });
}

/** A record model name as the catalog names it (the catalog has no Claude Sonnet 4.5: scenes.ts lists it). */
function modelId(shown: string): string {
  const ids: Record<string, string> = {
    "Claude Sonnet 4.5": "claude-sonnet-4.6",
    "Claude Sonnet 4.6": "claude-sonnet-4.6",
    "Claude Opus 4.6": "claude-opus-4.6",
    "GPT-5.2": "gpt-4o",
    "GPT-4o": "gpt-4o",
  };
  const id = ids[shown];
  if (id === undefined)
    throw new Error(
      `the record names a model the sample does not map: ${shown}`,
    );
  return id;
}

/** A hook of the record as Claude Code's format writes it. */
function hookGroup(hook: RecordHook) {
  const event = hook.after === true ? "PostToolUse" : "PreToolUse";
  // A path rule for a tool that writes a file is spelled Edit(path) in Claude Code, and covers Write too; Write(path) is no rule it reads.
  const ruleTool = hook.tool === "Write" ? "Edit" : hook.tool;
  const condition = hook.match === "" ? "" : `${ruleTool}(${hook.match})`;
  const said = JSON.stringify(hook.why ?? "");
  const command =
    hook.does === "stops it"
      ? `echo ${said} >&2; exit 2`
      : hook.does === "asks a person first"
        ? `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":${said}}}'`
        : (hook.cmd ?? "true");
  return { event, matcher: hook.tool, handlers: [{ command, condition }] };
}

/** What the record's run defaults become: a harness and its run config. */
function runDefaults(
  rows: readonly RunRow[] | null,
  computer: boolean,
): Pick<MessageInitShape<typeof AgentSpecSchema>, "harness" | "runConfig"> {
  if (rows === null) return {};
  const row = (label: string): string | undefined =>
    rows.find(([k]) => k === label)?.[1];
  const model = row("Model");
  const cap = row("Cost cap");
  const thinking = row("Thinking");
  // The Claude Agent engine always has a computer; on an agent without one the record's engine runs as Stigmer (scenes.ts).
  const harness =
    row("Engine") === "Claude Agent" && computer
      ? Harness.CLAUDE
      : Harness.STIGMER;
  return {
    harness,
    runConfig: {
      ...(model === undefined ? {} : { modelName: modelId(model) }),
      ...(cap === undefined
        ? {}
        : { maxCostUsd: Number(cap.replace(/[^0-9.]/g, "")) }),
      ...(row("Speed") === "Standard"
        ? { serviceTier: ServiceTier.STANDARD }
        : {}),
      ...(thinking === undefined
        ? {}
        : {
            thinkingMode:
              thinking === "On" ? ThinkingMode.ENABLED : ThinkingMode.DISABLED,
          }),
    },
  };
}

/** The version hashes of the subagents a definition pins, by "<slug> <its version N>". */
export type SubagentPins = Readonly<Record<string, string>>;

/** One version's definition as an AgentSpec of `org`. */
export function specOf(
  org: string,
  def: VersionDef,
  desc: string,
  pins: SubagentPins,
): MessageInitShape<typeof AgentSpecSchema> {
  // A hook needs a computer: the record's version 2 has one where the drawing has none (scenes.ts).
  const computer = def.computer || def.hooks.length > 0;
  const hooks = def.hooks
    .map((i) => LOADED.hooks[i])
    .filter((h): h is RecordHook => h !== undefined);
  return {
    description: desc,
    instructions: def.instr,
    skillRefs: def.skills.map((s) => ref(org, ApiResourceKind.skill, s)),
    plugins: def.plugins.map((p) => ref(org, ApiResourceKind.plugin, p)),
    mcpServers: def.servers.map((name) => ({
      name,
      url: LOADED.servers.find((s) => s.name === name)?.url ?? "",
    })),
    subagents: Object.entries(def.subs).map(([slug, which]) =>
      ref(
        org,
        ApiResourceKind.agent,
        slug,
        which === "latest" ? "latest" : (pins[`${slug} ${which}`] ?? which),
      ),
    ),
    tools: [...def.only],
    disallowedTools: [...def.never],
    computer: computer ? Computer.REQUIRED : Computer.NONE,
    ...(def.env
      ? {
          environmentRef: ref(
            org,
            ApiResourceKind.environment,
            LOADED.env.name,
          ),
        }
      : {}),
    env: Object.fromEntries(
      def.vars.map((k) => {
        const v = LOADED.vars.find((x) => x.k === k);
        return [
          k,
          v?.secret === true
            ? { isSecret: true, description: v.d }
            : {
                value: v?.v ?? "",
                description: v?.d ?? "",
                optional: v?.optional === true,
              },
        ];
      }),
    ),
    hooks:
      hooks.length === 0
        ? []
        : [
            {
              source: {
                case: "inline",
                value: {
                  format: HookFormat.CLAUDE_CODE,
                  groups: hooks.map(hookGroup),
                },
              },
            },
          ],
    ...runDefaults(def.run, computer),
  };
}

/** One agent the API phase applies: where, its name, and each version with who saved it. */
export interface AgentPlan {
  readonly org: string;
  readonly slug: string;
  readonly name: string;
  readonly specs: ReadonlyArray<MessageInitShape<typeof AgentSpecSchema>>;
  readonly meta: readonly VersionMeta[];
  readonly visibility?: ApiResourceVisibility;
}

/** An agent's versions as the API lists them, oldest first. */
export async function versionsOf(
  api: Signers,
  who: string,
  org: string,
  slug: string,
) {
  const entries = [];
  let pageToken = "";
  do {
    const page = await api
      .as(who, AgentQueryController)
      .listVersions({ org, slug, pageToken, pageSize: 100 });
    entries.push(...page.entries);
    pageToken = page.nextPageToken;
  } while (pageToken !== "");
  return entries.sort((a, b) => Number(a.number - b.number));
}

/** A skill's versions as the API lists them, oldest first. */
export async function skillVersionsOf(
  api: Signers,
  who: string,
  org: string,
  slug: string,
) {
  const entries = [];
  let pageToken = "";
  do {
    const page = await api
      .as(who, SkillQueryController)
      .listVersions({ org, slug, pageToken, pageSize: 100 });
    entries.push(...page.entries);
    pageToken = page.nextPageToken;
  } while (pageToken !== "");
  return entries.sort((a, b) => a.number - b.number);
}

/**
 * Pushes chart-of-accounts' Versions 2 and 3 past the ones it holds, each
 * by the person the design names, with what changed, the commit it came
 * from and (Version 3) the tag stable; returns every version's hash,
 * oldest first. Someone other than its maker is made an editor of the
 * skill first, as the agents' editors are.
 */
export async function ensureChartHistory(
  api: Signers,
  org: string,
  say: Say,
): Promise<string[]> {
  let held = await skillVersionsOf(api, CHART_FIRST.by, org, CHART);
  for (const v of CHART_VERSIONS) {
    if (held.length >= v.n) continue;
    if (held.length !== v.n - 1)
      throw new Error(
        `${CHART}: holds ${held.length} versions, not ${v.n - 1}`,
      );
    if (v.by !== CHART_FIRST.by) {
      const skill = await api
        .as(CHART_FIRST.by, SkillQueryController)
        .getByReference(ref(org, ApiResourceKind.skill, CHART));
      await grantEditor(api, skill.metadata?.id ?? "", v.by, "skill");
    }
    await api.as(v.by, SkillCommandController).push({
      org,
      artifact: chartArchive(v.n),
      message: v.note,
      tag: v.tag ?? "",
      gitProvenance: { remoteUrl: CHART_REPO, ref: "main", commit: v.commit },
    });
    held = await skillVersionsOf(api, CHART_FIRST.by, org, CHART);
    if (held.length !== v.n)
      throw new Error(`${CHART}: version ${v.n} added no version`);
    say(`pushed ${CHART} version ${v.n} to ${org}`);
  }
  return held.map((v) => v.versionHash);
}

/**
 * Applies each of the agent's versions past the ones it already holds, in
 * order, each by the person who saved it with their note; returns every
 * version's hash, oldest first. A definition that hashes like the one
 * before it would add no version, so the plan is refused rather than
 * leaving the numbers short.
 */
export async function ensureAgent(
  api: Signers,
  orgId: string,
  plan: AgentPlan,
  say: Say,
): Promise<string[]> {
  const first = plan.meta[0]?.by ?? "ada";
  const specs =
    api.mode.model === null ? plan.specs : onModel(plan.specs, api.mode.model);
  let held =
    (await found(() =>
      api
        .as(first, AgentQueryController)
        .getByReference(ref(orgId, ApiResourceKind.agent, plan.slug)),
    )) === undefined
      ? []
      : await versionsOf(api, "ada", orgId, plan.slug);
  const editors = new Set<string>();
  for (let i = held.length; i < specs.length; i++) {
    const by = plan.meta[i]?.by ?? first;
    const note = plan.meta[i]?.note ?? "";
    if (i > 0 && by !== first && by !== "ada" && !editors.has(by)) {
      await grantEditor(api, await agentId(api, "ada", orgId, plan.slug), by);
      editors.add(by);
    }
    await api.as(by, AgentCommandController).apply({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Agent",
      metadata: {
        org: orgId,
        name: plan.name,
        slug: plan.slug,
        ...(i === 0 && plan.visibility !== undefined
          ? { visibility: plan.visibility }
          : {}),
        version: { message: note },
      },
      spec: specs[i],
    });
    held = await versionsOf(api, "ada", orgId, plan.slug);
    if (held.length !== i + 1)
      throw new Error(
        `${plan.slug}: version ${i + 1} added no version (it hashes like version ${i})`,
      );
  }
  if (specs.length > held.length)
    say(`applied ${plan.slug} to version ${held.length}`);
  return held.map((v) => v.versionHash);
}

const accounts = new Map<string, string>();

/** The record person's identity account id, as the API knows them. */
export async function accountOf(api: Signers, who: string): Promise<string> {
  let id = accounts.get(who);
  if (id === undefined) {
    id =
      (await api.as(who, IdentityAccountQueryController).whoAmI({})).metadata
        ?.id ?? "";
    accounts.set(who, id);
  }
  return id;
}

/** Gives the record person `who` an editor grant on the agent, from the organization's admin; a grant already there is kept. */
async function grantEditor(
  api: Signers,
  resourceId: string,
  who: string,
  kind: "agent" | "skill" = "agent",
): Promise<void> {
  try {
    await api.as("ada", GrantCommandController).create({
      principal: { kind: "identity_account", id: await accountOf(api, who) },
      relation: "editor",
      resource: { kind, id: resourceId },
    });
  } catch (error) {
    // A server with no per-resource grants (a self-hosted library) decides who may save by role alone.
    if (
      !isCode(error, Code.AlreadyExists) &&
      !isCode(error, Code.Unimplemented)
    )
      throw error;
  }
}

/** Moves `tag` to the agent's version `n` (counted from 1) unless it is there already. */
export async function ensureTag(
  api: Signers,
  who: string,
  orgId: string,
  slug: string,
  hashes: readonly string[],
  n: number,
  tag: string,
  say: Say,
): Promise<void> {
  const versions = await versionsOf(api, who, orgId, slug);
  const hash = hashes[n - 1] ?? "";
  if (versions.some((v) => v.versionHash === hash && v.tag === tag)) return;
  const agent = await api
    .as(who, AgentQueryController)
    .getByReference(ref(orgId, ApiResourceKind.agent, slug));
  await api
    .as(who, AgentCommandController)
    .tagVersion({ agentId: agent.metadata?.id ?? "", versionHash: hash, tag });
  say(`tagged ${slug} version ${n} ${tag}`);
}

/** Sets an agent's visibility unless it is set already. */
export async function ensureVisibility(
  api: Signers,
  who: string,
  orgId: string,
  slug: string,
  visibility: ApiResourceVisibility,
): Promise<void> {
  const agent = await api
    .as(who, AgentQueryController)
    .getByReference(ref(orgId, ApiResourceKind.agent, slug));
  if (agent.metadata?.visibility === visibility) return;
  await api
    .as(who, AgentCommandController)
    .updateVisibility({ resourceId: agent.metadata?.id ?? "", visibility });
}

/**
 * Shares `org`'s library and the ledger reviewer's subagents with its child
 * organizations: a resource may not be more visible than what it runs with,
 * so the ledger reviewer shared with Globex needs them shared first.
 */
export async function shareLibraryWithChildren(
  api: Signers,
  org: string,
  subagents: readonly string[],
): Promise<void> {
  const wide = ApiResourceVisibility.visibility_child_orgs;
  for (const [name] of LIBRARY.skills) {
    const skill = await api
      .as("ada", SkillQueryController)
      .getByReference(ref(org, ApiResourceKind.skill, name));
    if (skill.metadata?.visibility !== wide)
      await api.as("ada", SkillCommandController).updateVisibility({
        resourceId: skill.metadata?.id ?? "",
        visibility: wide,
      });
  }
  for (const [name] of LIBRARY.plugins) {
    const plugin = await api
      .as("ada", PluginQueryController)
      .getByReference(ref(org, ApiResourceKind.plugin, name));
    if (plugin.metadata?.visibility !== wide)
      await api.as("ada", PluginCommandController).updateVisibility({
        resourceId: plugin.metadata?.id ?? "",
        visibility: wide,
      });
  }
  for (const slug of subagents)
    await ensureVisibility(api, "ada", org, slug, wide);
}

/** The Slack app a sample organization's Slack channels name; its credentials are placeholders, so its channels wait for an install. */
async function ensureSlackApp(
  api: Signers,
  orgId: string,
  by: string,
): Promise<void> {
  if (
    (await found(() =>
      api
        .as(by, ChannelAppQueryController)
        .getByReference(ref(orgId, ApiResourceKind.channel_app, "slack")),
    )) !== undefined
  )
    return;
  // Only an admin may add an organization's Slack app.
  await api.as(by, ChannelAppCommandController).create({
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "ChannelApp",
    metadata: { org: orgId, name: "Slack", slug: "slack" },
    spec: {
      providerConfig: {
        case: "slack",
        value: {
          clientId: "sample-placeholder",
          clientSecret: "sample-placeholder",
          signingSecret: "sample-placeholder",
        },
      },
    },
  });
}

/** A place an agent runs: a chat link, a Slack channel or a routine, made by its maker on the agent's version `ref`. */
export interface PlacePlan {
  readonly kind: "chat" | "slack" | "routine";
  readonly org: string;
  readonly slug: string;
  readonly name: string;
  readonly by: string;
  readonly agent: {
    readonly org: string;
    readonly slug: string;
    readonly version: string;
  };
  readonly cron?: string;
  readonly enabled: boolean;
}

/** Makes the place unless one of its slug exists; returns its id. */
export async function ensurePlace(
  api: Signers,
  orgId: string,
  place: PlacePlan,
  say: Say,
): Promise<string> {
  const agentRef = ref(
    place.agent.org,
    ApiResourceKind.agent,
    place.agent.slug,
    place.agent.version,
  );
  // A routine and a channel take no visibility: a routine is its maker's own, and a channel's audience says who reaches it.
  const metadata = { org: orgId, name: place.name, slug: place.slug };
  if (place.kind === "routine") {
    const held = await found(() =>
      api
        .as(place.by, RoutineQueryController)
        .getByReference(ref(orgId, ApiResourceKind.routine, place.slug)),
    );
    if (held !== undefined) return held.metadata?.id ?? "";
    const made = await api.as(place.by, RoutineCommandController).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Routine",
      metadata,
      spec: {
        cron: place.cron ?? "",
        timeZone: "UTC",
        enabled: place.enabled && !api.mode.holdRoutines,
        agent: {
          agentRef,
          message: `${place.name}: go through this period's entries.`,
        },
      },
    });
    say(`made the routine ${place.name}`);
    return made.metadata?.id ?? "";
  }
  const held = await found(() =>
    api
      .as("ada", ChannelQueryController)
      .getByReference(ref(orgId, ApiResourceKind.channel, place.slug)),
  );
  if (held !== undefined) return held.metadata?.id ?? "";
  {
    if (place.kind === "slack") await ensureSlackApp(api, orgId, "ada");
    // A channel is made by the agent's owner who may also open the organization to outside traffic: Ada here (scenes.ts).
    const made = await api.as("ada", ChannelCommandController).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Channel",
      metadata,
      spec: {
        agentRef,
        enabled: place.enabled,
        // A members' chat link runs as the member, so only Slack names a vault, and only its own organization's.
        vaults:
          place.kind === "slack" && place.agent.org === orgId
            ? [ref(orgId, ApiResourceKind.vault, FINANCE_VAULT)]
            : [],
        type:
          place.kind === "chat"
            ? { case: "web", value: { audience: ChannelAudience.org } }
            : {
                case: "slack",
                value: {
                  appRef: ref(orgId, ApiResourceKind.channel_app, "slack"),
                },
              },
      },
    });
    say(`made the ${place.kind} ${place.name}`);
    return made.metadata?.id ?? "";
  }
}

/** The judge's settings as a scene's world draws them. */
export interface JudgePlan {
  readonly on: boolean;
  readonly rate: number;
  readonly limit: number;
  readonly model: string;
}

/**
 * The judge's model: the record's, or on one model that one, unless the
 * organization holds no key for the record's provider: that missing key is
 * the state drawn ("judge has no key"), so the judge keeps it.
 */
export function judgeModel(
  api: Signers,
  shown: string,
  orgKeys: readonly string[],
): string {
  return api.mode.model === null || !orgKeys.includes(providerOf(shown))
    ? modelId(shown)
    : api.mode.model;
}

/** Makes the agent's scoring rule unless it has one; returns its id. */
export async function ensureJudge(
  api: Signers,
  orgId: string,
  agentId: string,
  judge: JudgePlan,
  orgKeys: readonly string[],
  say: Say,
): Promise<string> {
  const existing = await found(() =>
    api.as("ada", ScoringRuleQueryController).getByAgent({ agentId }),
  );
  if (existing !== undefined) return existing.metadata?.id ?? "";
  const made = await api.as("ada", ScoringRuleCommandController).create({
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "ScoringRule",
    metadata: { org: orgId },
    spec: {
      agentId,
      enabled: judge.on,
      sampleRate: 1 / judge.rate,
      monthlyLimitUsd: judge.limit,
      modelName: judgeModel(api, judge.model, orgKeys),
    },
  });
  say(`set the judge on ${agentId}`);
  return made.metadata?.id ?? "";
}

/** Pushes the agent's own eval cases unless its eval holds exactly them. */
export async function ensureEval(
  api: Signers,
  who: string,
  orgId: string,
  slug: string,
  cases: readonly string[],
  tests: Readonly<Record<string, RecordCase>>,
  say: Say,
): Promise<void> {
  const agent = ref(orgId, ApiResourceKind.agent, slug);
  const existing = await found(() =>
    api.as(who, EvalQueryController).getByAgent({ agent, version: "" }),
  );
  // An eval's version is its archive's SHA-256, and the archive is written byte for byte alike for one record.
  const artifact = evalArchive(cases, tests);
  if (
    existing?.status?.digest ===
    createHash("sha256").update(artifact).digest("hex")
  )
    return;
  await api.as(who, EvalCommandController).push({
    agent,
    artifact,
    message: "",
    replaces: existing?.status?.digest ?? "",
    force: false,
  });
  say(`pushed ${cases.length} eval cases to ${slug}`);
}

/** The agent's id. */
export async function agentId(
  api: Signers,
  who: string,
  orgId: string,
  slug: string,
): Promise<string> {
  const agent = await api
    .as(who, AgentQueryController)
    .getByReference(ref(orgId, ApiResourceKind.agent, slug));
  return agent.metadata?.id ?? "";
}
