// The post-stream epilogue, shared by every renderer. After the stream ends we fetch the authoritative final
// run and its usage report, then print a compact, copy-paste-friendly exit
// summary to stderr (AI content already went to stdout). A completed turn
// names its duration and its tokens, never a price; tokens counted from the
// runner's own report rather than the meter carry a "~". A stream that failed
// before reaching a phase is re-raised as a CLI error.
//
// What went wrong with a failed or stopped turn is read from the turn as the
// session's log folds it: the run's own error, else the turn's status error,
// its last error event, the platform's last note, the first failed tool use's
// output. The headless stream hands its folded turn over; after the Ink view,
// the turn's events are listed only when the summary needs them.
//
// A turn the headless stream left waiting on the host app's own tools (which
// only that app answers) says so, naming each call, above the resume line.
// Refusals come from the finished turn, including its subagents. An attempted
// answer can lose a race to another client, so only the log decides what ran.

import { create } from "@bufbuild/protobuf";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { GetRunUsageReportInputSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import type { UsageReportAggregate } from "@stigmer/apis/ai/stigmer/agentic/run/v1/usage_pb";
import {
  foldSession,
  formatElapsed,
  NO_TERMINAL_DENIAL,
  resolveToolKind,
  turnOf,
  type Stigmer,
  type NoteItem,
  type ToolUse,
  type Turn,
  type TurnItem,
} from "@stigmer/client";
import { CliExitError, ExitCode } from "../../errors/index.js";
import { shouldColorize, styler } from "../../output/style.js";
import { formatTokenCount } from "../run-format.js";
import { formatAgentPhase } from "../runs.js";
import { listSessionEvents } from "../session.js";
import type { HeadlessResult } from "../stream/headless.js";

/**
 * Fetch the final run + usage and print the exit summary. Returns the
 * final run so the caller can act on its outputs (e.g. --download).
 */
export async function runEpilogue(
  client: Stigmer,
  sessionId: string,
  runId: string,
  result: HeadlessResult,
): Promise<Run> {
  // A stream error before any phase is a hard failure.
  if (result.error !== "" && result.phase === "") {
    throw new CliExitError(result.error, ExitCode.General);
  }

  const exec = await client.run.get(runId);
  const usage = await fetchUsage(client, runId);

  const failure = (): Promise<string> => resolveFailureError(client, sessionId, runId, exec, result.turn);

  const write = (line: string): void => void process.stderr.write(`${line}\n`);
  const s = styler(shouldColorize(process.stderr));
  write("");
  if (sessionId !== "") {
    if (result.waitingOnHost.length > 0) {
      write(s.yellow(`Waiting on the host app to answer ${result.waitingOnHost.length === 1 ? "its tool" : "its tools"}:`));
      for (const call of result.waitingOnHost) write(`  ${call.name}  ${call.id}`);
      write("The app answers these itself (answerCustomToolUse); the turn goes on once it has.");
    }
    await printSessionExit(write, s, sessionId, exec, usage, failure);
  } else {
    await printCompletion(write, s, exec, failure);
  }
  if (result.turn?.ended) printRefusals(write, s, result.turn);
  return exec;
}

// Best-effort usage fetch; a failure here must not fail the run (the summary
// renders without the token count).
async function fetchUsage(client: Stigmer, runId: string): Promise<UsageReportAggregate | undefined> {
  try {
    const report = await client.run.getRunUsageReport(
      create(GetRunUsageReportInputSchema, { runId }),
    );
    return report.aggregate;
  } catch {
    return undefined;
  }
}

type Styler = ReturnType<typeof styler>;
type Write = (line: string) => void;

// Compact session summary + a copy-paste resume command.
async function printSessionExit(
  write: Write,
  s: Styler,
  sessionId: string,
  exec: Run,
  usage: UsageReportAggregate | undefined,
  failure: () => Promise<string>,
): Promise<void> {
  const phase = exec.status?.phase ?? RunPhase.RUN_PHASE_UNSPECIFIED;
  const duration = formatDuration(exec.status?.startedAt ?? "", exec.status?.completedAt ?? "");
  const tokens = formatRunTokens(usage);

  switch (phase) {
    case RunPhase.RUN_COMPLETED:
      write(s.green(completedLine(duration, tokens)));
      break;
    case RunPhase.RUN_FAILED:
      write(s.red(`✗ Failed: ${await failure()}`));
      break;
    case RunPhase.RUN_CANCELLED:
      write(s.yellow("Cancelled"));
      break;
    case RunPhase.RUN_TERMINATED:
      write(s.yellow(`Stopped: ${await failure()}`));
      break;
    case RunPhase.RUN_PENDING:
    case RunPhase.RUN_IN_PROGRESS:
      // Left while the turn works: leaving is not stopping.
      write(s.yellow(`Left the session. The agent keeps working (${formatAgentPhase(phase)}).`));
      break;
    default:
      write(s.yellow(`Exited (${formatAgentPhase(phase)})`));
  }

  write("");
  write(`  ${resumeVerb(phase)}  stigmer resume ${sessionId}`);
}

// Non-session completion (rare for run; e.g. a degraded backend): the phase
// and, on failure, why.
async function printCompletion(write: Write, s: Styler, exec: Run, failure: () => Promise<string>): Promise<void> {
  const phase = exec.status?.phase ?? RunPhase.RUN_PHASE_UNSPECIFIED;
  if (phase === RunPhase.RUN_FAILED) {
    write(s.red(`✗ Run failed: ${await failure()}`));
    return;
  }
  write(s.green(`✓ Run ${formatAgentPhase(phase)}`));
}

function completedLine(duration: string, tokens: string): string {
  const parts = [duration, tokens].filter((part) => part !== "");
  return parts.length > 0 ? `✓ Completed (${parts.join(" · ")})` : "✓ Completed";
}

// "18.4k tokens", or "" when the report is missing or counted none. The run
// aggregate carries no estimated flag of its own: a run counted from its
// runner's report adds tokens and no metered calls, so tokens with zero calls
// read as estimated ("~18.4k tokens").
function formatRunTokens(usage: UsageReportAggregate | undefined): string {
  if (usage === undefined || usage.totalTokens <= 0n) return "";
  const estimated = usage.llmCallCount === 0 ? "~" : "";
  return `${estimated}${formatTokenCount(usage.totalTokens)} tokens`;
}

function resumeVerb(phase: RunPhase): string {
  switch (phase) {
    case RunPhase.RUN_COMPLETED:
      return "To continue:";
    case RunPhase.RUN_FAILED:
      return "To retry:   ";
    case RunPhase.RUN_PENDING:
    case RunPhase.RUN_IN_PROGRESS:
      return "To come back:";
    default:
      return "To resume:  ";
  }
}

// The run's own error, else what the turn's events say (module header), else
// a generic pointer to the logs.
async function resolveFailureError(
  client: Stigmer,
  sessionId: string,
  runId: string,
  exec: Run,
  folded: Turn | undefined,
): Promise<string> {
  const error = exec.status?.error ?? "";
  if (error !== "") return error;
  const turn = folded ?? (await readTurn(client, sessionId, runId));
  if (turn === undefined) return GENERIC_FAILURE;
  if (turn.status !== undefined && turn.status.error !== "") return turn.status.error;
  const lastError = turn.errors.at(-1);
  if (lastError !== undefined && lastError.message !== "") return lastError.message;
  const note = [...turn.items].reverse().find((item): item is NoteItem => item.kind === "note" && item.text !== "");
  if (note !== undefined) return note.text;
  return firstFailedOutput(turn.items) ?? GENERIC_FAILURE;
}

// The turn as its events fold; undefined outside a session.
async function readTurn(client: Stigmer, sessionId: string, runId: string): Promise<Turn | undefined> {
  if (sessionId === "") return undefined;
  return turnOf(foldSession(await listSessionEvents(client, sessionId, runId)), runId);
}

// Tool uses in conversation order, including those inside subagent threads.
function* toolUses(items: readonly TurnItem[]): Generator<ToolUse> {
  for (const item of items) {
    if (item.kind !== "tool_use") continue;
    yield item;
    if (item.thread !== undefined) yield* toolUses(item.thread.items);
  }
}

function printRefusals(write: Write, s: Styler, turn: Turn): void {
  const unattended: string[] = [];
  const other: string[] = [];
  for (const tool of toolUses(turn.items)) {
    if (tool.state !== "denied") continue;
    const group = tool.confirmation?.denyMessage === NO_TERMINAL_DENIAL ? unattended : other;
    group.push(refusalLabel(tool));
  }
  if (other.length > 0) write(s.yellow(refusalLine(other, "")));
  if (unattended.length > 0) {
    const why = ` because no one could approve ${unattended.length === 1 ? "it" : "them"}`;
    write(s.yellow(refusalLine(unattended, why)));
    write("Rerun with --approve-default allow to approve all requests, or allow the tool in the agent's spec.");
  }
}

// A command line may contain credentials. Name only a simple executable
// and, for commands with a subcommand, its verb. Never echo arbitrary args.
function refusalLabel(tool: ToolUse): string {
  if (tool.mcpServerName) return `${tool.mcpServerName}/${tool.name}`;
  const command = tool.input["command"];
  if (resolveToolKind(tool) !== "shell" || typeof command !== "string") return tool.name;
  const [program, verb] = command.trim().split(/\s+/, 2);
  if (!program || !/^[\w.-]{1,64}$/.test(program)) return tool.name;
  if (/^(git|npm|cargo|go|docker|kubectl)$/.test(program) && verb && /^[a-z][a-z-]{0,31}$/.test(verb)) {
    return `${program} ${verb}`;
  }
  return program;
}

function refusalLine(labels: readonly string[], why: string): string {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const calls = Array.from(counts, ([label, count]) => count === 1 ? label : `${label} ×${count}`);
  return `${labels.length} ${labels.length === 1 ? "call was" : "calls were"} refused${why}: ${calls.join(", ")}.`;
}

// The output of the first tool use that failed, a subagent's included.
function firstFailedOutput(items: readonly TurnItem[]): string | undefined {
  for (const item of toolUses(items)) {
    const text = item.result?.text ?? "";
    if (item.state === "failed" && text !== "") return text;
  }
  return undefined;
}

const GENERIC_FAILURE = "Run failed (error details unavailable — check run logs)";

// "1m 23s"/"45s" between two RFC3339 timestamps, in the shared format
// (`formatElapsed`), or "" when either is unknown.
function formatDuration(startedAt: string, completedAt: string): string {
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return "";
  return formatElapsed(end - start);
}
