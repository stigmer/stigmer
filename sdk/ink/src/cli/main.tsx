// stigmer-ink's work, apart from the process it runs in: read the command
// line, then start or send a turn with runInTerminal, or watch a session, and
// answer with the exit code. The entry file (stigmer-ink.tsx) only wires the
// process's streams, signals and exit to it, so every path here is a test.
//
// Proven by __tests__/cli-main.test.tsx and __tests__/cli-args.test.ts.

import React from "react";
import type { Stigmer, Turn } from "@stigmer/client";
import { createNodeClient, exitCodeOf, ExitCode, type NodeClientConfig } from "@stigmer/client/node";
import { InkStigmerProvider } from "../provider.js";
import { SessionView } from "../app/SessionView.js";
import { TurnWatchContext, type TurnWatch } from "../app/turn-watch.js";
import { runInTerminal, showUntilClosed, TerminalRunError, type OpenView } from "../run/run-in-terminal.js";
import { terminalMode } from "../terminal-mode.js";
import { failureExitCode } from "../errors.js";
import { parseCliArgs, USAGE } from "./args.js";

/** The process a run reads and writes, and the signal that stops it. */
export interface CliIo {
  readonly stdin: NodeJS.ReadStream;
  readonly stdout: NodeJS.WriteStream;
  readonly stderr: NodeJS.WriteStream;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly signal: AbortSignal;
}

/** What a run is built from; tests replace them. */
export interface CliDeps {
  readonly createClient: (config: NodeClientConfig) => Stigmer;
  readonly run: typeof runInTerminal;
}

const DEFAULT_DEPS: CliDeps = { createClient: createNodeClient, run: runInTerminal };

/** What a watch saw last: the newest turn, whether a newer one was missing, and the error that kept the session from loading or ended its events. */
interface Watched {
  newest?: Turn;
  turnsMissing?: boolean;
  loadError?: Error;
  streamError?: Error;
}

/**
 * Watching a session someone else answers: it settles no ask (a pending
 * approval stays theirs), and off a terminal it returns once the session has
 * loaded and its newest turn ended, or the server refused its events. It
 * records what it saw until it closed, for the exit code.
 */
function Watch({ sessionId, org, live, canAnswer, seen, view }: { sessionId: string; org: string; live: boolean; canAnswer: boolean; seen: Watched; view: OpenView }) {
  const watch = React.useMemo<TurnWatch>(
    () => ({
      onTurns: (turns: readonly Turn[], turnsMissing) => {
        if (view.isClosing()) return;
        seen.newest = turns.at(-1);
        seen.turnsMissing = turnsMissing;
        if (turnsMissing) return;
        const ended = seen.newest === undefined || (seen.newest.status !== undefined && seen.newest.ended);
        if (!canAnswer && ended) view.close();
      },
      onLoadError: (error) => {
        if (view.isClosing()) return;
        seen.loadError = error;
        view.close();
      },
      onStreamError: (error) => {
        if (view.isClosing()) return;
        seen.streamError = error;
        if (!canAnswer) view.close();
      },
    }),
    [canAnswer, seen, view],
  );
  return (
    <TurnWatchContext.Provider value={watch}>
      <SessionView
        sessionId={sessionId}
        org={org}
        live={live}
        canAnswer={canAnswer}
        approveDefault="leave"
        leaveHint={comeBack(sessionId, org)}
        finalizing={view.finalizing}
        onLeave={view.close}
      />
    </TurnWatchContext.Provider>
  );
}

/**
 * A watch's exit code: the load error's, else the newest turn's phase once it
 * was seen to end, else the refusal's when the server refused the events, else
 * 130. A session with no turns is 0, or 130 when stopped.
 */
function watchExitCode(seen: Watched, stopped: boolean): number {
  if (seen.loadError !== undefined) return failureExitCode(seen.loadError);
  const { newest, turnsMissing, streamError } = seen;
  if (!turnsMissing && newest?.status !== undefined && newest.ended) return exitCodeOf({ phase: newest.status.phase });
  if (streamError !== undefined) return failureExitCode(streamError);
  return turnsMissing || newest !== undefined || stopped ? ExitCode.Interrupted : ExitCode.Success;
}

/** How the bin comes back to a session, as the leave line says it. */
function comeBack(sessionId: string, org: string): string {
  return `Come back with: stigmer-ink --session ${sessionId} --org ${org}`;
}

/** Runs stigmer-ink with `argv` (without the node and script paths) and answers its exit code. */
export async function runCli(argv: readonly string[], io: CliIo, deps: CliDeps = DEFAULT_DEPS): Promise<number> {
  const request = parseCliArgs(argv, io.env);
  if (request.kind === "help") {
    io.stdout.write(`${USAGE}\n`);
    return ExitCode.Success;
  }
  if (request.kind === "usage-error") {
    io.stderr.write(`stigmer-ink: ${request.message}\n\n${USAGE}\n`);
    return ExitCode.Usage;
  }

  const client = deps.createClient({ baseUrl: request.baseUrl, apiKey: request.apiKey });

  if (request.message === undefined) {
    const { live, canAnswer } = terminalMode({ stdin: io.stdin, stdout: io.stdout, env: io.env });
    const seen: Watched = {};
    await showUntilClosed(
      (view) => (
        <InkStigmerProvider client={client}>
          <Watch sessionId={request.sessionId ?? ""} org={request.org} live={live} canAnswer={canAnswer} seen={seen} view={view} />
        </InkStigmerProvider>
      ),
      { stdin: io.stdin, stdout: io.stdout, stderr: io.stderr, live, signal: io.signal },
    );
    return watchExitCode(seen, io.signal.aborted);
  }

  try {
    const outcome = await deps.run(
      client,
      request.agent === undefined
        ? { org: request.org, sessionId: request.sessionId, message: request.message }
        : { org: request.org, sessionSpec: { agentRef: request.agent }, message: request.message },
      {
        until: request.until,
        approveDefault: request.approveDefault,
        approveSetting: "--approve-default approve",
        leaveHint: (sessionId) => comeBack(sessionId, request.org),
        mode: request.mode,
        signal: io.signal,
        stdin: io.stdin,
        stdout: io.stdout,
        stderr: io.stderr,
        env: io.env,
      },
    );
    return outcome.exitCode;
  } catch (error) {
    // A start failure was written to stderr, a load failure drawn in the view.
    if (!(error instanceof TerminalRunError)) io.stderr.write(`stigmer-ink: ${String(error)}\n`);
    return failureExitCode(error);
  }
}
