// The desktop's mark on a session still running in the background: its
// runner worker is alive while you look at something else. Drawn on a
// session's row wherever your sessions are listed (the sidebar's Recents,
// Conversations' Yours).

import { useCallback, useMemo, type ReactNode } from "react";
import type { RecentActivityEntry } from "@stigmer/react-sdk";
import { useRunner } from "../hooks/EmbeddedRunnerContext";

/**
 * The row accessory for your sessions: the pulsing dot on each session
 * running in the background, never on the one being viewed. With the
 * runner's deferred teardown, a worker stays up only while a run is in
 * flight, so "worker alive and not viewed" is "running in the background".
 * The callback is stable while that set is, so memoized rows re-render only
 * when it changes.
 */
export function useBackgroundRunAccessory(
  activeSessionId: string | null,
): (entry: RecentActivityEntry) => ReactNode {
  const { activeSessions } = useRunner();
  const background = useMemo(
    () => new Set(activeSessions.filter((id) => id !== activeSessionId)),
    [activeSessions, activeSessionId],
  );
  return useCallback(
    (entry: RecentActivityEntry) => (background.has(entry.id) ? <BackgroundRunDot /> : null),
    [background],
  );
}

/**
 * Pulsing dot shown on a session's row whose run is still running in the
 * background (its session worker is kept alive by an in-flight activity even
 * though the user navigated away).
 *
 * No `title` here: a compact row's house tooltip already owns hover, and a
 * native title on the dot would fight it with a second, OS-styled popup.
 * The `aria-label` carries the name for screen readers.
 */
export function BackgroundRunDot() {
  return (
    <span role="status" aria-label="Running in background" className="relative mt-1 flex size-2 shrink-0">
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-75" />
      <span className="relative inline-flex size-2 rounded-full bg-primary" />
    </span>
  );
}
