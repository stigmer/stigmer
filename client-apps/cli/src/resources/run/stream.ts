// Renderer dispatch for a created run. One of three paths is selected from
// the output mode and TTY:
//
//   --json            → headless NDJSON (stdout): each session event as Managed Agents JSON
//   inline + TTY      → in-process Ink (SessionView), lazily imported
//   inline + non-TTY  → headless plaintext (piped stdout, or a terminal the
//                       view cannot draw on: TERM=dumb), drawn from the fold.
//                       Under `--json-schema` the agent's messages join the
//                       status lines on stderr, so stdout carries only the
//                       structured output the epilogue prints and a redirect
//                       (`> result.json`) captures data alone. In json mode
//                       nothing moves: every event, the structured output
//                       included, is already an NDJSON line on stdout.
//
// All three converge on the same epilogue (final Get + usage summary). The
// headless paths share one driver (runHeadlessStream) over the SDK's
// followSession, folded by SessionLog; asks are answered through the
// session's confirmToolUse / grantPermission. On the plaintext path with no
// `--approve-default`, where a person can see a question and type its answer
// (`canAskByLine`: a dumb terminal), the person is asked by line
// (ask-line.ts); everywhere else the flag answers, deny when unset.
//
// How it ends (the CLI's rule, client-apps/AGENTS.md):
// - Off a terminal and with -o json the stream returns when the run's turn
//   ends. On a terminal the view stays a conversation until the person
//   leaves (`until: "exit"`), or returns when the run's turn ends
//   (`until: "turn"`).
// - `downloadDir` saves each turn's outputs as that turn ends: in the view
//   for every turn seen ending (and the run this command started, even when
//   it ended before the view loaded), told as a note in the thread; headless,
//   the one turn, once it ends. Headless, the line of each output that could
//   not be saved goes to stderr even when it is no terminal, so a CI log says
//   which one failed and why.
// - The returned Run is the session's newest turn, the one the exit summary
//   reports, and `exitByTurn` turns its phase into the exit code through the
//   shared table (`exitCodeOf`): 0 completed; 1 failed, cancelled or
//   stopped; 130 when the person left while it still works.

import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { followSession, turnPhaseOf, type Stigmer, type Turn } from "@stigmer/client";
import { exitCodeOf } from "@stigmer/client/node";
import { CliExitError, ExitCode } from "../../errors/index.js";
import { downloadRunOutputs, type ProgressSink } from "../download.js";
import { listRunsBySession } from "../session.js";
import { runEpilogue } from "./epilogue.js";
import { renderSessionHeader, type SessionHeaderInfo } from "./header.js";
import type { RunMode } from "./prepare.js";
import { RUN_ALLOW, submitAnswer, viewApproveDefault, viewDenyReason, type AllowHint, type ApproveDefault } from "../stream/answer.js";
import { openLineAsker } from "../stream/ask-line.js";
import { runHeadlessStream, type HeadlessRenderer, type HeadlessResult } from "../stream/headless.js";
import { NdjsonRenderer } from "../stream/render-ndjson.js";
import { PlaintextRenderer } from "../stream/render-plaintext.js";
import { isInkSupported } from "../stream/tty.js";

/** The user-selected output mode for a streaming command. */
export type RunOutputMode = "inline" | "json";

/** When a terminal run returns: when the person leaves, or when its turn ends. */
export type RunUntil = "turn" | "exit";

export interface StreamDeps {
  readonly client: Stigmer;
  readonly sessionId: string;
  readonly runId: string;
  /** Org slug, for follow-up runs created from the Ink composer. */
  readonly org: string;
  readonly mode: RunMode;
  readonly approveDefault: ApproveDefault;
  /** Whether a person at the terminal can answer the run's asks (answer.ts `whoAnswers`). */
  readonly personCanAnswer: boolean;
  /** How the view and the closing lines name the way to let a refused call run; `stigmer run`'s flag by default. */
  readonly allow?: AllowHint;
  readonly outputMode: RunOutputMode;
  readonly header: SessionHeaderInfo;
  /** The session's local folders, which the Ink composer's `@` completes paths under. */
  readonly workspaceRoots?: readonly string[];
  /** Takes back the progress lines written before the run, so the Ink view starts clean. */
  readonly clearProgress?: () => void;
  /** On a terminal: return when the person leaves ("exit", the default) or when `runId`'s turn ends. */
  readonly until?: RunUntil;
  /** Ring the bell for long turns in the live terminal. */
  readonly bell?: boolean;
  /** Where each turn's outputs are saved as it ends; "" or absent saves nothing. */
  readonly downloadDir?: string;
  /** Where headless download lines go (stderr on a terminal); none by default. */
  readonly progress?: ProgressSink;
  /** The run asked for structured output (`--json-schema`): off a terminal the agent's messages go to stderr and the epilogue prints the output alone to stdout; in json mode it rides the NDJSON stream as its own event. */
  readonly structuredOutput?: boolean;
}

