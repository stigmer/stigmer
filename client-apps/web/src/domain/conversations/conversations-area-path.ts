// Which paths the web console's Conversations area draws. Pure, so the
// shell can route on it without loading the area. Which list an address
// names is the kit's (`conversationsListForAddress`), shared with the
// desktop app.

/** True for the paths the area draws: the session zone and `/conversations…`. */
export function isConversationsAreaPath(pathname: string, isSessionZone: boolean): boolean {
  return isSessionZone || pathname === "/conversations" || pathname.startsWith("/conversations/");
}
