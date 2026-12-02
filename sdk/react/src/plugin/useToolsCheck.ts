"use client";

/**
 * The state of one "Check tools": the tools a server listed the last time it
 * was asked, whether a check is in flight, and the last check's failure. The
 * one rule behind {@link usePluginTools} and `useAgentServerTools`, which
 * differ only in the call that lists: nothing is fetched until `check` is
 * called (listing starts the server, which costs a process or a network
 * round trip a page view should not), nothing is stored, and only the
 * latest check's answer lands, so a slow first click never overwrites a
 * second one's. The kit's own; not exported from its barrel.
 */

import { useCallback, useMemo, useRef, useState } from "react";
import type { PluginTool } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { toError } from "@stigmer/react-core/internal";

/** Return value of {@link usePluginTools} and `useAgentServerTools`. */
export interface UseServerToolsReturn {
  /** The tools the last check listed, or `null` before the first one lands. */
  readonly tools: readonly PluginTool[] | null;
  /** `true` while a check is in flight. */
  readonly isChecking: boolean;
  /** The last check's failure, or `null`. */
  readonly error: Error | null;
  /** Ask the server for its tools now. */
  readonly check: () => Promise<void>;
}

/** `list` asks the server; `null` holds the check idle (no holder yet). */
export function useToolsCheck(list: (() => Promise<readonly PluginTool[]>) | null): UseServerToolsReturn {
  const [tools, setTools] = useState<readonly PluginTool[] | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const turnRef = useRef(0);

  const check = useCallback(async () => {
    if (list === null) return;
    const turn = ++turnRef.current;
    setIsChecking(true);
    setError(null);
    try {
      const listed = await list();
      if (turn === turnRef.current) setTools(listed);
    } catch (err) {
      if (turn === turnRef.current) setError(toError(err));
    } finally {
      if (turn === turnRef.current) setIsChecking(false);
    }
  }, [list]);

  return useMemo(() => ({ tools, isChecking, error, check }), [tools, isChecking, error, check]);
}
