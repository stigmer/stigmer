// How runInTerminal watches the run it started, and stigmer-ink the session it
// was given, through the view they render, without a second stream:
// SessionView reports every change of its turns, a session that fails to load
// and events the server refuses. The run reads its own turn from them; the
// watch, the newest one.
// Internal to the kit (not exported from the package root).

import { createContext } from "react";
import type { Turn } from "@stigmer/client";

/** What a watcher hears from a SessionView below it. */
export interface TurnWatch {
  /** The conversation's turns, each time they change, and whether some are missing: still loading, or refused. */
  readonly onTurns: (turns: readonly Turn[], turnsMissing: boolean) => void;
  /** The session could not be loaded. */
  readonly onLoadError: (error: Error) => void;
  /** The session's events ended for good, told after the turns they brought. */
  readonly onStreamError?: (error: Error) => void;
}

export const TurnWatchContext = createContext<TurnWatch | null>(null);
