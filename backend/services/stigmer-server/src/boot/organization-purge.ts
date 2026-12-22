/**
 * The organization purge's composition: every kind purge the core runs, in
 * one explicit list (the list-indexes.ts idiom: no import side effects),
 * the stage order, and the boot check that every kind an organization can
 * own is removed by someone or kept on purpose.
 *
 * The order. Routines go in the quiesce stage, before anything else, so
 * nothing fires while the rest is removed. The content stage then removes
 * leaves first: a run before the session it belongs to, a blueprint's
 * shares, channels and scoring rule
 * before the blueprint, a plugin's evals before the plugin, and the vaults and clients a run or a blueprint
 * reads last. Each kind's purge cascades what its delete chain
 * cascades, so an order that met a parent first would still converge; the
 * order keeps each batch small.
 *
 * Coverage is a boot check, not a hope (the precedent is
 * `kindsWithoutRows`, authorization/posture.ts: boot refuses a composition
 * that serves a kind no reader can read). Every kind the composition
 * serves whose contract scopes it to an organization or to a parent that
 * is must be owned by exactly one of: a core kind purge (or the core's
 * grant cleanup, for `grant`, whose rows name no organization and go
 * with each resource and with the organization itself), a unit stage's
 * declared `kinds`, a unit's declared retention. None is a kind whose rows
 * would outlive the organization unnoticed; two is two owners that would
 * each assume the other's order.
 *
 * What the tests pin (__tests__/organization-purge-inventory.test.ts): the
 * open-source composition's ownership, the refusals, and the stage order.
 */
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { AuthorizationScopeType } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/authorization_config_pb";
import type { ServerEdition } from "@stigmer/apis/ai/stigmer/platform/v1/server_info_pb";

import { newAgentPurge } from "../domain/agent/purge.js";
import { newIdentityAccountPurge } from "../domain/identityaccount/purge.js";
import type { IdentityAccountStore } from "../domain/identityaccount/store.js";
import type { ChannelRuntime } from "../domain/channel/channel-runtime.js";
import { newChannelPurge } from "../domain/channel/purge.js";
import { newAgentExecutionPurge } from "../domain/run/purge.js";
import { newApiKeyPurge } from "../domain/apikey/purge.js";
import { newChannelAppPurge } from "../domain/channelapp/purge.js";
import { newEnvironmentPurge } from "../domain/environment/purge.js";
import { newScoringRulePurge } from "../domain/scoring-rule/purge.js";
import { newEvalRunPurge } from "../domain/eval-run/purge.js";
import type { EvalRunWorkflows } from "../domain/eval-run/workflows.js";
import { newMemoryPurge } from "../domain/memory/purge.js";
import { newVaultPurge } from "../domain/vault/purge.js";
import { newOAuthAppPurge } from "../domain/oauthapp/purge.js";
import type { KindPurge, KindPurgeDeps } from "../domain/organization/purge/kind-purge.js";
import { newPluginPurge } from "../domain/plugin/purge.js";
import { newEvalPurge } from "../domain/eval/purge.js";
import type { FileBlobs } from "../domain/file/blobs.js";
import { newFilePurge } from "../domain/file/purge.js";
import type { ClockProvider } from "../domain/routine/clock.js";
import { newRoutinePurge } from "../domain/routine/purge.js";
import type { RunScoreCascade } from "../domain/score/cascade.js";
import { newScorePurge } from "../domain/score/purge.js";
import { newSessionPurge } from "../domain/session/purge.js";
import { newSkillPurge } from "../domain/skill/purge.js";
import type { SecretService } from "../encryption/encryption.js";
import type {
  OrganizationPurgeStage,
  ResolvedOrganizationPurge,
} from "../extensions/organization-purge.js";
import type { ResourceAuthorizationLifecycle } from "../extensions/resource-authorization.js";
import {
  getKindMeta,
  kindEnumName,
  kindServedByEdition,
} from "../pipeline/apiresource-meta.js";
import { quoteJoin } from "../pipeline/errors.js";

