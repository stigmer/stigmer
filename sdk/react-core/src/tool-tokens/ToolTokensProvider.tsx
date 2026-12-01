"use client";

// The provider behind `AgentChat`'s `toolTokens`, and the same seam for a
// chat built on react-core's hooks alone: it binds the host's token
// functions to the organization the conversation runs in and gives the
// hooks below one `refresh` (./tool-tokens.ts says why a write, and why
// before each request).
//
// What it decides once, not on every send:
// - which keys are addresses: each key is normalized by the server's rule
//   when the keys change; a key the server would refuse is named in the
//   console and never written;
// - whether the signed-in account is an app user, kept once it is: only an
//   app user's own turns read these logins, so for anyone else (a person
//   signed in to Stigmer itself, testing the page) the console says so once
//   and nothing is written to their own vault. A "no" is asked again at the
//   next send, since a failed read answers "no" too, and one failure must
//   never stop the writes for the rest of the page's life.
//
// What it does on every send: calls every function (the latest the host
// rendered), then writes every token. Nothing is cached in the page: a
// login removed elsewhere (settings, another tab) is written again by the
// next send rather than silently skipped.

import { useCallback, useContext, useMemo, useRef, type ReactNode } from "react";
import type { Stigmer } from "@stigmer/client";
import { isAppUser } from "../agent/appUser.js";
import { StigmerContext } from "../context.js";
import { normalizeAddress } from "../vault/address.js";
import {
  ToolTokensContext,
  ToolTokenUnavailableError,
  type ToolTokenGetter,
  type ToolTokens,
  type ToolTokensValue,
} from "./tool-tokens.js";

/** Props for {@link ToolTokensProvider}. */
export interface ToolTokensProviderProps {
  /**
   * The organization the conversations below run in, by slug or id: the
   * one whose My vault the signed-in user's turns read.
   */
  readonly org: string;
  /** Your tool servers' token functions, keyed by address (see {@link ToolTokens}). */
  readonly tokens: ToolTokens;
  readonly children?: ReactNode;
}

/** One host key the server's address rule accepts. */
interface ToolTokenEntry {
  /** The key as the host wrote it, which every console line names. */
  readonly key: string;
  /** The address the login is saved at. */
  readonly address: string;
}

/**
 * Hands the signed-in user's own token for each of your tool servers to
 * every conversation below, before every message and every answer that
 * resumes a turn. `AgentChat` mounts it for its `toolTokens`; mount it
 * yourself above a chat you build on react-core's hooks.
 *
 * Only an app user's turns read these tokens (a user your backend signs in
 * to Stigmer), each only for the tool server at its address and only for
 * their own conversations. Each token is kept sealed in that user's own My
 * vault in `org`, replaced by the next send and never renewed. A function
 * that throws or gives no token fails the send with
 * {@link ToolTokenUnavailableError}, and nothing is sent.
 *
 * @example
 * ```tsx
 * import type { ReactNode } from "react";
 * import { ToolTokensProvider } from "@stigmer/react-core";
 *
 * declare const auth: { getAccessToken(): Promise<string> };
 *
 * // Above your own chat, built on useCreateRun and the answer hooks.
 * function SupportChat({ children }: { children: ReactNode }) {
 *   return (
 *     <ToolTokensProvider org="acme" tokens={{ "https://api.acme.com/mcp": () => auth.getAccessToken() }}>
 *       {children}
 *     </ToolTokensProvider>
 *   );
 * }
 * ```
 */
export function ToolTokensProvider({ org, tokens, children }: ToolTokensProviderProps) {
  // Nullable: a chat drawn outside a client provider (a gallery, a test)
  // still renders; with no client nothing can be sent, so nothing is written.
  const stigmer = useContext(StigmerContext);
  // The functions the host rendered last: a host passes a new object (and
  // new functions) on every render, and a send calls the current ones.
  const tokensRef = useRef(tokens);
  tokensRef.current = tokens;

  // Keyed by the keys alone, so a new object with the same servers keeps
  // the same addresses (and the setup that reads them does not run again).
  const keysKey = Object.keys(tokens).join("\n");
  const entries = useMemo(() => entriesOf(keysKey === "" ? [] : keysKey.split("\n")), [keysKey]);
  const addresses = useMemo(() => new Set(entries.map((entry) => entry.address)), [entries]);

  // The client that answered "app user"; anything else is asked again.
  const appUserRef = useRef<Stigmer | null>(null);
  const toldNotAppUserRef = useRef(false);

  const refresh = useCallback(async (): Promise<void> => {
    if (entries.length === 0 || stigmer === null) return;
    if (appUserRef.current !== stigmer) {
      if (await isAppUser(stigmer)) appUserRef.current = stigmer;
    }
    if (appUserRef.current !== stigmer) {
      if (!toldNotAppUserRef.current) {
        toldNotAppUserRef.current = true;
        console.warn(
          "Stigmer: toolTokens is set, but the signed-in account is not an app user (a user your backend signs in to Stigmer). " +
            "Only an app user's own turns read these tokens, so none is written.",
        );
      }
      return;
    }
    const current = tokensRef.current;
    // Every token first, so a function that fails sends nothing at all.
    const read = await Promise.all(
      entries.map(async (entry) => ({ address: entry.address, token: await tokenOf(entry.key, current[entry.key]) })),
    );
    await Promise.all(
      read.map(({ address, token }) => stigmer.vault.setConnection({ vault: { org, vault: { case: "mine", value: true } }, address, token })),
    );
  }, [stigmer, org, entries]);

  const value = useMemo<ToolTokensValue>(() => ({ addresses, refresh }), [addresses, refresh]);
  return <ToolTokensContext.Provider value={value}>{children}</ToolTokensContext.Provider>;
}

/**
 * The host's keys the address rule accepts, each once. A key the server
 * would refuse, or a second key for an address already keyed, is named in
 * the console and left out.
 */
function entriesOf(keys: readonly string[]): readonly ToolTokenEntry[] {
  const byAddress = new Map<string, ToolTokenEntry>();
  for (const key of keys) {
    const address = normalizeAddress(key);
    if (address === null || !address.includes("://")) {
      console.error(
        `Stigmer: toolTokens key "${key}" is not a tool server's address (its http or https URL, as your agent dials it); its token is never written.`,
      );
      continue;
    }
    const first = byAddress.get(address);
    if (first !== undefined) {
      console.error(
        `Stigmer: toolTokens keys "${first.key}" and "${key}" are one address (${address}); only "${first.key}"'s token is written.`,
      );
      continue;
    }
    byAddress.set(address, { key, address });
  }
  return [...byAddress.values()];
}

/** The token one host function gives, or {@link ToolTokenUnavailableError}. */
async function tokenOf(key: string, getter: ToolTokenGetter | undefined): Promise<string> {
  let token: unknown;
  try {
    token = await getter?.();
  } catch (error) {
    console.error(`Stigmer: the toolTokens function for ${key} threw, so nothing was sent.`, error);
    throw new ToolTokenUnavailableError(key, error);
  }
  if (typeof token !== "string" || token.trim() === "") {
    console.error(`Stigmer: the toolTokens function for ${key} gave no token, so nothing was sent.`);
    throw new ToolTokenUnavailableError(key);
  }
  return token;
}
