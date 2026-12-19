// The headless stream driver: follow the session's event log, fold it, render
// it, and answer the turn's asks.
//
// One async loop over `followSession` (the session's whole log, then each new
// event): every stored event is handed to the renderer as it arrives (the
// NDJSON renderer writes it), folded by one `SessionLog`, and the fold is
// handed to the renderer after every change (the plaintext renderer draws from
// it). The loop ends when the followed turn has ended.
//
// Asks are answered when the session idles waiting on them (its
// `requires_action` idle names the tool uses), each once, with the run's
// `--approve-default` answer, retried through transient failures. A refused
// answer whose call no longer waits (a grant settled its class, or the turn
// ended) is settled, not failed; any other refusal ends the stream with an
// error naming how to re-attach.
//
// A call of one of the host app's own tools is never answered here: only
// that app answers it (answerCustomToolUse). When the idle names one, the
// drive answers the asks it names too, then ends, its result naming the calls
// the turn waits on the app for (`waitingOnHost`), rather than following a
// turn that cannot move until the app answers.
//
// With a line asker (a person at a terminal the full view cannot draw) and
// no `--approve-default`, the person answers instead, one question at a time
// (PersonQuestions). A question opens when the session idles on asks under a
// status newer than the one the last answer was given under: the server
// re-states the idle after every answer with exactly what still waits, so the
// calls an "all" answer's grant settled are gone from it and never asked, and
// no copy of the server's grant scope lives here. The question runs beside
// the loop, which keeps reading: a question whose ask stops waiting under a
// newer status (answered from the console, or stopped) steps aside, and the
// turn's end closes it. Folds that arrive while a question is open are drawn
// when it closes, so no status line lands inside the line being typed. A
// closed asker (Ctrl-D) leaves the rest to `--approve-default`, one idle at
// a time.
//
// The follow never outlives the drive: it runs under a signal of the driver's
// own, joined to the caller's, aborted on every way out, so the open stream
// does not hold the process after the turn has ended.

import type { SessionEvent } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import type { StreamSessionEventsResponse } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import {
  foldSession,
  SessionLog,
  turnOf,
  type SessionFold,
  type SessionStatusView,
  type ToolUse,
  type Turn,
} from "@stigmer/client";
import { answerFor, type ApproveDefault, type AskAnswer } from "./answer.js";
import type { LineAsker } from "./ask-line.js";
import {
  APPROVAL_RETRY_BASE_DELAY_MS,
  APPROVAL_RETRY_MAX_ATTEMPTS,
  classifyStreamError,
  isSettledAnswerError,
  retryWithBackoff,
} from "./submit.js";

/** Who answers an ask: the run's `--approve-default` ("" when unset), or the person at the terminal. */
export type AnswerSource = ApproveDefault | "person";

/** A headless renderer: NdjsonRenderer and PlaintextRenderer. */
export interface HeadlessRenderer {
  /** One stored event, in log order, as it arrives. */
  event(event: SessionEvent): void;
  /** The fold, after every change. */
  fold(fold: SessionFold): void;
  /** An ask is about to be answered, by the run's `--approve-default` or by the person. */
  answering(ask: ToolUse, choice: AnswerSource, answer: AskAnswer): void;
  /** The question about an ask stepped aside: it was answered elsewhere, or no longer waits. */
  withdrawn(ask: ToolUse): void;
}

/** How a headless stream ended. */
export interface HeadlessResult {
  /** The turn's phase word; "" when the stream ended before the turn did. */
  readonly phase: string;
  /** What went wrong with the stream; "" when nothing did. */
  readonly error: string;
  /** The followed turn, folded, when the stream reached it. */
  readonly turn: Turn | undefined;
  /** The calls of the host app's own tools the turn waits on when the drive ended; empty otherwise. */
  readonly waitingOnHost: readonly ToolUse[];
}

/** Dependencies for {@link runHeadlessStream}. */
export interface HeadlessStreamDeps {
  /** The session's events from the start of its log (the SDK's followSession). */
  readonly follow: (signal: AbortSignal) => AsyncIterable<StreamSessionEventsResponse>;
  /** Send one answer for a tool use of the session. */
  readonly answer: (toolUseId: string, answer: AskAnswer) => Promise<void>;
  /** The run's `--approve-default`. */
  readonly approveDefault: ApproveDefault;
  readonly renderer: HeadlessRenderer;
  /** Asks the person at the terminal when `approveDefault` is unset; absent, or closed, the flag answers. */
  readonly asker?: Pick<LineAsker, "ask" | "closed">;
  readonly sessionId: string;
  /** The turn the stream follows to its end. */
  readonly runId: string;
  readonly signal: AbortSignal;
}

const STOPPED: HeadlessResult = { phase: "", error: "", turn: undefined, waitingOnHost: [] };

