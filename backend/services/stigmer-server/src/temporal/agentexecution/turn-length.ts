/**
 * The bound on how long one turn may grow: the pure part of the
 * agent-execution workflow's check before it does more work after a
 * person's act, an answered ask or a resume (the workflow's
 * endIfTurnIsFull).
 *
 * A turn is one Temporal workflow. Every approval round (the runner
 * reports asks, the workflow waits for their answers and invokes it again)
 * adds about fourteen events to its history, and every pause and resume
 * (the runner's activity cancelled, PAUSED written, the resume awaited,
 * IN_PROGRESS written, the runner invoked again) about fifteen (1,453
 * events over 101 pauses, measured by the workflow's tests). Temporal refuses to keep a
 * workflow's history past a fixed size: its self-hosted defaults terminate
 * a workflow at 51,200 events or 50 MB ("Workflow history size / count
 * exceeds limit"), and a terminated turn gets no ending of its own, no
 * failure write and no sentence for the person. So the workflow ends the
 * turn itself just before that: at `TURN_HISTORY_EVENT_LIMIT` events or
 * `TURN_HISTORY_BYTES_LIMIT` bytes, about 80% of the defaults, which leaves
 * room for the ending's write and the cleanup after it. That is roughly
 * 2,500 or more answered asks in one turn, or as many pauses.
 *
 * Why the history and not a count of rounds or pauses (stigmer#3663,
 * stigmer#3703): a loop is already bounded where it can happen (an empty
 * gate with no answer fails on its fourth read), so every round that
 * reaches this check was a real answer, and every pause a person's act; a
 * count would end a long job that never looped, such as one paused each
 * evening and resumed each morning. A count was also never the turn's:
 * the approval loop starts again after a pause or a recovery, while the
 * history is the whole turn's, the wait for a sandbox's pauses included.
 *
 * The turn ends as a deliberate limit, as the runner's cost cap and
 * tool-call limit end one: RUN_TERMINATED, stop cause `budget_reached`,
 * kind `turn_length`, with `TurnTooLong`'s sentence as status.error (the
 * details a person copies; a client words the ending from its kind). What
 * the turn finished is kept, and the next message carries it on. The
 * sentence names no number: the loop's count restarts after a pause, and
 * the answer ledger counts resolved gates rather than asks.
 *
 * Trade-offs:
 * - The limits are Temporal's defaults. A deployment that lowers its
 *   history limits has the engine terminate the turn first; the SDK does
 *   not expose the server's limit to read instead.
 * - `historySize` is zero on a Temporal server before 1.20, where the event
 *   count alone bounds the turn.
 * - Both values come with each workflow activation, so a replay reads what
 *   the original run read, and the check needs no `patched()` id.
 */
import type { WorkflowInfo } from "@temporalio/workflow";

/** The event count at which a turn stops: about 80% of Temporal's default 51,200. */
export const TURN_HISTORY_EVENT_LIMIT = 40_000;

/** The history size, in bytes, at which a turn stops: about 80% of Temporal's default 50 MB. */
export const TURN_HISTORY_BYTES_LIMIT = 40 * 1024 * 1024;

/** The stop detail kind of a turn that grew too long for one turn (module header). Wire value. */
export const TURN_LENGTH_STOP_KIND = "turn_length";

/** The stop cause of a turn that grew too long for one turn: a deliberate limit. Wire value. */
export const TURN_LENGTH_STOP_CAUSE = "budget_reached";

/** The person's sentence for a turn that grew too long for one turn (status.error). */
export const TURN_TOO_LONG_COPY =
  "This turn stopped because it waited for so many approvals or pauses that it can't go on as one turn. Send a message to carry on from where it stopped.";

/** Whether the turn's history has reached either limit, so it must do no more work after a person's act. */
export function turnHistoryFull(
  info: Pick<WorkflowInfo, "historyLength" | "historySize">,
): boolean {
  return (
    info.historyLength >= TURN_HISTORY_EVENT_LIMIT ||
    info.historySize >= TURN_HISTORY_BYTES_LIMIT
  );
}

/**
 * The turn grew too long to go on as one turn (module header). Thrown
 * inside the workflow and read by its ending write; never crosses a
 * payload.
 */
export class TurnTooLong extends Error {
  constructor() {
    super(TURN_TOO_LONG_COPY);
    this.name = "TurnTooLong";
  }
}
