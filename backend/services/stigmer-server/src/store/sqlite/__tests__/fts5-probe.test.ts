/**
 * Pins SqliteStore.open's FTS5 capability probe: when the running Node
 * build's SQLite lacks FTS5 (e.g. Node 23 builds that omit it), open()
 * closes the database before any migration runs and throws an error naming
 * process.version and the supported Node versions instead of the raw
 * "no such module: fts5" error from migration v1.
 *
 * Lives in its own file because vi.mock("node:sqlite") is module-scoped.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  execError: null as Error | null,
  execCalls: [] as string[],
  closeCalls: 0,
}));

vi.mock("node:sqlite", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:sqlite")>();
  class FakeDatabaseSync extends actual.DatabaseSync {
    override exec(sql: string): void {
      state.execCalls.push(sql);
      if (state.execError !== null && /USING fts5/i.test(sql)) {
        throw state.execError;
      }
      super.exec(sql);
    }

    override close(): void {
      state.closeCalls += 1;
      super.close();
    }
  }
  return { ...actual, DatabaseSync: FakeDatabaseSync };
});

import { SqliteStore } from "../store.js";

let tempDir: string;
let dbPath: string;

beforeEach(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), "stigmer-fts5-probe-"));
  dbPath = path.join(tempDir, "test.db");
  state.execError = null;
  state.execCalls = [];
  state.closeCalls = 0;
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("SqliteStore.open FTS5 probe", () => {
  it("closes the database before migrations and explains the Node version when FTS5 is missing", () => {
    const rawError = new Error("no such module: fts5");
    state.execError = rawError;

    let thrown: unknown;
    try {
      SqliteStore.open(dbPath);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    const err = thrown as Error;
    expect(err.message).toContain(process.version);
    expect(err.message).toContain("FTS5");
    expect(err.message).toContain("Node 22 (22.19 or newer) or Node 24 or newer");
    expect(err.cause).toBe(rawError);

    expect(state.closeCalls).toBe(1);
    expect(
      state.execCalls.some((sql) => /CREATE TABLE|schema_migrations/i.test(sql)),
    ).toBe(false);
  });

  it("rethrows unrelated probe errors unchanged after closing the database", () => {
    const diskError = new Error("disk I/O error");
    state.execError = diskError;

    expect(() => SqliteStore.open(dbPath)).toThrow(diskError);
    expect(state.closeCalls).toBe(1);
    expect(
      state.execCalls.some((sql) => /CREATE TABLE|schema_migrations/i.test(sql)),
    ).toBe(false);
  });
});
