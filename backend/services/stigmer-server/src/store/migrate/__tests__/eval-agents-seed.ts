/**
 * The shared scenario (eval-agents-fixtures.ts) as SQL, for the two chain
 * tests: each driver seeds a database stopped before the linking step with
 * these statements, runs the rest of its chain, and reads back what
 * `expectLinked` checks. Kept as data so the two tests cannot seed
 * different servers.
 */
import { fromBinary } from "@bufbuild/protobuf";
import { expect } from "vitest";

import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";

import { LINKED, SCENARIO } from "./eval-agents-fixtures.js";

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

/** Every eval links as the scenario says, and only a linked row's stamp is reset. */
export function expectLinked(rows: ReadonlyArray<StoredEval>): void {
  expect(rows.map((row) => row.id).sort()).toEqual(Object.keys(LINKED).sort());
  for (const row of rows) {
    const stored = fromBinary(EvalSchema, row.data);
    const agentId = LINKED[row.id] ?? "";
    expect(stored.spec?.agentId, row.id).toBe(agentId);
    expect(stored.spec?.tag, row.id).toBe("stable");
    expect(row.listIndexedAt === null, row.id).toBe(agentId !== "");
  }
}