/**
 * Stream the run to its end, then run the epilogue. Returns the
 * authoritative final run (for downloading its outputs).
 */
export async function streamAgentRun(deps: StreamDeps): Promise<Run> {
  if (deps.outputMode === "json") {
    renderSessionHeader(process.stderr, deps.header);
    const result = await runHeadless(deps, new NdjsonRenderer({ data: process.stdout, status: process.stderr }));
    return downloadHeadless(deps, await runEpilogue(deps.client, deps.sessionId, deps.runId, result, epilogueOptions(deps)));
  }

  if (isInkSupported(process.stdout)) {
    deps.clearProgress?.();
    const { actionFailed } = await runInk(deps);
    // Ink owns the live view; the epilogue still prints the exit summary, of
    // the session's newest turn: the person may have sent follow-ups since
    // the run this command started (stigmer#2781).
    const runId = await newestRunId(deps.client, deps.sessionId, deps.runId);
    const newest = await runEpilogue(deps.client, deps.sessionId, runId, { phase: "", error: "", turn: undefined, waitingOnHost: [] }, { ...epilogueOptions(deps), readTurn: true });
    // A save the view could not make fails the command, as a failed download off a terminal does.
    if (actionFailed) throw new CliExitError("some turn's outputs were not saved (the session says which)", ExitCode.General);
    return newest;
  }

  renderSessionHeader(process.stderr, deps.header);
  // Under --json-schema stdout is reserved for the structured output (the
  // epilogue prints it there), so the agent's messages go to stderr with
  // the status lines; without the flag they are the answer and stay on
  // stdout.
  const messages = deps.structuredOutput === true ? process.stderr : process.stdout;
  const result = await runHeadless(deps, new PlaintextRenderer({ data: messages, status: process.stderr }), true);
  return downloadHeadless(deps, await runEpilogue(deps.client, deps.sessionId, deps.runId, result, epilogueOptions(deps)));
}

/** The closing lines' way to let a refused call run, from the command's hint. */
function epilogueOptions(deps: StreamDeps): { readonly allowHint: string; readonly printStructuredOutput: boolean } {
  return {
    allowHint: (deps.allow ?? RUN_ALLOW).closing,
    // In json mode the structured output already rode stdout as its own
    // event line; printing it again would corrupt the NDJSON stream.
    printStructuredOutput: deps.structuredOutput === true && deps.outputMode !== "json",
  };
}

/**
 * The exit code for how a run's turn ended, from the shared table: 0
 * completed; 1 failed, cancelled or stopped; 130 still working (the person
 * left first). A run whose phase is unknown exits 1.
 */
export function turnExitCode(run: Run): ExitCode {
  const phase = turnPhaseOf(run.status?.phase ?? RunPhase.RUN_PHASE_UNSPECIFIED);
  return phase === undefined ? ExitCode.General : exitCodeOf({ phase });
}

/** Exit by the turn's code (`turnExitCode`): silently, since the summary already said how it ended. */
export function exitByTurn(run: Run): void {
  const code = turnExitCode(run);
  if (code !== ExitCode.Success) throw new CliExitError("", code);
}

// Off a terminal the stream returned at the turn's end: save its outputs now.
async function downloadHeadless(deps: StreamDeps, run: Run): Promise<Run> {
  if ((deps.downloadDir ?? "") !== "") {
    await saveTurnOutputs(deps.client, run.metadata?.id ?? "", deps.downloadDir ?? "", deps.progress, (line) => process.stderr.write(`${line}\n`));
  }
  return run;
}

