// In-process Ink renderer for the interactive (TTY) stream path.
//
// The CLI renders Ink in-process and — crucially — reuses its already-authenticated client
// via InkStigmerProvider rather than letting SessionApp build its own. SessionView
// (from @stigmer/ink-ui) owns the live conversation: history, streaming, approvals,
// and a follow-up composer.
//
// This module is only ever reached through a dynamic import() in the command
// action, so React/Ink load lazily — non-streaming commands never pay
// for them. Within this already-lazy module, ordinary JSX/imports are fine.
//
// The CLI is the kit's first host: it gives the composer its commands, `@`
// over the session's local folders and a history per directory (composer.ts),
// and the words for coming back after leaving. Ctrl+C is the view's key
// (clear a draft; twice on an empty composer, leave), so Ink does not exit on
// it; Shift+Enter starts a new line where the terminal reports it.
//
// How it ends is the host's mode (`until`, the kit's word, as `runInTerminal`
// reads it): "exit" keeps the conversation open until the person leaves;
// "turn" returns once the watched run's turn ends. Each turn's end is handed
// to `afterTurn` (the CLI saves the turn's outputs there), with a sink that
// writes a note in the thread while the view is up and to stderr once it has
// gone, so nothing is written under Ink's frame. Control returns only once
// every such action has finished, saying whether one failed.
//
// Who answers an ask is the host's decision (answer.ts `whoAnswers`), handed
// to the view: `canAnswer` says whether a person at this terminal can, and
// `approveDefault` how an ask nobody there can answer is settled, named by
// the command's own way to allow (`approveSetting`), with `denyReason` the
// words a deny gives the agent. The view's own fallback (Ink's raw
// mode, and deny) never decides for the CLI.

import React from "react";
import { render } from "ink";
import { InkStigmerProvider, SessionView, type InteractionMode, type TurnEndContext } from "@stigmer/ink-ui";
import type { DeploymentMode, Stigmer, Turn } from "@stigmer/client";
import { cliComposer } from "./composer.js";

export interface InkSessionOptions {
  /** The CLI's configured, refreshing-token client (backend.stigmer). */
  readonly client: Stigmer;
  readonly sessionId: string;
  /** Org slug, for follow-up runs created from the composer. */
  readonly org: string;
  /** Initial interaction mode; the user can toggle with Ctrl+T. */
  readonly mode: InteractionMode;
  /** Feature-gating mode; "cloud" unless the CLI targets a local backend. */
  readonly deploymentMode?: DeploymentMode;
  /** The session's local folders, which `@` completes paths under. */
  readonly workspaceRoots?: readonly string[];
  /** When control returns: "exit" (the default) when the person leaves; "turn" when `watchRunId`'s turn ends. */
  readonly until?: "turn" | "exit";
  /** Ring the bell for long turns in the live terminal. */
  readonly bell?: boolean;
  /** The run whose turn's end returns control under `until: "turn"`. */
  readonly watchRunId?: string;
  /** What the host does when a turn ends; its lines go to `say` (module header). */
  readonly afterTurn?: (turn: Turn, atLoad: boolean, say: (line: string) => void) => Promise<void>;
  /** Whether a person at this terminal can answer an ask (module header). */
  readonly canAnswer: boolean;
  /** How an ask nobody here can answer is settled: allowed or denied. */
  readonly approveDefault: "approve" | "deny";
  /** The CLI's setting that allows asks off a terminal, as the view names it. */
  readonly approveSetting: string;
  /** What the agent reads when the view denies an ask nobody here can answer. */
  readonly denyReason: string;
}

/** How the view ended for its host. */
export interface InkSessionOutcome {
  /** Some turn's `afterTurn` threw: its outputs were not saved, as a note in the thread said. */
  readonly actionFailed: boolean;
}

/** What the leave line says to come back to a session. */
export function comeBackHint(sessionId: string): string {
  return `Come back with \`stigmer resume ${sessionId}\`.`;
}

/**
 * Render a live session in the terminal and resolve when the user leaves
 * (Ctrl+C twice on an empty composer, or `/exit`), or under `until: "turn"`
 * once the watched turn ends and its `afterTurn` has finished. This NEVER calls process.exit — the caller still runs its
 * epilogue (final Get + usage). Termination signals unmount the Ink tree so the
 * terminal is restored cleanly, but control returns here rather than killing
 * the host process.
 */
export async function runInkSession(opts: InkSessionOptions): Promise<InkSessionOutcome> {
  const pending = new Set<Promise<void>>();
  const closingNotes: string[] = [];
  let mounted = true;
  let leaving = false;
  let finishError: Error | undefined;
  let actionFailed = false;

  const onTurnEnd = (turn: Turn, context: TurnEndContext): void => {
    const say = (line: string): void => {
      if (!mounted) process.stderr.write(`${line}\n`);
      else if (leaving) closingNotes.push(line);
      else context.note(line.trim());
    };
    const action = (opts.afterTurn?.(turn, context.atLoad, say) ?? Promise.resolve()).catch((error: unknown) => {
      actionFailed = true;
      say(`Could not save this turn's outputs: ${error instanceof Error ? error.message : String(error)}`);
    });
    pending.add(action);
    void action.finally(() => pending.delete(action));
    if (opts.until === "turn" && turn.runId === opts.watchRunId) void action.then(leave);
  };

  const composer = cliComposer(opts.workspaceRoots ?? []);
  const view = (finalizing: boolean) => (
    <InkStigmerProvider client={opts.client} deploymentMode={opts.deploymentMode ?? "cloud"}>
      <SessionView
        sessionId={opts.sessionId}
        org={opts.org}
        mode={opts.mode}
        bell={opts.bell}
        composer={composer}
        leaveHint={comeBackHint(opts.sessionId)}
        onLeave={leave}
        finalizing={finalizing}
        onTurnEnd={onTurnEnd}
        canAnswer={opts.canAnswer}
        approveDefault={opts.approveDefault}
        approveSetting={opts.approveSetting}
        denyReason={opts.denyReason}
      />
    </InkStigmerProvider>
  );
  const instance = render(view(false), { exitOnCtrlC: false, kittyKeyboard: { mode: "auto" } });

  function leave(): void {
    if (!mounted || leaving) return;
    leaving = true;
    void finish().catch((error: unknown) => {
      finishError = error instanceof Error ? error : new Error(String(error));
      if (mounted) instance.unmount();
    });
  }

  async function finish(): Promise<void> {
    // Keep the same tree so its existing static history is written only once.
    instance.rerender(view(true));
    await instance.waitUntilRenderFlush();
    if (!mounted) return;
    instance.clear();
    instance.unmount();
  }

  process.on("SIGINT", leave);
  process.on("SIGTERM", leave);

  try {
    await instance.waitUntilExit();
  } finally {
    mounted = false;
    process.removeListener("SIGINT", leave);
    process.removeListener("SIGTERM", leave);
    for (const line of closingNotes) process.stderr.write(`${line}\n`);
  }
  await Promise.all([...pending]);
  if (finishError) throw finishError;
  return { actionFailed };
}
