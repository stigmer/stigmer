"use client";

/**
 * Whether the keys an agent's run reads are held by the vaults an eval run
 * names, judged before Run is pressed, by the rule a conversation's
 * composer keeps (`agent/useAgentSetup.ts` over a vault choice): every key
 * the agent and its subagents declare, and every sign-in their tools need,
 * counted from the vaults picked. An eval run reads shared vaults only,
 * never the starter's My vault (`EvalRunSpec.vaults`), so My vault is
 * left out of the choice.
 *
 * Without this, a run whose agent needs a key no picked vault holds starts,
 * and every try is refused by the server seconds later; the form names
 * the key first and holds Run.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ResourceRef } from "@stigmer/client";
import type { McpServerEntry } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import type { Vault } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { useAgentSetup, type AgentSetupState } from "../agent/useAgentSetup.js";
import { vaultLoginServes } from "../vault/address.js";

/** One thing the agent's runs read from a vault: a key by its name, or a sign-in to a server. */
export interface EvalRunKeyNeed {
  /** How it is said: the key's name, or "a sign-in to <server>". */
  readonly words: string;
  /** The key's name, for a key. */
  readonly key?: string;
  /** The server, for a sign-in. */
  readonly server?: McpServerEntry;
}

/** {@link useEvalRunKeys}'s answer. */
export interface EvalRunKeys {
  /** The agent's runs read keys or sign-ins, so the run needs vaults: the Keys row is shown, not folded away. */
  readonly declares: boolean;
  /** What no picked vault holds yet: key names, and "a sign-in to <server>"; empty when nothing is owed. */
  readonly missing: readonly string[];
  /** Everything the agent's runs read from a vault, judged with none picked: what each vault's row says it holds of. */
  readonly needs: readonly EvalRunKeyNeed[];
  /** Whether the answer is still being worked out (the agent and the vaults read). */
  readonly judging: boolean;
  /**
   * Whether what the agent's runs need is known: once judged, it stays known
   * while a new vault pick is judged. Until then nothing may be said of it,
   * neither that it needs a key nor that it needs none.
   */
  readonly known: boolean;
  /** Why what it needs couldn't be read (the agent, its plugins or the vaults); `null` otherwise. */
  readonly unread: Error | null;
}

/** What a setup state owes, or `undefined` while it isn't judged yet. */
export function owedBy(
  state: AgentSetupState,
): { readonly declares: boolean; readonly missing: readonly string[]; readonly owed: readonly EvalRunKeyNeed[] } | undefined {
  if (state.status === "needsEnvVars" || state.status === "submitting") {
    const owed: EvalRunKeyNeed[] = [
      ...state.missingVariables.filter((variable) => variable.optional !== true).map((variable) => ({ words: variable.key, key: variable.key })),
      ...state.pendingSignIns.map((signIn) => ({ words: `a sign-in to ${signIn.name}`, server: signIn.server })),
    ];
    return { declares: owed.length > 0, missing: owed.map((need) => need.words), owed };
  }
  // "saved": the picked vaults hold what it declares; "direct": it needs nothing of them.
  if (state.status === "ready") return { declares: state.resolution.mode === "saved", missing: [], owed: [] };
  return undefined;
}

/**
 * What one vault holds of what the agent's runs need, as its row says it:
 * "Holds LEDGER_API_TOKEN and a sign-in to ledger", "Holds no key this
 * agent needs", or nothing when the agent needs none.
 */
export function heldWordsOf(vault: Vault, needs: readonly EvalRunKeyNeed[]): string {
  if (needs.length === 0) return "";
  const secrets = vault.spec?.secrets ?? {};
  const connections = vault.spec?.connections ?? {};
  const held = needs.filter((need) =>
    need.key !== undefined ? Object.hasOwn(secrets, need.key) : vaultLoginServes(connections, need.server),
  );
  return held.length === 0 ? "Holds no key this agent needs" : `Holds ${keysListWords(held.map((need) => need.words))}`;
}

/**
 * @param agent  The agent the run is of, by reference; `null` for a plugin's run, which asks nothing.
 * @param vaults The shared vaults the run names, in order.
 */
export function useEvalRunKeys(agent: ResourceRef | null, vaults: readonly ResourceRef[]): EvalRunKeys {
  const choice = useMemo(() => ({ includeMyVault: false, vaults }), [vaults]);
  const setup = useAgentSetup(agent?.org ?? null, undefined, choice);
  const { resolveAgent } = setup;
  const org = agent?.org ?? "";
  const slug = agent?.slug ?? "";
  // The hook resolves again by itself when the vaults change, so the agent
  // is asked for here only when it is a new one.
  const askedRef = useRef("");
  useEffect(() => {
    const key = `${org}/${slug}`;
    if (org === "" || slug === "" || askedRef.current === key) return;
    askedRef.current = key;
    // The hook keeps the answer in its state; a failed read leaves Run as it was.
    resolveAgent({ org, slug }).catch(() => undefined);
  }, [org, slug, resolveAgent]);

  const owed = agent === null ? { declares: false, missing: [], owed: [] } : owedBy(setup.state);
  // What it needs with no vault picked is everything it needs; the form opens with none,
  // so the first answer judged with none is kept for the rows' "Holds".
  const [needs, setNeeds] = useState<readonly EvalRunKeyNeed[]>([]);
  const owedNow = owed?.owed;
  // The words name each need, so the list is kept again only when what it says changes.
  const owedKey = owedNow === undefined || vaults.length > 0 ? null : owedNow.map((need) => need.words).join("\n");
  const owedRef = useRef(owedNow);
  owedRef.current = owedNow;
  useEffect(() => {
    if (owedKey !== null && owedRef.current !== undefined) setNeeds(owedRef.current);
  }, [owedKey]);
  // Once known, whether it declares keys holds while a new vault pick is judged,
  // so the row doesn't fold away and back.
  const [declared, setDeclared] = useState<boolean | undefined>(undefined);
  const declaresNow = owed?.declares;
  useEffect(() => {
    if (declaresNow !== undefined) setDeclared(declaresNow);
  }, [declaresNow]);
  const unread = owed === undefined && setup.state.status === "resolving" ? setup.state.error : null;
  return {
    declares: declaresNow ?? declared ?? false,
    missing: owed?.missing ?? [],
    needs,
    judging: owed === undefined && setup.state.status === "resolving" && setup.state.error === null,
    known: owed !== undefined || declared !== undefined,
    unread,
  };
}

/** "Needs LEDGER_API_TOKEN: no vault you picked holds it", or the same for several. */
export function missingKeysWords(missing: readonly string[]): string {
  if (missing.length === 0) return "";
  return `Needs ${keysListWords(missing)}: no vault you picked holds ${missing.length === 1 ? "it" : "them"}.`;
}

/** What is owed, listed: "A", "A and B", "A, B and C". */
export function keysListWords(missing: readonly string[]): string {
  return missing.length <= 1 ? (missing[0] ?? "") : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
}
