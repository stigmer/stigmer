// Plaintext headless renderer for output the full view cannot draw on (piped
// stdout, or a dumb terminal), drawn from the session's fold.
//
// The agent's messages on its primary thread go to the data sink (stdout);
// terse status lines go to the status sink (stderr): the person's message,
// one line per tool use each time its state changes, one line each time a
// command it started in the background changes state ("Background command
// `npm test` exited with code 1", from the fold's `background`, the fact the
// console reads), a subagent's start and
// end with its tool uses indented beneath (its task call's line, once the
// call returns, carries its span: "✓ task (1m 4s)"), the platform's notes, a context
// compaction, the turn's errors, how each ask was answered (by the flag, or
// by the person at the terminal: "(you)") and a question that stepped aside
// because the ask was answered elsewhere, a call of one of
// the host app's own tools waiting for that app ("… Waiting for the app"), and one line
// each time the turn starts waiting for a sandbox with room ("… Waiting
// for a sandbox", from the turn's liveness, which the stream asks for). No ANSI, no
// frames. Each fold is compared with the last by reference, so a turn no event
// touched is not walked again, and everything already written stays written.

import { backgroundEndingLine, extractShellIntent, formatElapsed, SANDBOX_WAIT_PHRASE, type SessionFold, type ToolUse, type Turn, type TurnItem } from "@stigmer/client";
import { answerWord, type AskAnswer } from "./answer.js";
import type { AnswerSource, HeadlessRenderer } from "./headless.js";
import type { LineWriter } from "./render-ndjson.js";

export interface PlaintextRendererOptions {
  /** The agent's messages (stdout). */
  readonly data: LineWriter;
  /** Tool/status/diagnostic lines (stderr). */
  readonly status: LineWriter;
}

const MAX_ERROR_LEN = 100;

/** Renders a terse, ANSI-free transcript from the fold. */
export class PlaintextRenderer implements HeadlessRenderer {
  private readonly rendered = new Map<string, Turn>();
  private readonly written = new Set<string>();
  private readonly toolStates = new Map<string, string>();
  private readonly backgroundStates = new Map<string, string>();
  private readonly threadStates = new Map<string, string>();
  /** The runs whose turn waits for a sandbox now, so a wait's line is written once, at its start. */
  private readonly waitingForSandbox = new Set<string>();

  constructor(private readonly opts: PlaintextRendererOptions) {}

  event(): void {}

  fold(fold: SessionFold): void {
    for (const turn of fold.turns) {
      if (this.rendered.get(turn.runId) === turn) continue;
      this.rendered.set(turn.runId, turn);
      this.renderTurn(turn);
    }
  }

  answering(_ask: ToolUse, choice: AnswerSource, answer: AskAnswer): void {
    const why = choice === "person" ? "you" : choice === "" ? "no --approve-default" : `--approve-default ${choice}`;
    this.opts.status.write(`    → ${answerWord(answer)} (${why})\n`);
  }

  withdrawn(): void {
    this.opts.status.write("    → answered elsewhere\n");
  }

  private renderTurn(turn: Turn): void {
    const message = turn.userMessage;
    if (message !== undefined && this.once(message.id)) {
      this.opts.status.write(`\n> ${message.text}\n\n`);
    }
    this.renderSandboxWait(turn);
    this.renderItems(turn.items, "", true);
    for (const error of turn.errors) {
      if (this.once(error.id)) this.opts.status.write(`  ✗ ${error.message}\n`);
    }
  }

  // A wait for a sandbox is said once when it starts; a later wait of the
  // same turn (after a pause, or run again) is said again.
  private renderSandboxWait(turn: Turn): void {
    const waiting = !turn.ended && turn.liveness?.awaitingSandboxMs !== undefined;
    if (!waiting) {
      this.waitingForSandbox.delete(turn.runId);
      return;
    }
    if (this.waitingForSandbox.has(turn.runId)) return;
    this.waitingForSandbox.add(turn.runId);
    this.opts.status.write(`  … ${SANDBOX_WAIT_PHRASE}\n`);
  }