/** What the core kind purges read and write through: the composition's own instances. */
export interface CoreKindPurgeDeps extends KindPurgeDeps {
  /** The composed tuple-lifecycle driver every non-organization controller gets. */
  readonly authorizationLifecycle: ResourceAuthorizationLifecycle | undefined;
  /** The composition's one secret facade (sealed values' backing state). */
  readonly secretService: SecretService;
  /** The routine clock the routine controller and the agent's delete tear artifacts down through. */
  readonly routineClock: ClockProvider;
  /** The composed channel runtime; undefined when no unit composes one. */
  readonly channelRuntime: ChannelRuntime | undefined;
  /** The identity-account port the composition bound. */
  readonly accounts: IdentityAccountStore;
  /** The identity-account controller's lifecycle (the composed driver, or open source's role lifecycle). */
  readonly accountLifecycle: ResourceAuthorizationLifecycle | undefined;
  /** Removes a run's scores; the session purge's run cascade calls it. */
  readonly runScores: RunScoreCascade;
  /** Stops a purged eval run's workflow; absent, the eval run purge stops none. */
  readonly evalRunWorkflows?: EvalRunWorkflows;
  /** The File store's bytes and blob rows (domain/file/blobs.ts). */
  readonly fileBlobs: FileBlobs;
}

/** The core's kind purges, by stage. */
export interface CoreKindPurges {
  /** Run first, in the quiesce stage. */
  readonly quiesce: KindPurge;
  /** Run in the content stage, in this order. */
  readonly content: ReadonlyArray<KindPurge>;
}

export function newCoreKindPurges(deps: CoreKindPurgeDeps): CoreKindPurges {
  return {
    quiesce: newRoutinePurge(deps),
    content: [
      // Scores before the runs they grade, runs before the sessions they
      // belong to: each row's access is cleaned while its parent still
      // links it to the organization.
      newScorePurge(deps),
      newAgentExecutionPurge(deps),
      // Files before the sessions they belong to, then every blob the
      // organization still holds.
      newFilePurge(deps),
      newSessionPurge(deps),
      // A blueprint's channels and scoring rule before the blueprint; a
      // channel before the channel app it references.
      newChannelPurge(deps),
      newScoringRulePurge(deps),
      // Eval runs before the agents and plugins they are about; their tries
      // went with the sessions above. An agent's evals beside them, while
      // the agent still links them to the organization.
      newEvalRunPurge(deps),
      newEvalPurge(deps),
      newChannelAppPurge(deps),
      newMemoryPurge(deps),
      newAgentPurge(deps),
      newSkillPurge(deps),
      newPluginPurge(deps),
      // What sessions, routines, agents and the organization's preferences
      // name, once they are gone.
      newEnvironmentPurge(deps),
      // What runs and blueprints read, last: a run references its vaults.
      newVaultPurge(deps),
      newOAuthAppPurge(deps),
      newApiKeyPurge(deps),
      // The accounts that belong to the organization (its app users and
      // service accounts), once nothing it owned names them.
      newIdentityAccountPurge(deps),
    ],
  };
}

/**
 * The kinds the core removes, stated before anything is composed so boot
 * checks coverage before its first side effect: every kind purge's kind
 * (organization-purge-inventory.test.ts holds this list equal to
 * `newCoreKindPurges`), and `grant`, which no kind purge lists because
 * its rows name no organization (each resource's purge revokes the rows
 * naming it, and the final stage the organization's).
 */
