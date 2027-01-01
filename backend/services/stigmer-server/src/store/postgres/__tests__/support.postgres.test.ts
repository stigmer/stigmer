/**
 * Pins test-database teardown (./support.ts): `drop()` lets a client that
 * `pool.end()` is still closing disconnect by itself, so the pool never emits
 * the 57P01 that failed whole shards (#2019), and it still drops a database a
 * test left a connection open on. The second case takes the 5 s Postgres waits.
 */
import pg from "pg";
import { describe, expect, it } from "vitest";

import { createTestDatabase, testDatabaseAdminUrl } from "./support.js";

describe.skipIf(testDatabaseAdminUrl() === undefined)(
  "createTestDatabase drop()",
  () => {
    it("does not terminate a client that pool.end() is still closing", async () => {
      const db = await createTestDatabase();
      const pool = new pg.Pool({ connectionString: db.databaseUrl });
      const errors: Error[] = [];
      pool.on("error", (error) => errors.push(error));
      const closed = new Promise((resolve) => pool.once("remove", resolve));

      // Hold the close back so drop() always arrives before the client has left.
      const client = await pool.connect();
      const closing = client as unknown as { end(done: () => void): void };
      const end = closing.end.bind(client);
      closing.end = (done) => void setTimeout(end, 200, done);
      client.release();

      await pool.end();
      await db.drop();
      await closed;

      expect(errors).toEqual([]);
    });

    it("drops a database a test left a connection open on", async () => {
      const db = await createTestDatabase();
      const leaked = new pg.Client({ connectionString: db.databaseUrl });
      const terminated = new Promise((resolve) => leaked.on("error", resolve));
      await leaked.connect();

      await db.drop();

      expect(await terminated).toMatchObject({ code: "57P01" });
    });
  },
);
