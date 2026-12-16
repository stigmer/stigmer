// The terminal bell signals a new approval wait or the end of a long turn.
// The log can publish history over several renders, so compare event times
// with when this session opened. An approval wait continues while any ask
// remains open for its turn.

import { useCallback, useEffect, useRef } from "react";
import { useStdin, useStdout } from "ink";
import { describeTurnActivity, type ToolUse, type Turn } from "@stigmer/client";
import { terminalMode } from "../terminal-mode.js";

const MIN_BELL_TURN_MS = 10_000;

export function useBell(
  sessionId: string,
  enabled: boolean,
  live: boolean | undefined,
  isLoading: boolean,
  activeTurn: Turn | null,
  asks: readonly ToolUse[],
): (turn: Turn) => void {
  const { stdout } = useStdout();
  const { stdin } = useStdin();
  const audible = enabled && stdout.isTTY === true && (live ?? terminalMode({ stdin, stdout, env: process.env }).live);
  const openedAt = useRef(Number.POSITIVE_INFINITY);
  const waitingRun = useRef<string | null>(null);
  useEffect(() => {
    openedAt.current = Date.now();
    waitingRun.current = null;
  }, [sessionId]);

  const ringForTurn = useCallback((turn: Turn, eventAt?: number) => {
    if (!audible) return;
    const occurredAt = eventAt ?? Date.parse(turn.status?.processedAt ?? "");
    if (occurredAt > openedAt.current && describeTurnActivity(turn, Date.now()).elapsedMs > MIN_BELL_TURN_MS) {
      // Write BEL directly: Ink's write would redraw the frame.
      stdout.write("\u0007");
    }
  }, [audible, stdout]);

  useEffect(() => {
    if (isLoading) return;
    const before = waitingRun.current;
    const waitingTurn = asks.length > 0 ? (activeTurn ?? null) : null;
    waitingRun.current = waitingTurn?.runId ?? null;
    if (audible && waitingTurn !== null && before !== waitingTurn.runId) {
      // If the first batch for this wait holds several asks, the wait began
      // with the oldest one. A newer ask does not make an open wait new.
      const askedAt = asks.reduce((earliest, tool) => Math.min(earliest, approvalStartedAt(tool)), Infinity);
      ringForTurn(waitingTurn, askedAt);
    }
  }, [sessionId, isLoading, activeTurn, asks, audible, ringForTurn]);

  return ringForTurn;
}

/** The fold marks an ask as waiting at the tool event, before approval details arrive. */
function approvalStartedAt(tool: ToolUse): number {
  const askAt = Date.parse(tool.ask?.processedAt ?? "");
  const toolAt = Date.parse(tool.processedAt);
  if (!Number.isFinite(askAt)) return toolAt;
  return Number.isFinite(toolAt) ? Math.min(toolAt, askAt) : askAt;
}
