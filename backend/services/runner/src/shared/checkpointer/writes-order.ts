/**
 * The order a checkpoint's pending writes come back in, from every saver.
 *
 * `@langchain/langgraph-checkpoint` 1.2 makes the order part of the saver
 * contract: `getTuple` and `list` return `pendingWrites` in `writesSortKey`
 * order, `(task path, task id, idx)`, and writes stored without a path sort
 * first, by task id (`BaseCheckpointSaver` in its `base.d.ts`). The runner's
 * savers store no task path (below), so every write is path-less and the
 * order is `(task id, idx)`, compared by the library's own comparator.
 *
 * Why the saver sorts rather than each store: the order is between the saver
 * and LangGraph, and the stores need not agree on it (the platform's
 * checkpoint lane answers in index order alone). One sort in the saver, over
 * the stored rows, holds for the checkpoint file, the relay and the lane,
 * and for any store after them. It runs before anything is deserialized,
 * because only the stored rows still carry `idx`.
 *
 * Why no task path is stored: LangGraph reads a checkpoint's stored write
 * order back only to rebuild a `DeltaChannel`, and it builds one only for a
 * state field declared as a `DeltaValue`; none of the runner's graphs
 * declares one, and
 * `activities/execute-deep-agent/__tests__/hermetic/no-delta-channels.test.ts`
 * fails the day one does. Live execution orders a superstep's tasks by path
 * itself. Storing the path would mean a column in the checkpoint file, a
 * field on the relay and on the platform's lane, and a cloud migration, for
 * an order nothing reads; the day a graph gains a `DeltaChannel`, the path
 * comes with it.
 */

import { compareWritesSortKeys, writesSortKey } from "@langchain/langgraph-checkpoint";

/** What a stored write is ordered by: its task and its index within the task's batch. */
export interface WriteOrderKey {
  readonly task_id: string;
  readonly idx: number;
}

/** `writes` in the contract's path-less order, `(task id, idx)`; a new array, the input untouched. */
export function inWritesOrder<W extends WriteOrderKey>(writes: readonly W[]): W[] {
  return [...writes].sort((a, b) =>
    compareWritesSortKeys(writesSortKey("", a.task_id, a.idx), writesSortKey("", b.task_id, b.idx)),
  );
}
