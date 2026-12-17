/**
 * Pins the Postgres chain's two linking steps (postgres/migrations.ts, v5
 * and v6, over ../eval-agents.ts) on a database a release before them
 * left: the shared scenario is seeded at v4, the chain runs on, and each
 * eval holds the agent the scenario says, with only the linked rows'
 * list-index stamp reset so the open re-derives them; the first step logs
 * the linked count, and each step one warning naming the unlinked evals
 * with their digests; a rerun of the chain runs nothing again; an eval the
 * previous release made between the two steps is linked by the second; and
 * an eval another server writes between the step's read and its write
 * keeps that server's bytes and is named in the warning. The SQLite twin is
 * eval-agents.chain.test.ts.
 *
 * Gated on TEST_DATABASE_URL (postgres/__tests__/support.ts).
 */
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StoreLogger } from "../../logger.js";
import { linkEvalsToAgentsPostgres } from "../eval-agents.js";
import {
  CURRENT_SCHEMA_VERSION,
  getSchemaVersion,
  runMigrations,
} from "../../postgres/migrations.js";
import {
  createTestDatabase,
  testDatabaseAdminUrl,
  type TestDatabase,
} from "../../postgres/__tests__/support.js";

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
const BEFORE_LINKING = 4;

/** The first linking step; the second runs at the next version. */
const FIRST_LINK = 5;

describe.skipIf(testDatabaseAdminUrl() === undefined)(
  "postgres chain: linking evals to their agent",
  () => {
    let db: TestDatabase;
    let pool: pg.Pool;

    beforeEach(async () => {
      db = await createTestDatabase();
      pool = new pg.Pool({ connectionString: db.databaseUrl, max: 2 });
      const client = await pool.connect();
      try {
        await runMigrations(client, { through: BEFORE_LINKING });
        for (const row of seedRows()) {
          const columns = Object.keys(row.values);
          await client.query(
            `INSERT INTO ${row.table} (${columns.join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`,
            Object.values(row.values),
          );
        }
      } finally {
        client.release();
      }
    });

    afterEach(async () => {
      await pool.end();
      await db.drop();
    });

    async function migrate(logger: StoreLogger): Promise<void> {
      const client = await pool.connect();
      try {
        await runMigrations(client, { logger });
        expect(await getSchemaVersion(client)).toBe(CURRENT_SCHEMA_VERSION);
      } finally {
        client.release();
      }
    }

    async function storedEvals(): Promise<StoredEval[]> {
      const result = await pool.query<{
        id: string;
        data: Buffer;
        list_indexed_at: Date | null;
      }>(
        `SELECT id, data, list_indexed_at FROM resources WHERE kind = 'eval' ORDER BY id COLLATE "C"`,
      );
      return result.rows.map((row) => ({
        id: row.id,
        data: new Uint8Array(row.data),
        listIndexedAt: row.list_indexed_at?.toISOString() ?? null,
      }));
    }

    it("links each eval it can, reports the rest once a step, and runs once", async () => {
      const logger = {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
      } satisfies StoreLogger;
      await migrate(logger);
      expectLinked(await storedEvals());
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

      const before = await storedEvals();
      const again = {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
      } satisfies StoreLogger;
      await migrate(again);
      expect(await storedEvals()).toEqual(before);
      expect(again.info).not.toHaveBeenCalled();
      expect(again.warn).not.toHaveBeenCalled();
    });

    it("links an eval the previous release made between the two steps", async () => {
      const client = await pool.connect();
      try {
        await runMigrations(client, { through: FIRST_LINK });
        await client.query(
          `INSERT INTO resources (kind, id, data, updated_at, list_indexed_at) VALUES ('eval', $1, $2, $3, $4)`,
          [LATECOMER.id, LATECOMER.data, PROVEN_AT, PROVEN_AT],
        );
        await runMigrations(client);
      } finally {
        client.release();
      }
      expectLatecomerLinked(await storedEvals());
    });

    it("keeps an eval another server wrote between the read and the write, and names it", async () => {
      const client = await pool.connect();
      try {
        // The other server's push lands just before the step's first write.
        let raced = false;
        const racing = new Proxy(client, {
          get(target, property, receiver): unknown {
            if (property === "query") {
              return async (...args: unknown[]): Promise<unknown> => {
                const [sql] = args;
                if (
                  !raced &&
                  typeof sql === "string" &&
                  sql.trimStart().startsWith("UPDATE")
                ) {
                  raced = true;
                  await target.query(
                    `UPDATE resources SET data = $1 WHERE kind = 'eval' AND id = $2`,
                    [racedData(), RACED_ID],
                  );
                }
                return Reflect.apply(target.query, target, args);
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
        await linkEvalsToAgentsPostgres(racing, logger);
        expectRaced(await storedEvals(), logger.info, logger.warn);
      } finally {
        client.release();
      }
    });
  },
);
