/**
 * The conversation an `AgentChat` with `rememberSession` last showed,
 * remembered in this browser tab, so a reload shows it again.
 *
 * A convenience and nothing more: it lives in `sessionStorage`, which a tab
 * keeps over a reload and drops when it closes, and which no other tab
 * reads. Any failure (blocked storage, a value another version wrote) reads
 * as "nothing remembered" and writes nothing, and a stored value is trusted
 * only as far as its shape. Whose conversation it is isn't kept: the server
 * decides who may open it (`ReopenConversation.tsx`).
 */

import type { AgentChatAgentRef } from "./agent-chat-state.js";

/** The `sessionStorage` key prefix; the organization and the agent follow it. */
export const REMEMBERED_SESSION_STORAGE_KEY = "stigmer:chat:session:v1";

/** What the tab remembers of a conversation. */
export interface RememberedSession {
  readonly sessionId: string;
  /** The last run whose end the person saw, so the popup's button doesn't announce it again. */
  readonly seenRunId: string | null;
}

function keyFor(org: string, agent: AgentChatAgentRef): string {
  return `${REMEMBERED_SESSION_STORAGE_KEY}:${org}:${agent.org}/${agent.slug}`;
}

/** The conversation remembered for `agent` in `org`; `null` when none or unreadable. */
export function readRememberedSession(org: string, agent: AgentChatAgentRef): RememberedSession | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(window.sessionStorage.getItem(keyFor(org, agent)) ?? "null");
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const sessionId: unknown = Reflect.get(parsed, "sessionId");
  const seenRunId: unknown = Reflect.get(parsed, "seenRunId");
  if (typeof sessionId !== "string" || sessionId === "") return null;
  return { sessionId, seenRunId: typeof seenRunId === "string" ? seenRunId : null };
}

/** Remembers `session` for `agent` in `org`; `null` forgets it. */
export function writeRememberedSession(org: string, agent: AgentChatAgentRef, session: RememberedSession | null): void {
  try {
    if (session === null) window.sessionStorage.removeItem(keyFor(org, agent));
    else window.sessionStorage.setItem(keyFor(org, agent), JSON.stringify(session));
  } catch {
    // Storage unavailable or full: the conversation is simply not remembered.
  }
}
