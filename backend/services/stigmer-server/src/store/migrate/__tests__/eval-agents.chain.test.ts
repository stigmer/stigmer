/**
 * Pins the SQLite chain's two linking steps (sqlite/migrations.ts, v4 and
 * v5, over ../eval-agents.ts) on a database a release before them left:
 * the shared scenario is seeded at v3, the chain runs on, and each eval
 * holds the agent the scenario says, with only the linked rows' list-index
 * stamp reset so the open re-derives them; the first step logs the linked
 * count, and each step one warning naming the unlinked evals with their
 * digests; a reopen runs nothing again; an eval the previous release made
 * between the two steps is linked by the second; and an eval another
 * server writes between the step's read and its write keeps that server's
 * bytes and is named in the warning. The matcher's own cases are
 * eval-agents.test.ts's.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StoreLogger } from "../../logger.js";
import { linkEvalsToAgentsSqlite } from "../eval-agents.js";
import {
  CURRENT_SCHEMA_VERSION,
  getSchemaVersion,
  runMigrations,
} from "../../sqlite/migrations.js";

import { UNLINKED } from "./eval-agents-fixtures.js";
import {
  LATECOMER,
  PROVEN_AT,
  RACED_ID,
  expectLatecomerLinked,
  expectLinked,
  expectRaced,
  racedData,
  seedRows,
} from "./eval-agents-seed.js";
import type { StoredEval } from "./eval-agents-seed.js";

/** The last version before the linking step. */
const BEFORE_LINKING = 3;

/** The first linking step; the second runs at the next version. */
const FIRST_LINK = 4;

describe("sqlite chain: linking evals to their agent", () => {
  let dir: string;
  let db: DatabaseSync;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "stigmer-eval-agents-"));
    db = new DatabaseSync(path.join(dir, "stigmer.db"));
    runMigrations(db, { through: BEFORE_LINKING });
    for (const row of seedRows()) {
      const columns = Object.keys(row.values);
      db.prepare(
        `INSERT INTO ${row.table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      ).run(...Object.values(row.values));
    }
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function storedEvals(): StoredEval[] {
    return (
      db
        .prepare(
          `SELECT id, data, list_indexed_at FROM resources WHERE kind = 'eval' ORDER BY id`,
        )
        .all() as Array<{
        id: string;
        data: Uint8Array;
        list_indexed_at: string | null;
      }>
    ).map((row) => ({
      id: row.id,
      data: row.data,
      listIndexedAt: row.list_indexed_at,
    }));
  }

  it("links each eval it can, reports the rest once a step, and runs once", () => {
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
    } satisfies StoreLogger;
    runMigrations(db, { logger });
    expect(getSchemaVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
    expectLinked(storedEvals());
    expect(logger.info).toHaveBeenCalledWith("evals linked to their agent", {
      count: 3,
    });
    expect(logger.info).toHaveBeenCalledTimes(1);
    // The second step finds the same evals no agent claims, and says so
    // again: a database upgraded across both steps hears it twice.
    expect(logger.warn).toHaveBeenCalledTimes(2);
    for (const call of logger.warn.mock.calls) {
      expect(call[1]).toEqual({ count: 4, sample: UNLINKED });
    }

    const before = storedEvals();
    const again = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
    } satisfies StoreLogger;
    runMigrations(db, { logger: again });
    expect(storedEvals()).toEqual(before);
    expect(again.info).not.toHaveBeenCalled();
    expect(again.warn).not.toHaveBeenCalled();
  });

  it("links an eval the previous release made between the two steps", () => {
    runMigrations(db, { through: FIRST_LINK });
    db.prepare(
      `INSERT INTO resources (kind, id, data, updated_at, list_indexed_at) VALUES ('eval', ?, ?, ?, ?)`,
    ).run(LATECOMER.id, LATECOMER.data, PROVEN_AT, PROVEN_AT);
    runMigrations(db);
    expectLatecomerLinked(storedEvals());
  });

  it("keeps an eval another server wrote between the read and the write, and names it", () => {
    // The step prepares its update once it has read and matched every row:
    // the other server's push lands right then.
    const racing = new Proxy(db, {
      get(target, property, receiver): unknown {
        if (property === "prepare") {
          return (sql: string) => {
            if (sql.trimStart().startsWith("UPDATE")) {
              target
                .prepare(
                  `UPDATE resources SET data = ? WHERE kind = 'eval' AND id = ?`,
                )
                .run(racedData(), RACED_ID);
            }
            return target.prepare(sql);
          };
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
    } satisfies StoreLogger;
    linkEvalsToAgentsSqlite(racing, logger);
    expectRaced(storedEvals(), logger.info, logger.warn);
  });
});
