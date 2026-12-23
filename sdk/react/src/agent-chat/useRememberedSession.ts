"use client";

// What this tab remembers for one chat, read once and kept for the life of
// the chat: another chat for the same agent on the page writes the same
// entry, and must not move this one. The read goes through
// `useSyncExternalStore` with "nothing" as the server's answer, so a page
// drawn on the server hydrates to what the server drew and the entry is
// taken up right after.

import { useCallback, useState, useSyncExternalStore } from "react";
import type { AgentChatAgentRef } from "./agent-chat-state.js";
import { readRememberedSession, writeRememberedSession, type RememberedSession } from "./rememberedSession.js";

/** What {@link useRememberedSession} returns. */
export interface UseRememberedSessionReturn {
  /** The conversation to reopen, until {@link settle} is called; `null` when there is none. */
  readonly toReopen: RememberedSession | null;
  /** The remembered conversation was answered for (opened, or not): it is not offered again. */
  readonly settle: () => void;
  /** Remembers a conversation, or forgets it with `null`. Does nothing while disabled. */
  readonly remember: (session: RememberedSession | null) => void;
}

const neverChanges = () => () => {};
const nothing = () => null;

/** The conversation this tab remembers for `agent` in `org`, while `enabled`. */
export function useRememberedSession(enabled: boolean, org: string, agent: AgentChatAgentRef): UseRememberedSessionReturn {
  const [readOnce] = useState(() => {
    let entry: RememberedSession | null | undefined;
    return () => (entry === undefined ? (entry = readRememberedSession(org, agent)) : entry);
  });
  const entry = useSyncExternalStore(neverChanges, enabled ? readOnce : nothing, nothing);
  const [settled, setSettled] = useState(false);
  const settle = useCallback(() => setSettled(true), []);
  const { org: agentOrg, slug } = agent;
  const remember = useCallback(
    (session: RememberedSession | null) => {
      if (enabled) writeRememberedSession(org, { org: agentOrg, slug }, session);
    },
    [enabled, org, agentOrg, slug],
  );
  return { toReopen: settled ? null : entry, settle, remember };
}