/**
 * Drive the stream until the followed turn ends and return how it ended.
 * Aborting (Ctrl-C) resolves cleanly with an empty result; a dropped stream or
 * a failed answer returns its message.
 */
export async function runHeadlessStream(deps: HeadlessStreamDeps): Promise<HeadlessResult> {
  const log = new SessionLog();
  const answered = new Set<string>();
  const own = new AbortController();
  const signal = AbortSignal.any([deps.signal, own.signal]);
  let handledIdle: SessionStatusView | undefined;
  const person =
    deps.asker !== undefined && deps.approveDefault === "" ? new PersonQuestions(deps, deps.asker, answered, signal, own) : undefined;
  try {
    for await (const frame of deps.follow(signal)) {
      if (frame.frame.case === "event") deps.renderer.event(frame.frame.value);
      if (!log.applyFrame(frame)) continue;
      const fold = log.snapshot();
      if (person?.holding === true) person.hold(fold);
      else deps.renderer.fold(fold);
      const turn = turnOf(fold, deps.runId);
      if (turn === undefined) continue;
      if (turn.ended) return { phase: turn.status?.phase ?? "", error: turn.status?.error ?? "", turn, waitingOnHost: [] };
      if (person !== undefined) {
        person.see(fold, turn);
        continue;
      }
      if (fold.status !== handledIdle && waitsOnAsks(fold.status)) {
        handledIdle = fold.status;
        const failure = await answerAsks(turn, fold.status, answered, deps, signal);
        if (failure !== undefined) return failure;
        const waitingOnHost = hostCallsWaiting(turn, fold.status);
        if (waitingOnHost.length > 0) return { phase: "waiting", error: "", turn, waitingOnHost };
      }
    }
    return person?.outcome ?? STOPPED;
  } catch (err) {
    if (person?.outcome !== undefined) return person.outcome;
    if (deps.signal.aborted) return STOPPED;
    return { phase: "", error: classifyStreamError(err, deps.sessionId), turn: undefined, waitingOnHost: [] };
  } finally {
    person?.end();
    own.abort();
  }
}

/** Render a finished session's stored events: each event, then the fold of them all. */
export function renderReplay(events: readonly SessionEvent[], renderer: HeadlessRenderer): void {
  for (const event of events) renderer.event(event);
  renderer.fold(foldSession(events));
}

function waitsOnAsks(status: SessionStatusView): boolean {
  return status.state === "idle" && status.stopReason === "requires_action";
}

// The calls of the host app's own tools the idle names.
function hostCallsWaiting(turn: Turn, status: SessionStatusView): ToolUse[] {
  return turn.customToolUses.filter((call) => status.waitingOn.includes(call.id));
}

// The stream's failure for an answer the server refused for good.
function answerFailure(ask: ToolUse, err: unknown, deps: HeadlessStreamDeps, turn: Turn): HeadlessResult {
  let message = `Failed to answer the ${ask.name} call: ${err instanceof Error ? err.message : String(err)}`;
  if (deps.sessionId !== "") message += `. Re-attach to retry: stigmer resume ${deps.sessionId}`;
  return { phase: "", error: message, turn, waitingOnHost: [] };
}

// Send one answer, retried through transient failures. Returns the stream's
// failure when it fails for good; a refusal because the call no longer waits
// is settled, and an abort is the caller's to report.
async function sendAnswer(
  ask: ToolUse,
  answer: AskAnswer,
  turn: Turn,
  deps: HeadlessStreamDeps,
  signal: AbortSignal,
): Promise<HeadlessResult | undefined> {
  try {
    await retryWithBackoff(signal, APPROVAL_RETRY_MAX_ATTEMPTS, APPROVAL_RETRY_BASE_DELAY_MS, () => deps.answer(ask.id, answer));
    return undefined;
  } catch (err) {
    if (signal.aborted) return STOPPED;
    if (isSettledAnswerError(err)) return undefined;
    return answerFailure(ask, err, deps, turn);
  }
}

/** The question open to the person: its ask, the status it waits under, its own abort. */
interface OpenQuestion {
  readonly ask: ToolUse;
  status: SessionStatusView;
  readonly controller: AbortController;
}

// The person's questions, one at a time, beside the drive's loop (module
// header). The loop hands it every fold (`see`); it opens, withdraws and
// submits, and ends the drive through `outcome` and the drive's own abort when
// an answer fails for good or the turn waits on the host app.
class PersonQuestions {
  private open: OpenQuestion | undefined;
  private submitting = false;
  /** The status the last answer was given under: the next question waits for a newer one. */
  private answeredUnder: SessionStatusView | undefined;
  /** The newest fold not drawn while a question was open. */
  private held: SessionFold | undefined;
  private latest: { readonly fold: SessionFold; readonly turn: Turn } | undefined;
  /** How the drive ends, when the questions end it. */
  outcome: HeadlessResult | undefined;

