"use client";

// A host's tool tokens: the signed-in user's own token for each of the
// host's tool servers, written as that user's own login before every
// request that starts work on a turn.
//
// Why a write, and why before each request: a turn's values are read by
// the runner when each piece of the turn's work starts, from the vaults as
// they are at that moment (the server's `domain/vault/values.ts`), and the
// server keeps no copy between. An app user's own turn reads the logins in
// their own My vault last, each only for the tool at the login's address
// (the server's `domain/vault/resolve.ts`, its fifth source). So the
// user's current token, saved there just before a message is sent or an
// approval answered, is what the tool receives for the work that request
// starts, and no other person's turn ever reads it. A token handed with the
// message instead would have to wait on the server until the runner asked,
// which can be hours across an approval.
//
// Each write replaces the last one in place; nothing renews a token written
// this way (only a sign-in's login is renewed), so an expired token reaches
// the tool server as it is and the server's refusal is the turn's answer.
//
// The context is read by the four hooks that start work on a turn
// (`useCreateRun`, `useAnswerToolUse`, `useAnswerCustomToolUse`,
// `useRunActions`' resume and recover) and by the React kit's setup, which
// offers no sign-in for an address the host fills.

import { createContext, useContext } from "react";

/**
 * Returns the signed-in user's current token for one of your tool
 * servers: a string, or a promise of one. Called before every message the
 * user sends and every answer that resumes a turn, so return the token as
 * it is now (your auth library's `getAccessToken()`, or a fetch to your own
 * backend with the user's session).
 */
export type ToolTokenGetter = () => string | Promise<string>;

/**
 * Your tool servers' token functions, keyed by the address your agent
 * dials each server at (`"https://api.acme.com/mcp"`). An address matches
 * as a saved login does: scheme and host in any case, a default port, a
 * trailing slash, a query or a fragment make no difference; the path does.
 */
export type ToolTokens = Readonly<Record<string, ToolTokenGetter>>;

/**
 * A send that did not happen because one of the host's token functions
 * threw or gave no token. Nothing was sent: not the message, not the
 * answer, not any token. `message` is written for the person in front of
 * the chat, who reads it where the send failed; `address` names the tool
 * server whose function failed, and `cause` is what it threw, if it threw.
 * The token itself is never part of it.
 */
export class ToolTokenUnavailableError extends Error {
  /** The tool server whose token function failed, as the host keyed it. */
  readonly address: string;

  constructor(address: string, cause?: unknown) {
    super("Your sign-in to this app's tools could not be read, so nothing was sent. Try again, or sign in to the app again.", {
      cause,
    });
    this.name = "ToolTokenUnavailableError";
    this.address = address;
  }
}

/**
 * What {@link ToolTokensContext} holds: the addresses the host fills,
 * normalized, and the one function that writes their current tokens.
 *
 * @internal The React kit's and react-core's own plumbing.
 */
export interface ToolTokensValue {
  /** The normalized addresses of the host's tool servers. */
  readonly addresses: ReadonlySet<string>;
  /**
   * Calls each token function, then writes each token as the signed-in
   * app user's own login at its address. Resolves at once for an account
   * that is not an app user. Rejects with {@link ToolTokenUnavailableError}
   * before any write when a function fails, or with the server's error when
   * a write is refused.
   */
  readonly refresh: () => Promise<void>;
}

/**
 * The host's tool tokens for the conversation below, or `null` where none
 * were given.
 *
 * @internal Provided by `ToolTokensProvider`.
 */
export const ToolTokensContext = createContext<ToolTokensValue | null>(null);

/**
 * The host's tool tokens from the nearest `ToolTokensProvider`, or `null`.
 *
 * @internal
 */
export function useToolTokens(): ToolTokensValue | null {
  return useContext(ToolTokensContext);
}

/**
 * Runs `send` after the host's tool tokens are written, or at once where
 * none were given: the one order every hook that starts work on a turn
 * keeps.
 *
 * @internal
 */
export async function withToolTokens<T>(tokens: ToolTokensValue | null, send: () => Promise<T>): Promise<T> {
  if (tokens !== null) await tokens.refresh();
  return send();
}