export const CORE_PURGED_KINDS: ReadonlySet<ApiResourceKind> = new Set([
  ApiResourceKind.routine,
  ApiResourceKind.score,
  ApiResourceKind.run,
  ApiResourceKind.file,
  ApiResourceKind.session,
  ApiResourceKind.channel,
  ApiResourceKind.scoring_rule,
  ApiResourceKind.eval_run,
  ApiResourceKind.channel_app,
  ApiResourceKind.memory,
  ApiResourceKind.agent,
  ApiResourceKind.skill,
  ApiResourceKind.plugin,
  ApiResourceKind.eval,
  ApiResourceKind.environment,
  ApiResourceKind.vault,
  ApiResourceKind.oauth_app,
  ApiResourceKind.api_key,
  ApiResourceKind.identity_account,
  ApiResourceKind.grant,
]);

/** Whether the contract scopes the kind to an organization, or to a parent that is. */
function scopedToAnOrganization(kind: ApiResourceKind): boolean {
  let scope: AuthorizationScopeType | undefined;
  try {
    scope = getKindMeta(kind).authorization?.scopeType;
  } catch {
    return false;
  }
  return (
    scope === AuthorizationScopeType.ORGANIZATION ||
    scope === AuthorizationScopeType.PARENT
  );
}

/**
 * Refuses, at boot, a composition in which a served organization-scoped
 * kind is owned by no purge or retention, or by more than one. Throws
 * naming each kind and its owners.
 */
export function assertOrganizationPurgeCoverage(input: {
  readonly edition: ServerEdition;
  readonly coreKinds: ReadonlySet<ApiResourceKind>;
  readonly units: ResolvedOrganizationPurge;
}): void {
  const owners = new Map<ApiResourceKind, string[]>();
  const own = (kind: ApiResourceKind, owner: string): void => {
    owners.set(kind, [...(owners.get(kind) ?? []), owner]);
  };
  for (const kind of input.coreKinds) {
    own(kind, "the core purge");
  }
  for (const { unit, stage } of input.units.stages) {
    for (const kind of stage.kinds ?? []) {
      own(kind, `extension '${unit}' stage '${stage.name}'`);
    }
  }
  for (const { unit, retained } of input.units.retains) {
    if (retained.kind !== undefined) {
      own(retained.kind, `extension '${unit}' retention`);
    }
  }
  const unowned: ApiResourceKind[] = [];
  const doubled: string[] = [];
  for (const value of Object.values(ApiResourceKind)) {
    if (typeof value !== "number") {
      continue;
    }
    const kind = value as ApiResourceKind;
    if (
      !scopedToAnOrganization(kind) ||
      !kindServedByEdition(kind, input.edition)
    ) {
      continue;
    }
    const held = owners.get(kind) ?? [];
    if (held.length === 0) {
      unowned.push(kind);
    } else if (held.length > 1) {
      doubled.push(`'${kindEnumName(kind)}' (${held.join(", ")})`);
    }
  }
  if (unowned.length > 0) {
    throw new Error(
      `the composition serves ${quoteJoin(unowned.map(kindEnumName))}, which an organization owns, but nothing removes them when it is deleted — declare each in an organization purge stage's kinds, or retain it with a reason (ServerExtension.orgPurge)`,
    );
  }
  if (doubled.length > 0) {
    throw new Error(
      `the organization purge has more than one owner for ${doubled.join("; ")} — each kind an organization owns is removed or retained by exactly one`,
    );
  }
}

/** Every stage, in the order the purge runs them: core quiesce, the units', then the core's. */
export function orderOrganizationPurgeStages(input: {
  readonly quiesce: OrganizationPurgeStage;
  readonly units: ResolvedOrganizationPurge;
  /** The runner artifact lane's stage, when the store can delete by prefix. */
  readonly runArtifacts?: OrganizationPurgeStage;
  readonly content: OrganizationPurgeStage;
  readonly shred: OrganizationPurgeStage;
  readonly children: OrganizationPurgeStage;
  readonly final: OrganizationPurgeStage;
}): ReadonlyArray<OrganizationPurgeStage> {
  return [
    input.quiesce,
    ...input.units.stages.map(({ stage }) => stage),
    ...(input.runArtifacts === undefined ? [] : [input.runArtifacts]),
    input.content,
    input.shred,
    input.children,
    input.final,
  ];
}
