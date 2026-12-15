/**
 * The pending-writes order every saver returns (`writes-order.ts`): the
 * checkpoint contract's path-less order, `(task id, idx)`, compared by the
 * library's comparator, so a special channel's negative index sorts first
 * in its task and task ids compare by code point; and the rows saver applies
 * it whatever order its store answers in.
 */

import { describe, expect, it } from "vitest";
import { JsonPlusSerializer, WRITES_IDX_MAP, INTERRUPT } from "@langchain/langgraph-checkpoint";
import { inWritesOrder } from "../writes-order.js";
import { RowsCheckpointSaver, type CheckpointRows, type StoredCheckpoint, type WriteRow } from "../rows.js";

describe("inWritesOrder", () => {
  it("orders by task id, then index, a special channel's negative index first", () => {
    const writes = [
      { task_id: "b", idx: 0 },
      { task_id: "a", idx: 1 },
      { task_id: "a", idx: WRITES_IDX_MAP[INTERRUPT]! },
      { task_id: "a", idx: 0 },
    ];
    expect(inWritesOrder(writes)).toEqual([
      { task_id: "a", idx: WRITES_IDX_MAP[INTERRUPT]! },
      { task_id: "a", idx: 0 },
      { task_id: "a", idx: 1 },
      { task_id: "b", idx: 0 },
    ]);
  });

  it("compares task ids by code point, as the contract does, not by UTF-16 unit", () => {
    // UTF-16 puts the astral character's lead surrogate (0xD83D) before 0xFFFF.
    expect(inWritesOrder([{ task_id: "\u{1F600}", idx: 0 }, { task_id: "￿", idx: 0 }]).map((w) => w.task_id)).toEqual(["￿", "\u{1F600}"]);
  });

  it("returns a new array and leaves the input as it was", () => {
    const writes = [{ task_id: "b", idx: 0 }, { task_id: "a", idx: 0 }];
    inWritesOrder(writes);
    expect(writes.map((w) => w.task_id)).toEqual(["b", "a"]);
  });
});

describe("RowsCheckpointSaver", () => {
  it("returns a checkpoint's pending writes in the contract's order whatever order the store answers in", async () => {
    const serde = new JsonPlusSerializer();
    const write = async (task_id: string, idx: number, value: string): Promise<WriteRow> => {
      const [type, bytes] = await serde.dumpsTyped(value);
      return { task_id, idx, channel: "messages", type, value: bytes };
    };
    const [cpType, cpBytes] = await serde.dumpsTyped({ v: 4, id: "cp-1", ts: "", channel_values: {}, channel_versions: {}, versions_seen: {} });
    const [, mdBytes] = await serde.dumpsTyped({});
    const stored: StoredCheckpoint = {
      row: { thread_id: "t", checkpoint_ns: "", checkpoint_id: "cp-1", parent_checkpoint_id: null, type: cpType, checkpoint: cpBytes, metadata: mdBytes },
      writes: [await write("task-b", 1, "b1"), await write("task-b", 0, "b0"), await write("task-a", 0, "a0")],
    };
    const rows: CheckpointRows = {
      getRow: async () => stored,
      listRows: async () => [stored],
      putRow: async () => undefined,
      putWriteRows: async () => undefined,
      deleteThread: async () => undefined,
    };

    const tuple = await new RowsCheckpointSaver(rows, serde).getTuple({ configurable: { thread_id: "t" } });

    expect(tuple?.pendingWrites).toEqual([
      ["task-a", "messages", "a0"],
      ["task-b", "messages", "b0"],
      ["task-b", "messages", "b1"],
    ]);
  });
});
