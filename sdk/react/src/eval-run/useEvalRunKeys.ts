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
import { useAgentSetup, type AgentSetupState } from "../agent/useAgentSetup.js";

/** {@link useEvalRunKeys}'s answer. */
export interface EvalRunKeys {
  /** The agent's runs read keys or sign-ins, so the run needs vaults: the Keys row is shown, not folded away. */
  readonly declares: boolean;
  /** What no picked vault holds yet: key names, and "a sign-in to <server>"; empty when nothing is owed. */
  readonly missing: readonly string[];
  /** Whether the answer is still being worked out (the agent and the vaults read). */
  readonly judging: boolean;
}

/** What a setup state owes, or `undefined` while it isn't judged yet. */
export function owedBy(state: AgentSetupState): { readonly declares: boolean; readonly missing: readonly string[] } | undefined {
  if (state.status === "needsEnvVars" || state.status === "submitting") {
    const missing = [
      ...state.missingVariables.filter((variable) => variable.optional !== true).map((variable) => variable.key),
      ...state.pendingSignIns.map((signIn) => `a sign-in to ${signIn.name}`),
    ];
    return { declares: missing.length > 0, missing };
  }
  // "saved": the picked vaults hold what it declares; "direct": it needs nothing of them.
  if (state.status === "ready") return { declares: state.resolution.mode === "saved", missing: [] };
  return undefined;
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

  const owed = agent === null ? { declares: false, missing: [] } : owedBy(setup.state);
  // Once known, whether it declares keys holds while a new vault pick is judged,
  // so the row doesn't fold away and back.
  const [declared, setDeclared] = useState(false);
  const declaresNow = owed?.declares;
  useEffect(() => {
    if (declaresNow !== undefined) setDeclared(declaresNow);
  }, [declaresNow]);
  return {
    declares: declaresNow ?? declared,
    missing: owed?.missing ?? [],
    judging: owed === undefined && setup.state.status === "resolving" && setup.state.error === null,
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