/**
 * Save one turn's outputs under `outputDir`, saying so through `say`; a turn
 * that saved none says that. Every output that can be saved is; if one could
 * not be, this throws, so the command fails as `stigmer download run` does,
 * and `failed` (`say` unless given) has the line that names it.
 */
export async function saveTurnOutputs(
  client: Stigmer,
  runId: string,
  outputDir: string,
  say?: ProgressSink,
  failed: ProgressSink | undefined = say,
): Promise<void> {
  const outcome = await downloadRunOutputs(client, runId, { outputPath: "", outputDir }, say, failed);
  if (outcome.noOutputs) say?.("No outputs saved in this turn.");
  if (outcome.downloaded < outcome.total) throw new CliExitError(`downloaded ${outcome.downloaded} of ${outcome.total} outputs`, ExitCode.General);
}

// Drive a headless renderer over the session's log, with Ctrl-C wired to stop
// the follow cleanly (the driver treats an aborted signal as a clean exit and
// the epilogue prints the phase). With `ask`, a person who can answer
// (`personCanAnswer`) is asked by line when no `--approve-default` is set; the asker holds stdin
// for the drive's life, so Ctrl-C reaches it rather than the process, and it
// hands it to the same stop.
async function runHeadless(deps: StreamDeps, renderer: HeadlessRenderer, ask = false): Promise<HeadlessResult> {
  const controller = new AbortController();
  const onSignal = (): void => controller.abort();
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const asker =
    ask && deps.approveDefault === "" && deps.personCanAnswer
      ? openLineAsker({ input: process.stdin, output: process.stderr, onInterrupt: onSignal })
      : undefined;

  try {
    return await runHeadlessStream({
      // Liveness for the one line a wait for a sandbox writes (render-plaintext.ts).
      follow: (signal) => followSession(deps.client, deps.sessionId, { signal, previews: ["stigmer.run.liveness"] }),
      answer: (toolUseId, answer) => submitAnswer(deps.client, deps.sessionId, toolUseId, answer),
      approveDefault: deps.approveDefault,
      renderer,
      asker,
      sessionId: deps.sessionId,
      runId: deps.runId,
      signal: controller.signal,
    });
  } finally {
    asker?.close();
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
}

// The session's newest run, or `fallback` when the list cannot be read.
export async function newestRunId(client: Stigmer, sessionId: string, fallback: string): Promise<string> {
  try {
    const runs = await listRunsBySession(client, sessionId);
    return runs[0]?.metadata?.id || fallback;
  } catch {
    return fallback;
  }
}

// Lazily import the Ink renderer so React/Ink load only on the interactive path
// (non-streaming commands and --help never pay for them).
async function runInk(deps: StreamDeps): Promise<import("../stream/ink.js").InkSessionOutcome> {
  const { runInkSession } = await import("../stream/ink.js");
  return runInkSession({
    client: deps.client,
    sessionId: deps.sessionId,
    org: deps.org,
    mode: deps.mode === "plan" ? "plan" : "agent",
    workspaceRoots: deps.workspaceRoots,
    until: deps.until ?? "exit",
    bell: deps.bell,
    watchRunId: deps.runId,
    afterTurn: turnDownloader(deps.client, deps.downloadDir ?? "", deps.runId),
    canAnswer: deps.personCanAnswer,
    approveDefault: viewApproveDefault(deps.approveDefault),
    approveSetting: (deps.allow ?? RUN_ALLOW).view,
    denyReason: viewDenyReason(deps.approveDefault),
  });
}

/**
 * The view's per-turn action under `--download`: save each turn's outputs as
 * it ends, the turns that had ended before the view loaded left alone, except
 * the run this command started (it may end before the view loads). None
 * without a directory.
 */
export function turnDownloader(
  client: Stigmer,
  outputDir: string,
  startedRunId: string,
): ((turn: Turn, atLoad: boolean, say: ProgressSink) => Promise<void>) | undefined {
  if (outputDir === "") return undefined;
  return async (turn, atLoad, say) => {
    if (atLoad && turn.runId !== startedRunId) return;
    await saveTurnOutputs(client, turn.runId, outputDir, say);
  };
}