  constructor(
    private readonly deps: HeadlessStreamDeps,
    private readonly asker: Pick<LineAsker, "ask" | "closed">,
    private readonly answered: Set<string>,
    private readonly signal: AbortSignal,
    private readonly own: AbortController,
  ) {}

  /** Whether a question is open, so folds are held rather than drawn. */
  get holding(): boolean {
    return this.open !== undefined;
  }

  hold(fold: SessionFold): void {
    this.held = fold;
  }

  see(fold: SessionFold, turn: Turn): void {
    this.latest = { fold, turn };
    const open = this.open;
    if (open !== undefined) {
      if (fold.status === open.status) return;
      if (waitsOnAsks(fold.status) && fold.status.waitingOn.includes(open.ask.id)) {
        open.status = fold.status;
        return;
      }
      this.withdraw(open);
    }
    this.next();
  }

  /** The drive is over: close an open question and draw what it held. */
  end(): void {
    const open = this.open;
    this.open = undefined;
    open?.controller.abort();
    this.flush();
  }

  // Open the next question, or end waiting on the host app, from the newest fold.
  private next(): void {
    const latest = this.latest;
    if (latest === undefined || this.open !== undefined || this.submitting || this.outcome !== undefined) return;
    const { fold, turn } = latest;
    const status = fold.status;
    if (!waitsOnAsks(status) || status === this.answeredUnder) return;
    if (this.asker.closed) {
      this.track(this.unattended(turn, status), turn);
      return;
    }
    const ask = turn.asks.find((each) => !this.answered.has(each.id) && status.waitingOn.includes(each.id));
    if (ask !== undefined) {
      this.track(this.question(ask, status, turn), turn);
      return;
    }
    const waitingOnHost = hostCallsWaiting(turn, status);
    if (waitingOnHost.length > 0) this.finish({ phase: "waiting", error: "", turn, waitingOnHost });
  }

  private async question(ask: ToolUse, status: SessionStatusView, turn: Turn): Promise<void> {
    const open: OpenQuestion = { ask, status, controller: new AbortController() };
    this.open = open;
    this.answered.add(ask.id);
    const answer = await this.asker.ask(ask, AbortSignal.any([this.signal, open.controller.signal]));
    if (this.open !== open) return;
    this.open = undefined;
    if (answer === undefined) {
      this.flush();
      return;
    }
    this.answeredUnder = open.status;
    this.deps.renderer.answering(ask, "person", answer);
    this.flush();
    this.submitting = true;
    const failure = await sendAnswer(ask, answer, this.latest?.turn ?? turn, this.deps, this.signal);
    this.submitting = false;
    if (this.signal.aborted) return;
    if (failure !== undefined) {
      this.finish(failure);
      return;
    }
    this.next();
  }

  // The person's input is closed (Ctrl-D): answer what waits as an unattended
  // run does, by `--approve-default` (which is unset here, so deny).
  private async unattended(turn: Turn, status: SessionStatusView): Promise<void> {
    this.answeredUnder = status;
    this.submitting = true;
    const failure = await answerAsks(turn, status, this.answered, this.deps, this.signal);
    this.submitting = false;
    if (this.signal.aborted) return;
    if (failure !== undefined) {
      this.finish(failure);
      return;
    }
    const waitingOnHost = hostCallsWaiting(turn, status);
    if (waitingOnHost.length > 0) {
      this.finish({ phase: "waiting", error: "", turn, waitingOnHost });
      return;
    }
    this.next();
  }

  // Work beside the loop never fails unseen: anything it throws ends the drive.
  private track(work: Promise<void>, turn: Turn): void {
    work.catch((err: unknown) => {
      this.finish({ phase: "", error: err instanceof Error ? err.message : String(err), turn, waitingOnHost: [] });
    });
  }

  private withdraw(open: OpenQuestion): void {
    this.open = undefined;
    open.controller.abort();
    this.deps.renderer.withdrawn(open.ask);
    this.flush();
  }

  private flush(): void {
    const held = this.held;
    this.held = undefined;
    if (held !== undefined) this.deps.renderer.fold(held);
  }

  private finish(outcome: HeadlessResult): void {
    this.outcome = outcome;
    this.own.abort();
  }
}

// Answer every ask of the turn the idle names and this drive has not answered.
// Returns the stream's failure when an answer fails for good.
async function answerAsks(
  turn: Turn,
  status: SessionStatusView,
  answered: Set<string>,
  deps: HeadlessStreamDeps,
  signal: AbortSignal,
): Promise<HeadlessResult | undefined> {
  const answer = answerFor(deps.approveDefault);
  for (const ask of turn.asks) {
    if (answered.has(ask.id) || !status.waitingOn.includes(ask.id)) continue;
    answered.add(ask.id);
    deps.renderer.answering(ask, deps.approveDefault, answer);
    const failure = await sendAnswer(ask, answer, turn, deps, signal);
    if (failure !== undefined) return failure;
  }
  return undefined;
}