  // The primary thread's messages are the answer and go to stdout; a
  // subagent's are its own working and are left out (its reply reaches the
  // agent, which answers in its own words).
  private renderItems(items: readonly TurnItem[], indent: string, primary: boolean): void {
    const { data, status } = this.opts;
    for (const item of items) {
      switch (item.kind) {
        case "message":
          if (primary && this.once(item.id)) data.write(`${item.text}\n`);
          break;
        case "note":
          if (this.once(item.id)) status.write(`${indent}[system] ${item.text}\n`);
          break;
        case "compacted":
          if (this.once(item.id)) status.write(`${indent}  … Context compacted\n`);
          break;
        case "tool_use":
          this.renderTool(item, indent);
          break;
        case "thinking":
          break;
      }
    }
  }

  private renderTool(tool: ToolUse, indent: string): void {
    if (this.toolStates.get(tool.id) !== tool.state) {
      this.toolStates.set(tool.id, tool.state);
      this.opts.status.write(`${indent}  ${toolLine(tool)}${tool.thread === undefined ? "" : threadSpan(tool)}\n`);
    }
    const background = tool.background;
    if (background !== undefined && this.backgroundStates.get(tool.id) !== background.state) {
      this.backgroundStates.set(tool.id, background.state);
      this.opts.status.write(`${indent}    ${backgroundEndingLine(tool)}\n`);
    }
    const thread = tool.thread;
    if (thread === undefined) return;
    const name = thread.agentName !== "" ? thread.agentName : tool.name;
    const previous = this.threadStates.get(thread.id);
    if (previous === undefined) this.opts.status.write(`${indent}  ↳ Subagent: ${name}\n`);
    this.renderItems(thread.items, `${indent}  `, false);
    if (previous !== thread.state) {
      this.threadStates.set(thread.id, thread.state);
      const end = THREAD_END[thread.state];
      if (end !== "") this.opts.status.write(`${indent}  ${end}: ${name}\n`);
    }
  }

  private once(id: string): boolean {
    if (this.written.has(id)) return false;
    this.written.add(id);
    return true;
  }
}

const THREAD_END: Record<NonNullable<ToolUse["thread"]>["state"], string> = {
  running: "",
  completed: "✓ Subagent completed",
  failed: "✗ Subagent failed",
  stopped: "⊘ Subagent stopped",
};

// A subagent's span, " (1m 4s)", from its task call to the call's result;
// "" while the call is open or when the log stamps either end with no time.
function threadSpan(tool: ToolUse): string {
  const start = Date.parse(tool.processedAt);
  const end = tool.result === undefined ? Number.NaN : Date.parse(tool.result.processedAt);
  return Number.isNaN(start) || Number.isNaN(end) ? "" : ` (${formatElapsed(end - start)})`;
}

// One line for a tool use in its current state.
function toolLine(tool: ToolUse): string {
  const label = toolLabel(tool);
  switch (tool.state) {
    case "running":
      return `⠋ ${label}`;
    case "waiting":
      return `⚠ Approval needed: ${label}`;
    case "waiting_on_host":
      return `… Waiting for the app: ${label}`;
    case "completed":
      return `✓ ${label}`;
    case "failed": {
      const error = truncate(tool.result?.text ?? "", MAX_ERROR_LEN);
      return error === "" ? `✗ ${label}` : `✗ ${label}: ${error}`;
    }
    case "denied":
      return `⊘ ${label} (denied)`;
    case "stopped":
      return `⊘ ${label} (interrupted)`;
  }
}

/**
 * The status-line label for a tool use: the model-authored intent phrase
 * when the shell call carries one (stigmer#276), the same convention that
 * titles rows in the web console and the Ink TTY path, otherwise the tool's
 * name.
 */
function toolLabel(tool: ToolUse): string {
  return extractShellIntent(tool) ?? tool.name;
}

// Trim and ellipsize.
function truncate(value: string, maxLen: number): string {
  const trimmed = value.trim();
  return trimmed.length <= maxLen ? trimmed : `${trimmed.slice(0, maxLen)}…`;
}
