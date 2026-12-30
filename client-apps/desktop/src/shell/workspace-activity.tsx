// The desktop shell's one read of what the frame shows on every page: your
// sessions (the sidebar's Recents and Conversations' Yours draw the same
// list) and how many conversations want a person (the sidebar's badge and
// From channels' count). Read once here, so two places never fetch, poll or
// disagree twice. The web console's twin is its shell's
// `workspace-activity`.

import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import {
  useActiveOrgId,
  useConversationsWantsHumanCount,
  useRecentActivity,
  type UseConversationsWantsHumanCountReturn,
  type UseRecentActivityReturn,
} from "@stigmer/react-sdk";

interface WorkspaceActivity {
  /** Your sessions, newest first (`useRecentActivity`). */
  readonly sessions: UseRecentActivityReturn;
  /** Conversations wanting a person right now (`useConversationsWantsHumanCount`). */
  readonly wantsHuman: UseConversationsWantsHumanCountReturn;
}

const WorkspaceActivityContext = createContext<WorkspaceActivity | null>(null);

const SESSION_PATH_RE = /^\/sessions\/([^/]+)/;

/** The session open at a path, or `null` off a session's address. */
export function sessionIdOfPath(pathname: string): string | null {
  return pathname.match(SESSION_PATH_RE)?.[1] ?? null;
}

/**
 * Reads your sessions and the wants-a-person count once for the whole
 * shell. A session's subject is written by the model a few seconds after it
 * starts, so opening a session reads the list again then, and twice more as
 * the subject lands (8 s and 18 s cover the usual and the slow case without
 * polling).
 */
export function WorkspaceActivityProvider({ children }: { readonly children: ReactNode }) {
  const sessions = useRecentActivity();
  const org = useActiveOrgId();
  const wantsHuman = useConversationsWantsHumanCount(org || null);
  const activeSessionId = sessionIdOfPath(useLocation().pathname);
  const { refetch } = sessions;

  useEffect(() => {
    refetch();
    if (!activeSessionId) return;
    const t1 = setTimeout(refetch, 8_000);
    const t2 = setTimeout(refetch, 18_000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [activeSessionId, refetch]);

  const value = useMemo(() => ({ sessions, wantsHuman }), [sessions, wantsHuman]);
  return <WorkspaceActivityContext.Provider value={value}>{children}</WorkspaceActivityContext.Provider>;
}

/** The shell's read of your sessions and the wants-a-person count. */
export function useWorkspaceActivity(): WorkspaceActivity {
  const value = useContext(WorkspaceActivityContext);
  if (!value) throw new Error("useWorkspaceActivity must be used within <WorkspaceActivityProvider>");
  return value;
}
