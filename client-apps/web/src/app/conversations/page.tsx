/**
 * Conversations route: a no-op placeholder.
 *
 * The Conversations area is rendered by `AppShell`, which draws it for
 * `/conversations…` and the session zone alike, so moving between a session
 * and a channel conversation never remounts the area. The route exists so
 * static export produces `/conversations.html` for nginx to serve.
 */
export default function ConversationsRoute() {
  return null;
}
