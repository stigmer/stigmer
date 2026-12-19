"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { create } from "@bufbuild/protobuf";
import type { ResourceRef, Stigmer } from "@stigmer/client";
import { GetMyVaultInputSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/io_pb";
import { CheckMyPermissionInputSchema } from "@stigmer/apis/ai/stigmer/iam/grant/v1/io_pb";
import { ApiResourceRefSchema } from "@stigmer/apis/ai/stigmer/iam/grant/v1/spec_pb";
import type { EnvVarInput } from "../vault/types.js";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { McpServerEntry } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import type { Vault } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import type { EnvVarDeclaration } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/declaration_pb";
import { useStigmer } from "@stigmer/react-core";
import { isAppUser, toError, useToolTokens } from "@stigmer/react-core/internal";
import { useMyVault } from "../vault/useMyVault.js";
import { isMyVault } from "../vault/useVaultList.js";
import { valuesOf } from "../vault/types.js";
import { toolAddressOf, toolLoginKeyOf, vaultLoginServes } from "../vault/address.js";
import { MY_VAULT_ONLY, conversationVaultsKey, type ConversationVaults } from "../vault/conversationVaults.js";
import {
  readAgentServers,
  runDeclarations,
  serversOf,
  signInKeys,
  signInServers,
  subagentOrgs,
  type ServerHome,
} from "./runServers.js";
import { organizationIdOf } from "./usePersonalKeys.js";
import { embeddingCoverageOf, NO_EMBEDDING_COVERAGE } from "./embeddingCoverage.js";
import { useKnownOrgs } from "../organization/OrgProvider.js";
import { diffEnv } from "../vault/diffEnv.js";
import {
  agentSetupReducer,
  INITIAL_STATE,
  type AgentResolution,
  type AgentSetupResult,
  type AgentSetupReadyResult,
  type AgentSetupState,
  type PendingSignIn,
  type SignInVault,
  type SignInVaults,
} from "./agentSetupReducer.js";

/** No address filled by the host's page. */
const NO_HOST_ADDRESSES: ReadonlySet<string> = new Set();

/** What the servers a run of the agent dials say about its readiness. */
interface ServerReadings {
  /** Every MCP server of the run: the agent's own, then its subagents', then the plugins'. */
  readonly servers: McpServerEntry[];
  /** The plugins' servers that sign in and have no login where the run reads, one per address. */
  readonly pendingSignIns: PendingSignIn[];
  /** The keys the run asks for (`runDeclarations`): its tools', then its agents' own. */
  readonly declarations: Record<string, EnvVarDeclaration>;
  /**
   * The login key of every server that signs in, signed in or not: the
   * variables a sign-in fills and the composer never asks for.
   */
  readonly signInVariables: ReadonlySet<string>;
}

/**
 * Reads every agent and server of a run of the agent once (the subagents
 * it lists at their pinned versions; its own servers, then each
 * subagent's, then those of the plugins any of them lists;
 * `runServers.ts`), and judges the plugins'
 * servers that sign in: such a server is satisfied by a login at its
 * address in a vault the run reads ({@link vaultLoginServes}, the run's
 * own rule: a sign-in and a pasted login alike, whichever page saved it).
 * A plugin that cannot be read is the resolution's error, thrown to the
 * caller's catch.
 *
 * `readVaults` are the vaults the run reads, as the person can see them
 * (My vault first when the conversation includes it, then the listed
 * vaults). A sign-in still owed is saved in a vault the run reads: My
 * vault, or, for a run that never reads it, a listed vault the person may
 * edit ({@link signInVaultsOf}).
 */
/** A pending sign-in's row name: an agent's own server by its name, a plugin's by its plugin, then the server when they differ. */
function signInRowName(home: ServerHome, serverName: string): string {
  if (home.kind === "agent") return serverName;
  return home.pluginName === serverName ? home.pluginName : `${home.pluginName} · ${serverName}`;
}

async function readServers(
  stigmer: Stigmer,
  agent: Agent,
  readVaults: readonly Vault[],
): Promise<ServerReadings> {
  const reading = agent.spec
    ? await readAgentServers(stigmer, agent.spec, agent.metadata?.org ?? "", {
        plugins: "throw",
        serverSignIns: agent.status?.serverSignIns ?? [],
      })
    : { servers: [], hooks: [], agents: [] };
  const pendingSignIns = signInServers(reading)
    .filter(({ server }) => !readVaults.some((vault) => vaultLoginServes(vault.spec?.connections ?? {}, server)))
    .map(({ home, server, address }) => ({
      home,
      server,
      address,
      name: signInRowName(home, server.name),
    }));
  return {
    servers: serversOf(reading),
    pendingSignIns,
    declarations: runDeclarations(reading),
    signInVariables: signInKeys(reading),
  };
}

/** The vaults among `refs` this person can read; the others their run cannot use. */
async function readableVaults(stigmer: Stigmer, refs: readonly ResourceRef[]): Promise<Vault[]> {
  const vaults: Vault[] = [];
  for (const ref of refs) {
    try {
      vaults.push(await stigmer.vault.getByReference(ref));
    } catch {
      // A vault this person cannot read is one their run cannot use.
    }
  }
  return vaults;
}

/** Where a run that may read My vault saves its sign-ins: one value, so the state that keeps it never changes it. */
const MY_VAULT: SignInVaults = Object.freeze({ kind: "my-vault" });

/**
 * Where a run that never reads My vault can save its owed sign-ins: the
 * listed vaults the person may edit (`can_edit`, the permission the
 * server asks before it saves a sign-in into a shared vault), asked of
 * each in parallel. With none editable, the listed vaults are named so
 * the panel can say who can sign in. A check that fails is thrown: the
 * resolution's error, never an answer that sends the person to someone
 * else.
 */
async function signInVaultsOf(stigmer: Stigmer, listed: readonly Vault[]): Promise<SignInVaults> {
  const vaults: SignInVault[] = listed.map((vault) => ({
    org: vault.metadata?.org ?? "",
    id: vault.metadata?.id ?? "",
    name: vault.metadata?.name || vault.metadata?.slug || "",
  }));
  const editable = await Promise.all(
    vaults.map(async ({ id }) => {
      const answer = await stigmer.grant.checkMyPermission(
        create(CheckMyPermissionInputSchema, {
          resource: create(ApiResourceRefSchema, { kind: "vault", id }),
          relation: "can_edit",
        }),
      );
      return answer.isAuthorized;
    }),
  );
  const shared = vaults.filter((_, index) => editable[index]);
  return shared.length > 0 ? { kind: "shared", vaults: shared } : { kind: "nowhere", listed: vaults };
}

/**
 * The keys `vaults` fill: their secret names, and the login key of each of
 * `servers` a login of theirs serves. `loginsOnly` fills logins alone (an
 * app user's My vault: the server reads only its logins).
 */
function keysHeldBy(
  vaults: readonly Vault[],
  servers: readonly McpServerEntry[],
  loginsOnly: Vault | null = null,
): Set<string> {
  const keys = new Set<string>();
  for (const vault of vaults) {
    if (vault !== loginsOnly) {
      for (const name of Object.keys(vault.spec?.secrets ?? {})) keys.add(name);
    }
    for (const server of servers) {
      const loginKey = toolLoginKeyOf(server);
      if (loginKey && vaultLoginServes(vault.spec?.connections ?? {}, server)) keys.add(loginKey);
    }
  }
  return keys;
}

/**
 * The declarations the composer may ask the user to type: the run's
 * (`runDeclarations`: the keys its servers and hooks read, and its agents'
 * own).
 *
 * The login key of a server that signs in is filled by a sign-in: a run
 * fills it from the login saved at the server's address, never from a
 * value typed here. Without a login it is a Sign in row; with one it is
 * satisfied. Either way it is not a form field, and an agent whose only
 * declarations are such variables is as ready as one that declares nothing.
 */
function typedDeclarations(
  envDeclarations: Record<string, EnvVarDeclaration>,
  signInVariables: ReadonlySet<string>,
): Record<string, EnvVarDeclaration> {
  if (signInVariables.size === 0) return envDeclarations;
  return Object.fromEntries(Object.entries(envDeclarations).filter(([key]) => !signInVariables.has(key)));
}

// ---------------------------------------------------------------------------
// Public types (re-exported from agentSetupReducer for convenience)
// ---------------------------------------------------------------------------

export type {
  AgentResolution,
  AgentSetupResult,
  AgentSetupReadyResult,
  AgentSetupState,
  AgentSetupPhase,
  PendingSignIn,
  SignInVault,
  SignInVaults,
} from "./agentSetupReducer.js";

/** Return value of {@link useAgentSetup}. */
export interface UseAgentSetupReturn {
  /**
   * Current state of the agent setup flow.
   *
   * A discriminated union on `status`:
   * - `"idle"` — no agent selected
   * - `"resolving"` — evaluating an agent's requirements
   * - `"needsEnvVars"` — waiting for user to provide missing variables
   * - `"submitting"` — saving in My vault
   * - `"ready"` — agent resolved, `resolution` describes how to proceed
   *
   * `error` is available on all variants (orthogonal to phase).
   */
  readonly state: AgentSetupState;

  /**
   * Evaluate whether an agent is ready to use or needs env var collection.
   *
   * Fetches the full agent to read what a run of it asks for: its `env`
   * declarations, its subagents' at the versions it pins, and the keys and
   * sign-ins of every server and plugin they use. Diffs them against the
   * user's vaults and the session's variables. A subagent that cannot be
   * read is left out; an agent or subagent of another organization closes
   * My vault to the whole run, as the server does, so its owed sign-ins
   * are offered to the listed vaults the person may edit
   * (`signInVaults`). For an app user (an account a host's product signed
   * in, `provisioning_mode: app_user`), My vault counts for its logins
   * alone, as their runs read it, and no key is asked for: a key by name
   * is the integrator's to provide, in vaults this client cannot read, and
   * the server's refusal names who provides it. Nor is an app user offered
   * a sign-in the organization's embedding settings already fill: the
   * server names those sign-ins and keys (`agent.checkEmbeddingCoverage`),
   * since their vaults are not this client's to read; a server without
   * that read leaves the offer to this client's own reading. The account is
   * read before anything is judged, so the resolution stays `resolving`
   * until it is.
   * Returns `"ready"` when the agent can be used immediately,
   * or `"needsEnvVars"` when the caller should present {@link AgentEnvForm}.
   * A resolution that a newer one (or {@link reset}) overtakes still returns
   * its answer, but leaves `state` to the newer one. The hook starts newer
   * ones itself (when My vault's read lands, when the conversation's vaults
   * change), so the answer can be stale by the time it arrives: `state` is
   * the truth, and a caller that acts on the agent being ready (hands it to
   * a conversation, lets a message go) reads `state`, never this answer.
   */
  readonly resolveAgent: (ref: ResourceRef) => Promise<AgentSetupResult>;

  /**
   * Complete the env var collection flow for the pending agent: the values
   * are saved in My vault, the one place a value the person types goes,
   * and the agent is resolved again over the conversation's vault choice,
   * counting what the save wrote. A conversation that includes My vault
   * resolves `ready` (`{ mode: "saved" }`); one that leaves it out stays
   * in `needsEnvVars` until it includes My vault, which the composer does
   * for the person who may change the conversation's vaults.
   *
   * Must only be called when `state.status === "needsEnvVars"`.
   */
  readonly submitEnvVars: (
    values: Record<string, EnvVarInput>,
  ) => Promise<AgentSetupResult>;

  /**
   * Record that one of the pending sign-ins completed (the row's own
   * sign-in landed, in My vault or in the shared vault `signInVaults`
   * offered), by the address it saved its login at. When it was the last
   * one, the agent is resolved again through {@link resolveAgent}, which
   * now finds the login and lands in `ready` or in `needsEnvVars` for its
   * variables alone.
   *
   * Must only be called when `state.status === "needsEnvVars"`.
   */
  readonly signInCompleted: (address: string) => Promise<void>;

  /** Clear the error without changing the current phase. */
  readonly clearError: () => void;

  /** Reset to `idle` state, clearing all phase data and errors. */
  readonly reset: () => void;
}

/**
 * Layer 2 behavior hook that encapsulates the agent selection,
 * vault resolution, and secret delivery routing flow.
 *
 * When a user picks an agent in the {@link AgentPicker}, this hook
 * determines whether a run of the agent requires credentials (via the
 * `env` declarations of the agent and of each subagent it lists, and the
 * servers and plugins they use), checks what the user has already saved in their
 * vaults, and either reports the agent as ready or
 * identifies the missing variables so the caller can render
 * {@link AgentEnvForm}.
 *
 * A value the person types is saved in My vault ({@link submitEnvVars});
 * a conversation never carries values of its own.
 *
 * State is managed by a `useReducer` state machine with five phases:
 * `idle → resolving → needsEnvVars → submitting → ready`.
 *
 * Composes {@link useMyVault} for My vault
 * operations and calls the Stigmer client directly for the agent, its
 * subagents at the versions it pins, and the plugins they list.
 *
 * Pass `null` as `org` to disable all operations (stable no-op).
 *
 * @param org - Organization id (a slug is also accepted). Pass `null` to disable.
 * @param poolKeys - Optional set of env-var keys filled elsewhere (the
 *   platform's own keys, which the runner sets). Agents whose `env` keys
 *   are fully covered by `poolKeys` and the vaults the run reads
 *   auto-resolve to `ready` without prompting. Reactive — when `poolKeys`
 *   changes, `needsEnvVars` is re-evaluated.
 * @param conversationVaults - The vaults the conversation uses (its
 *   sender's My vault when included, then the listed vaults). Only what
 *   they hold counts as saved, and a login in My vault counts only when
 *   My vault is included. Omitted, the run is taken to read My vault
 *   alone. Reactive — when the choice changes, an agent already resolved
 *   is resolved again over it.
 *
 * @example
 * ```tsx
 * function StartReporter({ onReady }: { onReady: () => void }) {
 *   const { resolveAgent, submitEnvVars } = useAgentSetup("acme");
 *   const [missing, setMissing] = useState<EnvVarFormVariable[]>([]);
 *   const start = async () => {
 *     const result = await resolveAgent({ org: "acme", slug: "variance-reporter" });
 *     if (result.status === "needsEnvVars") setMissing(result.missingVariables);
 *     else onReady();
 *   };
 *   if (missing.length === 0) return <button onClick={start}>Start</button>;
 *   // The values are saved in My vault; the agent is then ready.
 *   return <AgentEnvForm agentName="Variance reporter" variables={missing} onSubmit={(values) => submitEnvVars(values).then(onReady)} />;
 * }
 * ```
 */
export function useAgentSetup(
  org: string | null,
  poolKeys?: Set<string>,
  conversationVaults: ConversationVaults = MY_VAULT_ONLY,
): UseAgentSetupReturn {
  const stigmer = useStigmer();
  const myVault = useMyVault(org);
  // The organizations a mounted provider holds, for naming the run's own by
  // id; without one, a resolution reads the caller's (organizationIdOf).
  const knownOrgs = useKnownOrgs();
  // Keyed by content: hosts pass a fresh choice per render, and the
  // callbacks below must not churn with it.
  const vaultsKey = conversationVaultsKey(conversationVaults);
  const choice = useMemo<ConversationVaults>(() => conversationVaults, [vaultsKey]);

  const [state, dispatch] = useReducer(agentSetupReducer, INITIAL_STATE);

  // The addresses the host's page fills with its signed-in user's own token
  // before every send (`AgentChat`'s `toolTokens`): an app user is never
  // offered a sign-in there. The set keeps its identity while the host's
  // keys do.
  const hostAddresses = useToolTokens()?.addresses ?? NO_HOST_ADDRESSES;
  // The addresses whose host function the console has said is unused,
  // each said once.
  const toldUnusedRef = useRef(new Set<string>());

  // My vault as last known: the read's answer, or, right after a save here,
  // the vault the write returned, which is newer than the read until the
  // reload the write starts lands. A resolution reads it when it runs, so
  // one started between the save and that reload counts what was saved.
  const latestMyVaultRef = useRef<{ readonly read: Vault | null; readonly current: Vault | null }>({
    read: myVault.vault,
    current: myVault.vault,
  });
  if (latestMyVaultRef.current.read !== myVault.vault) {
    latestMyVaultRef.current = { read: myVault.vault, current: myVault.vault };
  }

  // The latest resolution's number. An answer that lands after a newer
  // resolution started (the vault pick changed meanwhile) or after a reset
  // judged vaults that no longer apply, so it never reaches the state.
  const resolutionRef = useRef(0);

  const clearError = useCallback(() => dispatch({ type: "CLEAR_ERROR" }), []);
  const reset = useCallback(() => {
    resolutionRef.current += 1;
    dispatch({ type: "RESET" });
  }, []);

  // -------------------------------------------------------------------------
  // resolveAgent
  // -------------------------------------------------------------------------

  const resolveAgent = useCallback(
    async (ref: ResourceRef): Promise<AgentSetupResult> => {
      if (!org) {
        throw new Error(
          "useAgentSetup: cannot resolve agent when org is null.",
        );
      }

      dispatch({ type: "RESOLVE_START", agentRef: ref });
      const turn = ++resolutionRef.current;
      const settle: typeof dispatch = (action) => {
        if (turn === resolutionRef.current) dispatch(action);
      };

      const coveredKeys = new Set(poolKeys ?? []);

      try {
        const [agent, orgId, appUser] = await Promise.all([
          stigmer.agent.getByReference(ref),
          // An embedded chat names its organization by slug; the agent names it by id.
          organizationIdOf(stigmer, org, knownOrgs),
          isAppUser(stigmer),
        ]);
        const agentName = agent.metadata?.name ?? ref.slug;

        // Sign-ins first: an agent whose plugin server that signs in has no
        // login is not ready however its variables stand. Nothing is
        // created here; when the last sign-in lands, `signInCompleted`
        // resolves again and the branches below run with the login in place. The variables those
        // sign-ins fill leave the declarations here and are never typed.
        // The run reads exactly the vaults the conversation uses, read
        // once here for its logins and its secret names alike: My vault
        // first when included, unless the agent or a subagent it lists is
        // of another organization, whose runs never read it; then the
        // listed vaults. A My vault listed by reference is My vault all
        // the same: such a run skips it, as the server does.
        const agentOrg = agent.metadata?.org ?? "";
        const foreign = agentOrg !== orgId || subagentOrgs(agent.spec, agentOrg).some((subagentOrg) => subagentOrg !== orgId);
        const readsMyVault = choice.includeMyVault && !foreign;
        const readable = await readableVaults(
          stigmer,
          choice.vaults.map((v) => ({ org: v.org || org, slug: v.slug })),
        );
        const listed = foreign ? readable.filter((vault) => !isMyVault(vault)) : readable;
        const mine = latestMyVaultRef.current.current;
        const readVaults = readsMyVault && mine !== null ? [mine, ...listed] : listed;
        // An app user's run reads My vault's logins alone (their sign-ins);
        // its secrets fill nothing. It also reads the organization's
        // embedding settings' vaults, which only the server can see: what
        // they fill is never offered or asked for.
        const loginsOnly = appUser ? mine : null;
        const [reading, embedded] = await Promise.all([
          readServers(stigmer, agent, readVaults),
          appUser ? embeddingCoverageOf(stigmer, agent, orgId) : NO_EMBEDDING_COVERAGE,
        ]);
        const { servers, declarations, signInVariables } = reading;
        // What the host's page fills, for an app user whose run reads My
        // vault alone: only their own turns read the token it writes, and
        // a run that never reads My vault (left out, or carrying another
        // organization's agent) never reads it.
        const hostFills = appUser && readsMyVault ? hostAddresses : NO_HOST_ADDRESSES;
        const pendingSignIns = reading.pendingSignIns.filter(
          ({ server, address }) =>
            !embedded.signInAddresses.has(address) &&
            !embedded.keys.has(toolLoginKeyOf(server) ?? "") &&
            !hostFills.has(address),
        );
        for (const key of embedded.keys) coveredKeys.add(key);
        // The organization's own login stands before the user's own, so the
        // host's token is never read where the embedding settings fill its
        // address: said once, as no failure.
        for (const address of hostFills) {
          if (toldUnusedRef.current.has(address)) continue;
          const organizationFills =
            embedded.signInAddresses.has(address) ||
            servers.some((server) => toolAddressOf(server) === address && embedded.keys.has(toolLoginKeyOf(server) ?? ""));
          if (!organizationFills) continue;
          toldUnusedRef.current.add(address);
          console.warn(
            `Stigmer: your organization's embedding settings already fill ${address}, so the toolTokens function for it is not used: ` +
              "a login the organization set is read before a user's own. Remove that login from the embedding settings' vaults to use your users' tokens.",
          );
        }
        const envDeclarations =
          Object.keys(declarations).length > 0 ? typedDeclarations(declarations, signInVariables) : undefined;
        if (pendingSignIns.length > 0) {
          const existingKeys = keysHeldBy(readVaults, servers, loginsOnly);
          // An app user is never asked for a key: it would be saved where
          // their runs never read it.
          const missingVariables =
            envDeclarations && !appUser ? diffEnv(envDeclarations, existingKeys, coveredKeys) : [];
          // A sign-in must land where the run reads it. A run that never
          // reads My vault reads only the listed vaults, so its sign-ins go
          // to one the person may edit; a run that may read My vault saves
          // there, and the composer includes My vault when it was left out.
          const signInVaults = foreign ? await signInVaultsOf(stigmer, listed) : MY_VAULT;
          settle({
            type: "RESOLVE_NEEDS_ENV",
            agentRef: ref,
            agentId: agent.metadata!.id,
            agentName,
            missingVariables,
            pendingSignIns,
            signInVaults,
          });
          return {
            status: "needsEnvVars",
            agentRef: ref,
            agentName,
            missingVariables,
            pendingSignIns,
            signInVaults,
          };
        }

        // No env declarations — agent is immediately ready (direct mode).
        // Nor is anything asked of a run carrying another organization's
        // agent: it never reads My vault, so a key saved here would never
        // reach it.
        if (!envDeclarations || Object.keys(envDeclarations).length === 0 || foreign) {
          const resolution: AgentResolution = { mode: "direct" };
          settle({
            type: "RESOLVE_READY",
            agentRef: ref,
            agentName,
            resolution,
          });
          return { status: "ready", agentRef: ref, agentName, resolution };
        }

        // The agent declares keys. Keys already saved where the run reads
        // need nothing.
        const existingKeys = keysHeldBy(readVaults, servers, loginsOnly);
        const savedOnlyMissing = diffEnv(envDeclarations, existingKeys);
        const missingVariables = diffEnv(envDeclarations, existingKeys, coveredKeys);

        if (savedOnlyMissing.length === 0) {
          const resolution: AgentResolution = { mode: "saved" };
          settle({
            type: "RESOLVE_READY",
            agentRef: ref,
            agentName,
            resolution,
          });
          return { status: "ready", agentRef: ref, agentName, resolution };
        }

        if (missingVariables.length === 0 || appUser) {
          // Keys filled elsewhere (the platform's own) cover the rest. Nor is
          // an app user asked, whose runs read only My vault's logins: a key
          // by name is the integrator's to provide, in vaults this client
          // cannot read, so what it cannot see may well be there; the
          // server's refusal names who provides a key that is not.
          const resolution: AgentResolution = { mode: "direct" };
          settle({
            type: "RESOLVE_READY",
            agentRef: ref,
            agentName,
            resolution,
          });
          return { status: "ready", agentRef: ref, agentName, resolution };
        }

        // Missing variables — transition to needsEnvVars.
        settle({
          type: "RESOLVE_NEEDS_ENV",
          agentRef: ref,
          agentId: agent.metadata!.id,
          agentName,
          missingVariables,
          pendingSignIns: [],
          signInVaults: MY_VAULT,
        });
        return {
          status: "needsEnvVars",
          agentRef: ref,
          agentName,
          missingVariables,
          pendingSignIns: [],
          signInVaults: MY_VAULT,
        };
      } catch (err) {
        settle({ type: "ERROR", error: toError(err) });
        throw err;
      }
    },
    [org, knownOrgs, stigmer, poolKeys, choice, hostAddresses],
  );

  // -------------------------------------------------------------------------
  // Vault re-evaluation — resolve again when the conversation's vault choice changes
  // -------------------------------------------------------------------------

  // Which vaults a run reads decides what counts as saved and which
  // sign-ins are owed, so an agent already resolved is resolved again over
  // the new pick. Keyed by content: only a change of vaults does this.
  const stateRef = useRef(state);
  stateRef.current = state;
  const resolvedVaultsKey = useRef(vaultsKey);
  useEffect(() => {
    if (resolvedVaultsKey.current === vaultsKey) return;
    resolvedVaultsKey.current = vaultsKey;
    const current = stateRef.current;
    if (current.status === "idle" || current.status === "submitting") return;
    resolveAgent(current.agentRef).catch(() => {
      // resolveAgent dispatched the error; the panel shows it.
    });
  }, [vaultsKey, resolveAgent]);

  // -------------------------------------------------------------------------
  // My vault re-evaluation — resolve again when My vault's read lands
  // -------------------------------------------------------------------------

  // A conversation that includes My vault counts what it holds, so an agent
  // judged before My vault's read landed (its first load, or the reload a
  // save starts) is judged again over what it holds now. A newer
  // resolution overtakes one still in flight. Nothing is re-judged while a
  // save is under way: the save resolves again itself.
  const judgedMyVault = useRef(myVault.vault);
  useEffect(() => {
    if (judgedMyVault.current === myVault.vault) return;
    judgedMyVault.current = myVault.vault;
    if (!choice.includeMyVault) return;
    const current = stateRef.current;
    if (current.status === "idle" || current.status === "submitting") return;
    resolveAgent(current.agentRef).catch(() => {
      // resolveAgent dispatched the error; the panel shows it.
    });
  }, [myVault.vault, choice.includeMyVault, resolveAgent]);

  // -------------------------------------------------------------------------
  // Pool re-evaluation — auto-resolve needsEnvVars when pool changes
  // -------------------------------------------------------------------------

  const agentMissingVars =
    state.status === "needsEnvVars" ? state.missingVariables : null;

  useEffect(() => {
    if (!poolKeys || poolKeys.size === 0) return;
    if (!agentMissingVars) return;

    const stillMissing = agentMissingVars.filter(
      (v) => !poolKeys.has(v.key),
    );

    // Dispatch only when the pool covered something. The reducer stores the
    // array it is given, so dispatching an unchanged list would hand this
    // effect a new dependency and run it again, without end: the pool always
    // holds the system keys, so this effect runs for every agent that
    // declares a variable My vault lacks.
    if (stillMissing.length === agentMissingVars.length) return;

    dispatch({ type: "POOL_RESOLVE", missingVariables: stillMissing });
  }, [poolKeys, agentMissingVars]);

  // -------------------------------------------------------------------------
  // submitEnvVars
  // -------------------------------------------------------------------------

  const submitEnvVars = useCallback(
    async (
      values: Record<string, EnvVarInput>,
    ): Promise<AgentSetupResult> => {
      if (state.status !== "needsEnvVars") {
        throw new Error(
          "useAgentSetup: submitEnvVars requires state.status === 'needsEnvVars'. " +
            `Current status is '${state.status}'. Call resolveAgent() first ` +
            "and ensure it returned status 'needsEnvVars'.",
        );
      }
      if (!org) {
        throw new Error(
          "useAgentSetup: cannot submit env vars when org is null.",
        );
      }
      if (state.pendingSignIns.length > 0) {
        throw new Error(
          "useAgentSetup: submitEnvVars requires every pending sign-in to have completed. " +
            `Still pending: ${state.pendingSignIns.map((signIn) => signIn.name).join(", ")}. ` +
            "Call signInCompleted(address) as each lands; the agent is resolved again when the last one does.",
        );
      }

      const { agentRef } = state;
      dispatch({ type: "SUBMIT_START" });

      let saved: Vault;
      try {
        saved = await myVault.setSecrets(valuesOf(values));
      } catch (err) {
        dispatch({ type: "ERROR", error: toError(err) });
        throw err;
      }
      // Judged again over the conversation's own choice, counting what the
      // save wrote before the reload it starts lands: a conversation that
      // leaves My vault out is not ready because a key landed there.
      latestMyVaultRef.current = { read: latestMyVaultRef.current.read, current: saved };
      return resolveAgent(agentRef);
    },
    [org, myVault, state, resolveAgent],
  );

  // A sign-in saved into My vault by the row's own hook postdates this
  // hook's read of My vault: My vault is read again before the agent is,
  // and the reload is started for every other reader. (A listed vault,
  // where a run that never reads My vault saves, is read fresh by every
  // resolution.)
  const refetchMyVault = myVault.refetch;
  const refreshMyVault = useCallback(async (): Promise<void> => {
    if (!org) return;
    try {
      const fresh = await stigmer.vault.getMine(create(GetMyVaultInputSchema, { org }));
      latestMyVaultRef.current = { read: latestMyVaultRef.current.read, current: fresh };
    } catch {
      // Unreadable now: the resolution judges what was read before.
    }
    refetchMyVault();
  }, [org, stigmer, refetchMyVault]);

  const signInCompleted = useCallback(
    async (address: string): Promise<void> => {
      if (state.status !== "needsEnvVars") return;
      const remaining = state.pendingSignIns.filter((signIn) => signIn.address !== address);
      if (remaining.length === state.pendingSignIns.length) return;
      dispatch({ type: "SIGN_IN_COMPLETED", address });
      if (remaining.length === 0) {
        await refreshMyVault();
        try {
          await resolveAgent(state.agentRef);
        } catch {
          // resolveAgent dispatched the error; the panel shows it.
        }
      }
    },
    [state, resolveAgent, refreshMyVault],
  );

  return { state, resolveAgent, submitEnvVars, signInCompleted, clearError, reset };
}
