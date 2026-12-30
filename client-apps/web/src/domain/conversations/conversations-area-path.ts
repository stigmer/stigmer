// Which paths the Conversations area draws, and which of its two lists an
// address names. Pure, so the shell can route on it without loading the
// area, and both are pinned on their own.

import type { ConversationsList } from "@stigmer/react-sdk/console";

/** True for the paths the area draws: the session zone and `/conversations…`. */
export function isConversationsAreaPath(pathname: string, isSessionZone: boolean): boolean {
  return isSessionZone || pathname === "/conversations" || pathname.startsWith("/conversations/");
}

/**
 * The list an address names, or `null` when it names none: a new session
 * or a session names Yours, a channel conversation names From channels,
 * and a plain `/conversations` names whatever its `?list=` says.
 */
export function namedConversationsList(
  pathname: string,
  search: string,
  isSessionZone: boolean,
): ConversationsList | null {
  if (isSessionZone) return "yours";
  if (pathname.startsWith("/conversations/") && pathname.length > "/conversations/".length) return "channels";
  const list = new URLSearchParams(search).get("list");
  return list === "yours" || list === "channels" ? list : null;
}
