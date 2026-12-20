/**
 * The shared scenario (eval-agents-fixtures.ts) as SQL, for the two chain
 * tests: each driver seeds a database stopped before the linking step with
 * these statements, runs the rest of its chain, and reads back what
 * `expectLinked` checks. Kept as data so the two tests cannot seed
 * different servers. The race each chain test stages (another server
 * pushing reviewer-evals between the step's read and its write) is here
 * too, with what both drivers must leave.
 */
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { expect } from "vitest";
import type { Mock } from "vitest";

import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/spec_pb";

import {
  ALPHA,
  LINKED,
  SCENARIO,
  UNLINKED,
  digestOf,
  evalRow,
} from "./eval-agents-fixtures.js";

/** One row to insert: the table, its columns, and the values in order. */
export interface SeedRow {
  readonly table: "resources" | "resource_names" | "organization_deletions";
  readonly values: Readonly<Record<string, string | Uint8Array>>;
}

/** The instant every seeded row's list facts are stamped proven at. */
export const PROVEN_AT = "2026-12-01T00:00:00.000Z";

export function seedRows(): SeedRow[] {
  const resource = (kind: string, id: string, data: Uint8Array): SeedRow => ({
    table: "resources",
    values: {
      kind,
      id,
      data,
      updated_at: PROVEN_AT,
      list_indexed_at: PROVEN_AT,
    },
  });
  return [
    ...SCENARIO.evals.map((row) => resource("eval", row.id, row.data)),
    ...SCENARIO.evalRuns.map((row) => resource("eval_run", row.id, row.data)),
    ...SCENARIO.agents.map((agent) =>
      resource("agent", agent.id, new TextEncoder().encode(agent.id)),
    ),
    ...SCENARIO.names.map(
      (name): SeedRow => ({
        table: "resource_names",
        values: {
          kind: "agent",
          ...name,
          state: "current",
          claimed_at: PROVEN_AT,
        },
      }),
    ),
    ...SCENARIO.previousNames.map(
      (name): SeedRow => ({
        table: "resource_names",
        values: {
          kind: "agent",
          ...name,
          state: "previous",
          claimed_at: PROVEN_AT,
        },
      }),
    ),
    ...SCENARIO.deletions.map(
      (deletion): SeedRow => ({
        table: "organization_deletions",
        values: { ...deletion, marked_at: PROVEN_AT },
      }),
    ),
  ];
}

/** An eval row as read back: its bytes and its list-index stamp. */
export interface StoredEval {
  readonly id: string;
  readonly data: Uint8Array;
  readonly listIndexedAt: string | null;
}

/**
 * Every eval links as the scenario says, and only a linked row's stamp is
 * reset; `except` names an eval the caller checks itself.
 */
export function expectLinked(
  rows: ReadonlyArray<StoredEval>,
  except = "",
): void {
  expect(rows.map((row) => row.id).sort()).toEqual(
    Object.keys(LINKED)
      .filter((id) => id !== except)
      .sort(),
  );
  for (const row of rows) {
    const stored = fromBinary(EvalSchema, row.data);
    const agentId = LINKED[row.id] ?? "";
    expect(stored.spec?.agentId, row.id).toBe(agentId);
    expect(stored.spec?.tag, row.id).toBe("stable");
    expect(row.listIndexedAt === null, row.id).toBe(agentId !== "");
  }
}

/**
 * The eval the previous release makes after the first linking step ran and
 * before the second: alpha's, which no eval holds yet (split ran on alpha
 * and on beta, so it links to neither).
 */
export const LATECOMER = evalRow("evs_01ii", "acme", "alpha-evals");

/** The latecomer holds alpha once the second step ran; the scenario's rows are as the first left them. */
export function expectLatecomerLinked(rows: ReadonlyArray<StoredEval>): void {
  const latecomer = rows.find((row) => row.id === LATECOMER.id);
  expect(latecomer).toBeDefined();
  expect(fromBinary(EvalSchema, latecomer!.data).spec?.agentId).toBe(ALPHA);
  expect(latecomer!.listIndexedAt).toBeNull();
  expectLinked(rows.filter((row) => row.id !== LATECOMER.id));
}

/** The eval another server pushes while the step runs: reviewer-evals. */
export const RACED_ID = "evs_01aa";

/** The bytes that server writes: reviewer-evals retagged, with no agent. */
export function racedData(): Uint8Array {
  const row = SCENARIO.evals.find((candidate) => candidate.id === RACED_ID);
  if (row === undefined) {
    throw new Error(`the scenario has no ${RACED_ID}`);
  }
  const pushed = fromBinary(EvalSchema, row.data);
  pushed.spec = create(EvalSpecSchema, { tag: "canary" });
  return toBinary(EvalSchema, pushed);
}

/**
 * The raced eval keeps the other server's bytes and stamp, every other
 * eval links as the scenario says, and the warning names the raced one
 * last as "changed while linking".
 */
export function expectRaced(
  rows: ReadonlyArray<StoredEval>,
  info: Mock,
  warn: Mock,
): void {
  const raced = rows.find((row) => row.id === RACED_ID);
  expect(raced?.data).toEqual(racedData());
  expect(raced?.listIndexedAt).toBe(PROVEN_AT);
  expectLinked(
    rows.filter((row) => row.id !== RACED_ID),
    RACED_ID,
  );
  expect(info).toHaveBeenCalledWith("evals linked to their agent", {
    count: 2,
  });
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0]?.[1]).toEqual({
    count: 5,
    sample: [
      ...UNLINKED,
      {
        org: "acme",
        slug: "reviewer-evals",
        id: RACED_ID,
        digest: digestOf(RACED_ID),
        reason: "changed while linking",
      },
    ],
  });
}
