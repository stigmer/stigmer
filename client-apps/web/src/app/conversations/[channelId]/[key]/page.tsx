/**
 * Channel conversation route: a no-op placeholder.
 *
 * `AppShell` draws the Conversations area, which reads the real segments
 * from the browser URL through the app navigation provider (the
 * `/sessions/[id]` convention). `generateStaticParams` exists so
 * `next export` produces an SPA fallback file for deep-linked
 * conversation paths.
 */
export async function generateStaticParams() {
  return [{ channelId: "__placeholder__", key: "__placeholder__" }];
}

export default function ConversationDetailRoute() {
  return null;
}
