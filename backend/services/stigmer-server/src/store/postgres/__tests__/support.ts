/**
 * Postgres test-database provisioning. The driver's DB-backed tests need a
 * real Postgres (an emulator is never trusted for anything gate-adjacent);
 * they are gated on TEST_DATABASE_URL — an ADMIN connection URL (CI: the
 * service container; local: `make postgres-dev`). Unset → the suites show
 * as VISIBLE skips (never vacuous passes);
 * ci.stigmer-server provides the service container so CI always runs them.
 *
 * Each caller gets its own throwaway database (unique name, dropped on
 * teardown, with FORCE only when a test leaked a connection) — the same
 * isolation the sqlite tests get from temp-dir database files.
 */
import { randomBytes } from "node:crypto";

import pg from "pg";

/**
 * Admin URL; undefined disables (visible-skip) the DB-backed suites. Inside a
 * test gate (`STIGMER_TEST_GATE=1`) the gate provides Postgres, so a missing
 * URL is the gate's failure, not a skip: this throws, and every DB-backed
 * file fails by name at collection.
 */
export function testDatabaseAdminUrl(): string | undefined {
  const value = process.env.TEST_DATABASE_URL;
  const url = value !== undefined && value !== "" ? value : undefined;
  if (url === undefined && process.env.STIGMER_TEST_GATE === "1") {
    throw new Error("STIGMER_TEST_GATE=1 but TEST_DATABASE_URL is unset: the gate must provide Postgres");
  }
  return url;
}

export interface TestDatabase {
  databaseUrl: string;
  drop(): Promise<void>;
}

/** Creates a uniquely-named database on the admin server. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const adminUrl = testDatabaseAdminUrl();
  if (adminUrl === undefined) {
    throw new Error(
      "TEST_DATABASE_URL is not set — the caller must gate on testDatabaseAdminUrl()",
    );
  }

  // Lowercase hex keeps the identifier quoting-free and collision-safe.
  const name = `stigmer_test_${randomBytes(8).toString("hex")}`;

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    // CREATE DATABASE cannot be parameterized; the name is generated
    // above, never derived from input.
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;

  return {
    databaseUrl: url.toString(),
    async drop() {
      const dropper = new pg.Client({ connectionString: adminUrl });
      await dropper.connect();
      try {
        // `pool.end()` resolves before its clients have disconnected, and FORCE
        // would kill one mid-close with an unhandled 57P01 (#2019). A plain
        // drop waits up to 5 s for them to leave; past that a connection was
        // leaked, and FORCE keeps teardown from failing on it.
        try {
          await dropper.query(`DROP DATABASE IF EXISTS ${name}`);
        } catch (error) {
          if ((error as { code?: string }).code !== "55006") throw error;
          await dropper.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
        }
      } finally {
        await dropper.end();
      }
    },
  };
}
