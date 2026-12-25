/**
 * node:sqlite driver: one database file, fixed pragmas, the physical
 * layout every driver shares (kind = the enum's proto name, data = the
 * marshaled protobuf bytes) and full-scan semantics. Physical indexing is
 * deliberately NOT added here (laptop-scale stores scan); the interface's
 * named methods guarantee indexability, which the Postgres driver uses.
 *
 * Write serialization: node:sqlite is synchronous on a single connection,
 * which serializes writes for free — the accepted trade-off is that a
 * large full-scan read blocks the event loop momentarily, fine at laptop
 * scale. updateResource additionally wraps its read-modify-write in BEGIN
 * IMMEDIATE, so the transaction also excludes OTHER processes sharing the
 * database file.
 *
 * insertResource and deleteResource with a permission change run under
 * BEGIN IMMEDIATE too, so an organization's history numbers are read and
 * written by one writer at a time (../permission-history.ts).
 *
 * Multi-statement operations (setAuditTag, upsertSearchIndex,
 * pendingOAuthStates.getAndDelete) run in explicit transactions. All code between BEGIN
 * and COMMIT is synchronous — nothing can interleave into an open
 * transaction on the sole connection.
 *
 * Proven by __tests__/ (the schema chain and its snapshot,
 * per-method contracts, the permanent FTS5 probe) and end-to-end by
 * the conformance suites on local.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { fromBinary, toBinary } from "@bufbuild/protobuf";
import type { DescMessage, MessageShape } from "@bufbuild/protobuf";

import type { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import {
  AuditNotFoundError,
  PENDING_OAUTH_STATE_TTL_MS,
  ResourceNotFoundError,
} from "../interface.js";
import type {
  AuditRecord,
  BootstrapStateStore,
  ConnectAttemptRecord,
  ConnectAttemptStore,
  ConnectLinkRecord,
  ConnectLinkStore,
  OAuthClientRegistrationStore,
  ResourceNameClaim,
  ResourceNameEntry,
  ResourceNameHolder,
  ResourceNameKey,
  ResourceNameRename,
  ResourceNameRenamed,
  ResourceNameStore,
  ResourceNameUndo,
  PendingOAuthState,
  PendingSignInAnswer,
  StoredPendingOAuthState,
  OrganizationDeletion,
  OrganizationDeletionStore,
  PendingOAuthStateStore,
  RawResourceDocument,
  ResourceReadForWrite,
  RoutineFireCursor,
  RoutineFireRecord,
  SearchIndexEntry,
  SearchIndexHit,
  SearchIndexQuery,
  SearchIndexQueryResult,
  Store,
  StoreOpenOptions,
} from "../interface.js";
import {
  ListIndexRegistry,
  assertListIndexLimit,
  listIndexFactsOf,
  matchesListIndexQuery,
  mergeListIndexRows,
  sameListKeyRows,
} from "../list-index.js";
import { stampEtag } from "../etag.js";
import { fileBlobRefusal } from "../file-blobs.js";
import type {
  FileBlobRecord,
  FileBlobState,
  FileBlobStore,
  FileRemoval,
} from "../file-blobs.js";
import type {
  ListIndexDeclaration,
  ListIndexFacts,
  ListIndexQuery,
  ListIndexRow,
  ListIndexSweep,
} from "../list-index.js";
import { provenReads } from "./list-index-read.js";
import { NOOP_STORE_LOGGER } from "../logger.js";
import {
  QueuedSessionMessageGoneError,
  SessionEventConflictError,
  assertSessionEventLimit,
  dedupeSessionEventDrafts,
  gatesOfDraft,
  openGatesOf,
  sameBytes,
} from "../session-events.js";
import type {
  OpenSessionEventGate,
  QueuedSessionMessage,
  ResourceEventWriteResult,
  ResourceEventWriter,
  SessionEventAppend,
  SessionEventContext,
  SessionEventDraft,
  SessionEventGateDeclaration,
  SessionEventGuard,
  SessionEventOrgQuery,
  SessionEventQuery,
  SessionEventRecord,
  SessionEventScope,
  SessionEventStore,
  SessionQueueScope,
  SessionQueueWriteResult,
  SessionQueueWriter,
} from "../session-events.js";
import type { StoreLogger } from "../logger.js";
import { assertRenameMoves, provisionalHoldOf } from "../resource-names.js";
import {
  apiResourceKindName,
  filterRowsByField,
  filterRowsByLabel,
  scanForFieldMatch,
} from "../proto-fields.js";
import {
  assertPermissionChangeKind,
  PERMISSION_HISTORY_COLUMNS,
  permissionHistoryBounds,
  permissionHistoryEntryOf,
  permissionHistoryPruneBounds,
  permissionHistoryRecordOf,
} from "../permission-history.js";
import type {
  PermissionChange,
  PermissionHistoryEntry,
  PermissionHistoryPage,
  PermissionHistoryRecord,
} from "../permission-history.js";
import { decodeFiredBy, encodeFiredBy } from "../fired-by.js";
import { pendingSignInAnswerOf } from "../pending-sign-in-answer.js";
import { instantNotBefore, rfc3339Seconds } from "../rfc3339.js";
import { normalizeBm25Score, renderFts5MatchExpression } from "./fts5.js";
import { runMigrations } from "./migrations.js";

// The logging seam lived here first; re-exported after its
// promotion to ../logger.ts (second consumer: the Postgres driver) so the
// import path stays stable for existing consumers.
export type { StoreLogger } from "../logger.js";

/**
 * `updated_at` and the list index's stamp, to the millisecond. Evaluated
 * twice in one statement it yields one value (sqlite fixes 'now' per
 * statement step), so a row this driver writes is stamped with exactly its
 * `updated_at`; a writer that does not know the index writes
 * `datetime('now')`, whole seconds, which never equals a stamp.
 */
const NOW = `strftime('%Y-%m-%d %H:%M:%f', 'now')`;

/** The one upsert every resource write goes through (postgres/store.ts's twin). */
const UPSERT_RESOURCE_SQL = `INSERT OR REPLACE INTO resources
  (kind, id, data, updated_at, list_org, list_created_at, list_index_revision, list_indexed_at)
  VALUES (?, ?, ?, ${NOW}, ?, ?, ?, ${NOW})`;

/** insertResource's create-only write: the primary key (kind, id) decides, and a held id changes nothing. */
const INSERT_NEW_RESOURCE_SQL = `INSERT INTO resources
  (kind, id, data, updated_at, list_org, list_created_at, list_index_revision, list_indexed_at)
  VALUES (?, ?, ?, ${NOW}, ?, ?, ?, ${NOW})
  ON CONFLICT (kind, id) DO NOTHING`;

/**
 * The rows of a kind whose facts are not proven current under a revision
 * (list-index.ts; postgres/store.ts's twin). A row's list columns sit
 * after its blob in the record and sqlite reaches them only by walking the
 * blob's overflow pages, so any predicate checked per row of the kind
 * costs a read of every blob (measured: 11 ms, and 72 ms for an OR over
 * the revision, across 1,279 rows of 37 KB). Every arm is therefore one
 * index range that fetches a row only when it matches, and names its
 * index: without statistics the planner prefers the primary key for
 * `kind = ?`, and `INDEXED BY` fails the statement rather than fall back
 * to a scan. The arms overlap (an unstamped row has no revision either),
 * so the caller keeps one row per id. Parameters: kind, kind, kind,
 * revision, kind, revision.
 */
const UNPROVEN_ROWS_SQL = `
  SELECT id, data FROM resources INDEXED BY idx_resources_list_unproven
  WHERE kind = ? AND list_indexed_at IS NOT updated_at
  UNION ALL
  SELECT id, data FROM resources INDEXED BY idx_resources_list_revision
  WHERE kind = ? AND list_index_revision IS NULL
  UNION ALL
  SELECT id, data FROM resources INDEXED BY idx_resources_list_revision
  WHERE kind = ? AND list_index_revision < ?
  UNION ALL
  SELECT id, data FROM resources INDEXED BY idx_resources_list_revision
  WHERE kind = ? AND list_index_revision > ?`;

function unprovenRowsParams(
  kindName: string,
  revision: number,
): Array<string | number> {
  return [kindName, kindName, kindName, revision, kindName, revision];
}

/** Keeps the first row per id; the unproven arms overlap. */
function oneRowPerId<T extends { readonly id: string }>(
  rows: ReadonlyArray<T>,
): T[] {
  const seen = new Set<string>();
  return rows.filter((row) =>
    seen.has(row.id) ? false : (seen.add(row.id), true),
  );
}

/** How many unproven rows the reconciliation at open decodes per statement. */
const RECONCILE_BATCH = 500;

/**
 * The ids of a kind's rows stamped current with no facts, and the
 * revision each was stamped under (postgres/store.ts's twin): the rows
 * marked because their bytes do not decode, plus any stamped under
 * another revision, which the caller drops. One range of the created
 * index, named, with the revision checked by the caller (measured, with
 * no statistics and after ANALYZE: `SEARCH resources USING INDEX
 * idx_resources_list_created (kind=? AND list_created_at=?)`). Parameter:
 * kind.
 */
const FACTLESS_ROWS_SQL = `
  SELECT id, list_index_revision AS revision
  FROM resources INDEXED BY idx_resources_list_created
  WHERE kind = ? AND list_created_at IS NULL AND list_indexed_at = updated_at`;

/**
 * FACTLESS_ROWS_SQL in id batches with the bytes, for the reconciliation
 * at open, in the created index's own id order. Parameters: kind, the
 * last id read, the batch size.
 */
const FACTLESS_ROWS_BATCH_SQL = `
  SELECT id, data, list_index_revision AS revision
  FROM resources INDEXED BY idx_resources_list_created
  WHERE kind = ? AND list_created_at IS NULL AND list_indexed_at = updated_at
    AND id > ?
  ORDER BY id LIMIT ?`;

/** How many ids the reconciliation's line about rows that do not decode names. */
const UNDECODABLE_IDS_LOGGED = 10;

/** What a read logs once, when it marks a row that does not decode. */
const MARKED_ONE_MESSAGE =
  "list index: a row does not decode; marked, lists skip it until it is rewritten";

/** What the reconciliation at open logs once per kind with rows that do not decode. */
const MARKED_AT_OPEN_MESSAGE =
  "list index: rows do not decode; lists skip them until they are rewritten";

/** What one row's bytes told a read (postgres/store.ts's twin). */
type RowJudgement =
  | { readonly decoded: true; readonly facts: ListIndexFacts }
  | { readonly decoded: false; readonly marked: boolean };

/**
 * Probes the opened connection for SQLite FTS5 support before migrations run.
 * Uses a TEMP virtual table so the probe leaves nothing in the database file
 * (`PRAGMA temp_store=MEMORY` keeps it in memory). When FTS5 is absent, fails
 * with a clear error naming the Node version instead of the raw SQLite error
 * from migration v1.
 */
function assertFts5Available(db: DatabaseSync): void {
  try {
    db.exec("CREATE VIRTUAL TABLE temp._stigmer_fts5_probe USING fts5(x)");
    db.exec("DROP TABLE temp._stigmer_fts5_probe");
  } catch (error) {
    if (error instanceof Error && /no such module:\s*fts5/i.test(error.message)) {
      throw new Error(
        `The SQLite built into Node ${process.version} has no FTS5 (needed for search). ` +
          "Use Node 22 (22.19 or newer) or Node 24 or newer.",
        { cause: error },
      );
    }
    throw error;
  }
}

export class SqliteStore implements Store {
  readonly bootstrapState: BootstrapStateStore;
  readonly resourceNames: ResourceNameStore;
  readonly pendingOAuthStates: PendingOAuthStateStore;
  readonly oauthClientRegistrations: OAuthClientRegistrationStore;
  readonly connectLinks: ConnectLinkStore;
  readonly connectAttempts: ConnectAttemptStore;
  readonly organizationDeletions: OrganizationDeletionStore;
  readonly sessionEvents: SessionEventStore;
  readonly files: FileBlobStore;

  private db: DatabaseSync | undefined;
  private readonly dbPath: string;
  private readonly logger: StoreLogger;
  private readonly listIndexes: ListIndexRegistry;
  private readonly gates: SessionEventGateDeclaration | undefined;

  private constructor(
    db: DatabaseSync,
    dbPath: string,
    logger: StoreLogger,
    listIndexes: ListIndexRegistry,
    gates: SessionEventGateDeclaration | undefined,
  ) {
    this.db = db;
    this.dbPath = dbPath;
    this.logger = logger;
    this.listIndexes = listIndexes;
    this.gates = gates;
    this.bootstrapState = new SqliteBootstrapStateStore(() => this.open());
    this.resourceNames = new SqliteResourceNameStore(() => this.open());
    this.pendingOAuthStates = new SqlitePendingOAuthStateStore(() =>
      this.open(),
    );
    this.oauthClientRegistrations = new SqliteOAuthClientRegistrationStore(
      () => this.open(),
    );
    this.connectLinks = new SqliteConnectLinkStore(() => this.open());
    this.connectAttempts = new SqliteConnectAttemptStore(() => this.open());
    this.organizationDeletions = new SqliteOrganizationDeletionStore(() =>
      this.open(),
    );
    this.sessionEvents = new SqliteSessionEventStore(() => this.open(), gates);
    this.files = new SqliteFileBlobStore(() => this.open(), listIndexes);
  }

  /**
   * Opens (or creates) the database at dbPath, applies the pragmas in
   * order, brings the schema up to date (migrations.ts) and reconciles the list index
   * (derives the facts of every unproven row of a declared kind).
   */
  static open(
    dbPath: string,
    logger: StoreLogger = NOOP_STORE_LOGGER,
    options: StoreOpenOptions = {},
  ): SqliteStore {
    const listIndexes = new ListIndexRegistry(options.listIndexes ?? []);
    const dir = path.dirname(dbPath);
    if (dir !== "" && dir !== ".") {
      mkdirSync(dir, { recursive: true });
    }

    const db = new DatabaseSync(dbPath);

    // Pragma order is contract (journal_mode first).
    db.exec("PRAGMA journal_mode=WAL"); // Write-Ahead Logging for concurrent reads
    db.exec("PRAGMA synchronous=NORMAL"); // Balance between durability and speed
    db.exec("PRAGMA busy_timeout=5000"); // Wait up to 5s for locks
    db.exec("PRAGMA cache_size=-64000"); // 64MB page cache
    db.exec("PRAGMA foreign_keys=ON"); // On, though no FK is declared today
    db.exec("PRAGMA temp_store=MEMORY"); // Keep temp tables in memory

    try {
      assertFts5Available(db);
      runMigrations(db, { logger });
    } catch (error) {
      db.close();
      throw error;
    }

    const store = new SqliteStore(db, dbPath, logger, listIndexes, options.sessionEventGates);
    try {
      store.reconcileListIndexes();
      store.reconcileSessionEventGates();
    } catch (error) {
      db.close();
      throw error;
    }
    return store;
  }

  /** Filesystem path of the database file. */
  path(): string {
    return this.dbPath;
  }

  // ---------------------------------------------------------------------------
  // Resource operations
  // ---------------------------------------------------------------------------

  async saveResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    msg: MessageShape<Desc>,
  ): Promise<void> {
    const db = this.open();
    stampEtag(schema, msg);
    const data = toBinary(schema, msg);
    const kindName = apiResourceKindName(kind);
    const facts = this.listIndexes.factsOf(kind, msg);
    if (facts === undefined) {
      db.prepare(UPSERT_RESOURCE_SQL).run(kindName, id, data, null, null, null);
      return;
    }
    db.exec("BEGIN");
    try {
      db.prepare(UPSERT_RESOURCE_SQL).run(
        kindName,
        id,
        data,
        facts.org,
        facts.createdAt,
        facts.revision,
      );
      replaceListKeys(db, kindName, id, facts);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async insertResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    msg: MessageShape<Desc>,
    change?: PermissionChange,
  ): Promise<boolean> {
    assertPermissionChangeKind(kind, change);
    stampEtag(schema, msg);
    const db = this.open();
    const data = toBinary(schema, msg);
    const kindName = apiResourceKindName(kind);
    const facts = this.listIndexes.factsOf(kind, msg);
    const insert = db.prepare(INSERT_NEW_RESOURCE_SQL);
    if (facts === undefined && change === undefined) {
      return Number(insert.run(kindName, id, data, null, null, null).changes) > 0;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const inserted =
        Number(
          insert.run(
            kindName,
            id,
            data,
            facts?.org ?? null,
            facts?.createdAt ?? null,
            facts?.revision ?? null,
          ).changes,
        ) > 0;
      if (inserted && facts !== undefined) {
        replaceListKeys(db, kindName, id, facts);
      }
      if (inserted && change !== undefined) {
        appendPermissionHistory(db, permissionHistoryEntryOf(change, "granted", id, data));
      }
      db.exec("COMMIT");
      return inserted;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async getResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);
    const row = db
      .prepare(`SELECT data FROM resources WHERE kind = ? AND id = ?`)
      .get(kindName, id) as { data: Uint8Array } | undefined;
    if (row === undefined) {
      throw new ResourceNotFoundError(`${kindName}/${id}`);
    }
    return fromBinary(schema, row.data);
  }

  async readResourceForWrite<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
  ): Promise<ResourceReadForWrite<Desc>> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);
    const row = db
      .prepare(`SELECT data FROM resources WHERE kind = ? AND id = ?`)
      .get(kindName, id) as { data: Uint8Array } | undefined;
    if (row === undefined) {
      throw new ResourceNotFoundError(`${kindName}/${id}`);
    }
    return { resource: fromBinary(schema, row.data), bytes: row.data };
  }

  async swapResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    expectedBytes: Uint8Array,
    resource: MessageShape<Desc>,
  ): Promise<boolean> {
    stampEtag(schema, resource);
    return this.replaceResourceDataIfUnchanged(
      kind,
      id,
      expectedBytes,
      toBinary(schema, resource),
    );
  }

  async updateResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    modify: (msg: MessageShape<Desc>) => void,
  ): Promise<MessageShape<Desc>> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);

    // BEGIN IMMEDIATE takes the write lock up front, so the
    // read-modify-write also excludes other PROCESSES on the same file.
    // `modify` is synchronous
    // by contract (interface.ts): nothing can interleave into the open
    // transaction on this sole connection.
    db.exec("BEGIN IMMEDIATE");
    try {
      const row = db
        .prepare(
          `SELECT data, list_indexed_at IS updated_at AS stamped, list_index_revision
           FROM resources WHERE kind = ? AND id = ?`,
        )
        .get(kindName, id) as
        | {
            data: Uint8Array;
            stamped: number;
            list_index_revision: number | null;
          }
        | undefined;
      if (row === undefined) {
        throw new ResourceNotFoundError(`${kindName}/${id}`);
      }

      const msg = fromBinary(schema, row.data);
      const before = this.listIndexes.factsOf(kind, msg);
      modify(msg);
      stampEtag(schema, msg);
      const after = this.listIndexes.factsOf(kind, msg);

      const data = toBinary(schema, msg);
      db.prepare(UPSERT_RESOURCE_SQL).run(
        kindName,
        id,
        data,
        after?.org ?? null,
        after?.createdAt ?? null,
        after?.revision ?? null,
      );
      if (
        after !== undefined &&
        (row.stamped !== 1 ||
          row.list_index_revision !== after.revision ||
          before === undefined ||
          !sameListKeyRows(before, after))
      ) {
        replaceListKeys(db, kindName, id, after);
      }

      db.exec("COMMIT");
      return msg;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async listResources(kind: ApiResourceKind): Promise<Uint8Array[]> {
    const db = this.open();
    const rows = db
      .prepare(`SELECT data FROM resources WHERE kind = ?`)
      .all(apiResourceKindName(kind)) as Array<{ data: Uint8Array }>;
    // node:sqlite materializes a fresh Uint8Array per row — no buffer-reuse
    // copy is needed.
    return rows.map((row) => row.data);
  }

  async queryResources<K extends string>(
    declaration: ListIndexDeclaration<K>,
    query: ListIndexQuery<K>,
  ): Promise<ListIndexRow[]> {
    return this.readListIndex(declaration, query, false).rows;
  }

  async queryResourcesForSweep<K extends string>(
    declaration: ListIndexDeclaration<K>,
    query: ListIndexQuery<K>,
  ): Promise<ListIndexSweep> {
    return this.readListIndex(declaration, query, true);
  }

  /**
   * Both list reads (postgres/store.ts's twin); `undecodable` is complete
   * only for a sweep, which alone reads the kind's marked rows.
   */
  private readListIndex<K extends string>(
    declaration: ListIndexDeclaration<K>,
    query: ListIndexQuery<K>,
    sweep: boolean,
  ): ListIndexSweep {
    this.listIndexes.require(declaration);
    assertListIndexLimit(query.limit);
    const db = this.open();
    const kindName = apiResourceKindName(declaration.kind);

    // A key read is driven from the key table (CROSS JOIN fixes sqlite's
    // join order), so only the rows the key names are ever read; several
    // keys are one such read each, and a creation window two ranges of
    // each (list-index-read.ts, provenReads), merged below
    // (postgres/store.ts's twin). An empty key list matches no proven
    // row, but the unproven rows are still judged, so a sweep hears of a
    // damaged one.
    const reads = provenReads(kindName, declaration.revision, query);
    const proven: ListIndexRow[] = [];
    for (const read of reads) {
      const rows = db.prepare(read.sql).all(...read.params) as Array<{
        id: string;
        data: Uint8Array;
        created_at: string;
      }>;
      for (const row of rows) {
        proven.push({
          id: row.id,
          data: row.data,
          cursor: { createdAt: row.created_at, id: row.id },
        });
      }
    }

    const unproven = oneRowPerId(
      db
        .prepare(UNPROVEN_ROWS_SQL)
        .all(...unprovenRowsParams(kindName, declaration.revision)) as Array<{
        id: string;
        data: Uint8Array;
      }>,
    );
    const unprovenRows: ListIndexRow[] = [];
    const undecodable = new Set<string>();
    for (const row of unproven) {
      const judged = this.deriveAndRepair(declaration, row.id, row.data);
      if (!judged.decoded) {
        undecodable.add(row.id);
        if (judged.marked) {
          this.logger.warn(MARKED_ONE_MESSAGE, { kind: kindName, id: row.id });
        }
      } else if (matchesListIndexQuery(row.id, judged.facts, query)) {
        unprovenRows.push({
          id: row.id,
          data: row.data,
          cursor: { createdAt: judged.facts.createdAt, id: row.id },
        });
      }
    }
    if (sweep) {
      for (const row of db.prepare(FACTLESS_ROWS_SQL).all(kindName) as Array<{
        id: string;
        revision: number | null;
      }>) {
        if (row.revision === declaration.revision) {
          undecodable.add(row.id);
        }
      }
    }
    return {
      rows: mergeListIndexRows(proven, unprovenRows, query.limit),
      undecodable: [...undecodable].sort(),
    };
  }

  async deleteResource(
    kind: ApiResourceKind,
    id: string,
    change?: PermissionChange,
  ): Promise<boolean> {
    assertPermissionChangeKind(kind, change);
    const db = this.open();
    const kindName = apiResourceKindName(kind);
    if (change === undefined) {
      const removed = db
        .prepare(`DELETE FROM resources WHERE kind = ? AND id = ?`)
        .run(kindName, id).changes;
      db.prepare(`DELETE FROM resource_list_keys WHERE kind = ? AND id = ?`).run(
        kindName,
        id,
      );
      return Number(removed) > 0;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const removed = db
        .prepare(`DELETE FROM resources WHERE kind = ? AND id = ? RETURNING data`)
        .all(kindName, id) as Array<{ data: Uint8Array }>;
      db.prepare(`DELETE FROM resource_list_keys WHERE kind = ? AND id = ?`).run(
        kindName,
        id,
      );
      const row = removed[0];
      if (row !== undefined) {
        appendPermissionHistory(db, permissionHistoryEntryOf(change, "revoked", id, row.data));
      }
      db.exec("COMMIT");
      return row !== undefined;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async writeResourceAppendingEvents<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    write: ResourceEventWriter<Desc>,
    scope: SessionEventScope,
  ): Promise<ResourceEventWriteResult<Desc>> {
    const db = this.open();
    const declaration = this.listIndexes.declarationOf(kind);
    const kindName = apiResourceKindName(kind);
    if (declaration === undefined) {
      throw new Error(`${kindName} is not list-indexed; it cannot write session events`);
    }

    // BEGIN IMMEDIATE serializes every writer of the file, so the session's
    // numbers, times and working count are read and written by one writer
    // at a time (postgres/store.ts takes the session's lock for the same).
    // Everything until COMMIT is synchronous.
    db.exec("BEGIN IMMEDIATE");
    try {
      const sessionId =
        scope.sessionId ?? storedSessionOf(db, declaration, id, scope.sessionKey);
      const stored = db
        .prepare(
          `SELECT data, list_indexed_at IS updated_at AS stamped, list_index_revision
           FROM resources WHERE kind = ? AND id = ?`,
        )
        .get(kindName, id) as
        | { data: Uint8Array; stamped: number; list_index_revision: number | null }
        | undefined;
      const previous = stored === undefined ? undefined : fromBinary(schema, stored.data);
      const before = previous === undefined ? undefined : listIndexFactsOf(declaration, previous);
      if (before !== undefined) {
        assertSameSession(kindName, id, sessionId, keyValue(before, scope.sessionKey));
      }

      let context: SessionEventContext = {
        othersWorking: 0,
        latestStateType: undefined,
        latestState: undefined,
        runOfNewestType: undefined,
        othersWaiting: [],
        gates: [],
        runEvents: [],
        othersPaused: [],
        queuedCount: 0,
        queued: [],
      };
      if (sessionId !== "") {
        const latestState = latestOfTypes(db, sessionId, scope.stateEventTypes);
        const othersWaiting =
          scope.waitingKey === undefined
            ? []
            : othersHolding(db, declaration, id, scope.waitingKey, sessionId);
        const queued = scope.queued === true ? queuedOf(db, sessionId) : [];
        context = {
          othersWorking: othersHolding(db, declaration, id, scope.workingKey, sessionId).length,
          latestStateType: latestState?.type,
          latestState,
          runOfNewestType:
            scope.runOfNewestType === undefined
              ? undefined
              : runOfNewestOfType(db, sessionId, scope.runOfNewestType),
          othersWaiting,
          gates:
            scope.waitingKey === undefined ? [] : openGatesOfRuns(db, sessionId, [...othersWaiting, id]),
          runEvents:
            scope.runEventTypes === undefined ? [] : eventsOfRun(db, sessionId, id, scope.runEventTypes),
          othersPaused:
            scope.pausedKey === undefined ? [] : othersHolding(db, declaration, id, scope.pausedKey, sessionId),
          queuedCount: scope.queued === true ? queued.length : queuedCountOf(db, sessionId),
          queued,
        };
      }
      const outcome = write(previous, context);
      if (sessionId === "" && outcome.events.length > 0) {
        throw new Error(`${kindName}/${id} is in no session; it cannot write session events`);
      }

      let row: MessageShape<Desc> | undefined;
      let org = before?.org ?? "";
      if ("put" in outcome) {
        row = outcome.put;
        stampEtag(schema, row);
        const after = listIndexFactsOf(declaration, row);
        assertSameSession(kindName, id, sessionId, keyValue(after, scope.sessionKey));
        org = after.org;
        db.prepare(UPSERT_RESOURCE_SQL).run(
          kindName,
          id,
          toBinary(schema, row),
          after.org,
          after.createdAt,
          after.revision,
        );
        if (
          stored === undefined ||
          stored.stamped !== 1 ||
          stored.list_index_revision !== after.revision ||
          before === undefined ||
          !sameListKeyRows(before, after)
        ) {
          replaceListKeys(db, kindName, id, after);
        }
        if (outcome.takeQueued !== undefined && outcome.takeQueued.length > 0) {
          takeQueued(db, sessionId, outcome.takeQueued);
        }
      } else {
        db.prepare(`DELETE FROM resources WHERE kind = ? AND id = ?`).run(kindName, id);
        db.prepare(`DELETE FROM resource_list_keys WHERE kind = ? AND id = ?`).run(kindName, id);
        if (sessionId !== "") {
          const keep = outcome.remove.keepEventTypes;
          db.prepare(
            `DELETE FROM session_events WHERE session_id = ? AND run_id = ?${
              keep.length === 0 ? "" : ` AND type NOT IN (${keep.map(() => "?").join(", ")})`
            }`,
          ).run(sessionId, id, ...keep);
        }
      }
      const events =
        outcome.events.length === 0
          ? []
          : insertSessionEvents(
              db,
              sessionId,
              org,
              dedupeSessionEventDrafts(sessionId, outcome.events),
              this.gates,
            );
      db.exec("COMMIT");
      return { previous, row, events };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async writeSessionQueue(
    sessionId: string,
    org: string,
    scope: SessionQueueScope,
    write: SessionQueueWriter,
  ): Promise<SessionQueueWriteResult> {
    const declaration = this.listIndexes.declarationOf(scope.kind);
    if (declaration === undefined) {
      throw new Error(`${apiResourceKindName(scope.kind)} is not list-indexed; it cannot count a session's rows`);
    }
    if (sessionId === "") {
      throw new Error("a queue needs a session");
    }
    const db = this.open();
    // BEGIN IMMEDIATE serializes every writer of the file
    // (postgres/store.ts takes the session's lock for the same).
    db.exec("BEGIN IMMEDIATE");
    try {
      const outcome = write({
        working: othersHolding(db, declaration, "", scope.workingKey, sessionId),
        waiting: othersHolding(db, declaration, "", scope.waitingKey, sessionId),
        paused: othersHolding(db, declaration, "", scope.pausedKey, sessionId),
        queued: queuedOf(db, sessionId),
        latestState: latestOfTypes(db, sessionId, scope.stateEventTypes),
      });
      let enqueued: SessionEventRecord | undefined;
      if (outcome.enqueue !== undefined) {
        [enqueued] = insertSessionEvents(
          db,
          sessionId,
          org,
          dedupeSessionEventDrafts(sessionId, [outcome.enqueue.draft]),
          this.gates,
          { queued: true },
        );
        db.prepare(
          `INSERT INTO session_queued_messages (session_id, event_id, org, sender, turn, lane) VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(
          sessionId,
          outcome.enqueue.draft.eventId,
          org,
          outcome.enqueue.entry.sender,
          outcome.enqueue.entry.turn,
          outcome.enqueue.entry.lane ?? new Uint8Array(),
        );
      }
      const dropped: string[] = [];
      const dropOne = db.prepare(`DELETE FROM session_queued_messages WHERE session_id = ? AND event_id = ?`);
      for (const eventId of outcome.drop ?? []) {
        if (Number(dropOne.run(sessionId, eventId).changes) > 0) {
          dropped.push(eventId);
        }
      }
      const events =
        outcome.events === undefined || outcome.events.length === 0
          ? []
          : insertSessionEvents(db, sessionId, org, dedupeSessionEventDrafts(sessionId, outcome.events), this.gates);
      db.exec("COMMIT");
      return { enqueued, dropped, events };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async findByField<Desc extends DescMessage>(
    kind: ApiResourceKind,
    fieldPath: string,
    value: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);
    const rows = db
      .prepare(`SELECT data FROM resources WHERE kind = ?`)
      .all(kindName) as Array<{ data: Uint8Array }>;

    const match = scanForFieldMatch(
      rows.map((row) => row.data),
      schema,
      fieldPath,
      value,
    );
    if (match === undefined) {
      throw new ResourceNotFoundError(
        `${kindName} where ${fieldPath}=${value}`,
      );
    }
    return match;
  }

  async findAllByField<Desc extends DescMessage>(
    kind: ApiResourceKind,
    fieldPath: string,
    value: string,
    schema: Desc,
  ): Promise<Uint8Array[]> {
    const db = this.open();
    const rows = db
      .prepare(`SELECT data FROM resources WHERE kind = ?`)
      .all(apiResourceKindName(kind)) as Array<{ data: Uint8Array }>;
    return filterRowsByField(
      rows.map((row) => row.data),
      schema,
      fieldPath,
      value,
    );
  }

  async findAllByLabel<Desc extends DescMessage>(
    kind: ApiResourceKind,
    labelKey: string,
    labelValue: string,
    schema: Desc,
  ): Promise<Uint8Array[]> {
    const db = this.open();
    const rows = db
      .prepare(`SELECT data FROM resources WHERE kind = ?`)
      .all(apiResourceKindName(kind)) as Array<{ data: Uint8Array }>;

    return filterRowsByLabel(
      rows.map((row) => row.data),
      schema,
      labelKey,
      labelValue,
    );
  }

  async findResourcesRawOrderedAfter(
    kind: ApiResourceKind,
    afterIdExclusive: string,
    limit: number,
  ): Promise<RawResourceDocument[]> {
    if (limit <= 0) {
      throw new Error(`limit must be positive, got ${limit}`);
    }
    const db = this.open();
    // Keyset pagination over the (kind, id) primary key — stable under
    // concurrent writes (the interface's maintenance-surface contract).
    return db
      .prepare(
        `SELECT id, data FROM resources WHERE kind = ? AND id > ? ORDER BY id LIMIT ?`,
      )
      .all(apiResourceKindName(kind), afterIdExclusive, limit) as Array<{
      id: string;
      data: Uint8Array;
    }>;
  }

  async replaceResourceDataIfUnchanged(
    kind: ApiResourceKind,
    id: string,
    expectedData: Uint8Array,
    newData: Uint8Array,
  ): Promise<boolean> {
    const db = this.open();
    // BLOB equality in the WHERE clause makes the compare-and-swap one
    // atomic statement: zero rows changed means the row moved on (or was
    // deleted) since the read — a lost swap, never an upsert. The new bytes'
    // list facts ride the same statement; bytes a declared kind's schema
    // cannot decode leave the row unproven (stamp NULL), for a read to skip.
    const kindName = apiResourceKindName(kind);
    const declaration = this.listIndexes.declarationOf(kind);
    const facts =
      declaration === undefined
        ? undefined
        : factsOfBytes(declaration, newData);
    const swap = (): boolean =>
      Number(
        db
          .prepare(
            `UPDATE resources SET data = ?, updated_at = ${NOW},
               list_org = ?, list_created_at = ?, list_index_revision = ?,
               list_indexed_at = CASE WHEN ? THEN ${NOW} ELSE NULL END
             WHERE kind = ? AND id = ? AND data = ?`,
          )
          .run(
            newData,
            facts?.org ?? null,
            facts?.createdAt ?? null,
            facts?.revision ?? null,
            declaration === undefined || facts !== undefined ? 1 : 0,
            kindName,
            id,
            expectedData,
          ).changes,
      ) === 1;
    if (facts === undefined) {
      return swap();
    }
    db.exec("BEGIN");
    try {
      const swapped = swap();
      if (swapped) {
        replaceListKeys(db, kindName, id, facts);
      }
      db.exec("COMMIT");
      return swapped;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async deleteResourcesByKind(kind: ApiResourceKind): Promise<number> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);
    const result = db
      .prepare(`DELETE FROM resources WHERE kind = ?`)
      .run(kindName);
    db.prepare(`DELETE FROM resource_list_keys WHERE kind = ?`).run(kindName);
    return Number(result.changes);
  }

  // ---------------------------------------------------------------------------
  // The list index's repair (list-index.ts; postgres/store.ts's twin)
  // ---------------------------------------------------------------------------

  /**
   * An unproven row judged from its bytes and the judgement written back
   * (recordJudgement); logs nothing about bytes that do not decode, which
   * the caller logs (postgres/store.ts's twin).
   */
  private deriveAndRepair(
    declaration: ListIndexDeclaration,
    id: string,
    data: Uint8Array,
  ): RowJudgement {
    const facts = factsOfBytes(declaration, data);
    const recorded = this.recordJudgement(declaration, id, data, facts);
    return facts === undefined
      ? { decoded: false, marked: recorded }
      : { decoded: true, facts };
  }

  /**
   * Writes a row's judgement while its bytes are still the ones judged:
   * facts repair it; no facts mark it proven factless under the
   * declaration's revision (list-index.ts), with NULL facts and no key
   * rows (postgres/store.ts's twin). True when the write landed.
   */
  private recordJudgement(
    declaration: ListIndexDeclaration,
    id: string,
    data: Uint8Array,
    facts: ListIndexFacts | undefined,
  ): boolean {
    const kindName = apiResourceKindName(declaration.kind);
    const db = this.open();
    db.exec("BEGIN");
    try {
      const written = db
        .prepare(
          `UPDATE resources SET list_org = ?, list_created_at = ?,
             list_index_revision = ?, list_indexed_at = updated_at
           WHERE kind = ? AND id = ? AND data = ?`,
        )
        .run(
          facts?.org ?? null,
          facts?.createdAt ?? null,
          declaration.revision,
          kindName,
          id,
          data,
        );
      const landed = Number(written.changes) === 1;
      if (landed && facts === undefined) {
        db.prepare(
          `DELETE FROM resource_list_keys WHERE kind = ? AND id = ?`,
        ).run(kindName, id);
      } else if (landed && facts !== undefined) {
        replaceListKeys(db, kindName, id, facts);
      }
      db.exec("COMMIT");
      return landed;
    } catch (error) {
      db.exec("ROLLBACK");
      this.logger.warn(
        facts === undefined
          ? "list index: marking a row that does not decode failed"
          : "list index: repairing a row failed",
        {
          kind: kindName,
          id,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      return false;
    }
  }

  /**
   * Derives the gates of every session event stamped with another revision
   * than the declaration's (postgres/store.ts's twin), in batches by
   * (session, seq).
   */
  private reconcileSessionEventGates(): void {
    const gates = this.gates;
    if (gates === undefined) {
      return;
    }
    const db = this.open();
    const types = [...gates.types];
    const placeholders = types.map(() => "?").join(", ");
    const page = db.prepare(
      `SELECT session_id, seq, type, data FROM session_events
       WHERE gate_revision <> ? AND type IN (${placeholders}) AND (session_id, seq) > (?, ?)
       ORDER BY session_id, seq LIMIT ?`,
    );
    const update = db.prepare(
      `UPDATE session_events SET opens_gate = ?, closes_gate = ?, gate_revision = ?
       WHERE session_id = ? AND seq = ?`,
    );
    let derived = 0;
    for (let afterSession = "", afterSeq = 0; ; ) {
      const batch = page.all(gates.revision, ...types, afterSession, afterSeq, RECONCILE_BATCH) as Array<{
        session_id: string;
        seq: number;
        type: string;
        data: Uint8Array;
      }>;
      for (const row of batch) {
        const derivedGates = gatesOfDraft(gates, row);
        update.run(derivedGates.opens, derivedGates.closes, gates.revision, row.session_id, row.seq);
        derived += 1;
        afterSession = row.session_id;
        afterSeq = Number(row.seq);
      }
      if (batch.length < RECONCILE_BATCH) {
        break;
      }
    }
    db.prepare(
      `UPDATE session_events SET opens_gate = '', closes_gate = '', gate_revision = ?
       WHERE gate_revision <> ? AND type NOT IN (${placeholders})`,
    ).run(gates.revision, gates.revision, ...types);
    if (derived > 0) {
      this.logger.info("session event gates derived", { events: derived });
    }
  }

  /**
   * Re-judges every row of each declared kind marked as not decoding,
   * derives every unproven row, and stamps every other kind's unstamped
   * rows, so the unproven set is empty once open returns; the rows that
   * still do not decode are logged once per kind (postgres/store.ts's
   * twin).
   */
  private reconcileListIndexes(): void {
    const db = this.open();
    const declarations = this.listIndexes.declarations();
    for (const declaration of declarations) {
      const kindName = apiResourceKindName(declaration.kind);
      const undecodable: string[] = [];
      let derived = 0;
      for (let after = ""; ; ) {
        const rows = db
          .prepare(FACTLESS_ROWS_BATCH_SQL)
          .all(kindName, after, RECONCILE_BATCH) as Array<{
          id: string;
          data: Uint8Array;
          revision: number | null;
        }>;
        for (const row of rows) {
          after = row.id;
          if (row.revision !== declaration.revision) {
            continue;
          }
          // A row that still does not decode keeps its mark, unwritten.
          const facts = factsOfBytes(declaration, row.data);
          if (facts === undefined) {
            undecodable.push(row.id);
          } else {
            this.recordJudgement(declaration, row.id, row.data, facts);
            derived += 1;
          }
        }
        if (rows.length < RECONCILE_BATCH) {
          break;
        }
      }
      let after = "";
      for (;;) {
        // Duplicates from overlapping arms sit side by side in id order and
        // the next batch starts after the last id, so none is repaired twice
        // across batches and the count still ends the loop.
        const rows = db
          .prepare(
            `SELECT id, data FROM (${UNPROVEN_ROWS_SQL}) WHERE id > ?
             ORDER BY id LIMIT ?`,
          )
          .all(
            ...unprovenRowsParams(kindName, declaration.revision),
            after,
            RECONCILE_BATCH,
          ) as Array<{
          id: string;
          data: Uint8Array;
        }>;
        for (const row of oneRowPerId(rows)) {
          if (this.deriveAndRepair(declaration, row.id, row.data).decoded) {
            derived += 1;
          } else {
            undecodable.push(row.id);
          }
          after = row.id;
        }
        if (rows.length < RECONCILE_BATCH) {
          break;
        }
      }
      if (undecodable.length > 0) {
        this.logger.warn(MARKED_AT_OPEN_MESSAGE, {
          kind: kindName,
          rows: undecodable.length,
          ids: undecodable.sort().slice(0, UNDECODABLE_IDS_LOGGED),
        });
      }
      if (derived > 0) {
        this.logger.info("list index reconciled", {
          kind: kindName,
          rows: derived,
        });
      }
    }
    const declared = declarations.map((d) => apiResourceKindName(d.kind));
    db.prepare(
      `UPDATE resources SET list_indexed_at = updated_at
       WHERE list_indexed_at IS NOT updated_at
         AND kind NOT IN (${declared.map(() => "?").join(", ") || "''"})`,
    ).run(...declared);
  }

  // ---------------------------------------------------------------------------
  // Audit operations
  // ---------------------------------------------------------------------------

  async saveAudit<Desc extends DescMessage>(
    kind: ApiResourceKind,
    resourceId: string,
    schema: Desc,
    msg: MessageShape<Desc>,
    versionHash: string,
    tag: string,
  ): Promise<void> {
    const db = this.open();
    const data = toBinary(schema, msg);
    db.prepare(
      `INSERT INTO resource_audit (kind, resource_id, data, version_hash, tag, archived_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
    ).run(apiResourceKindName(kind), resourceId, data, versionHash, tag);
  }

  async getAuditByHash<Desc extends DescMessage>(
    kind: ApiResourceKind,
    resourceId: string,
    versionHash: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>> {
    const record = await this.getAuditRecordByHash(
      kind,
      resourceId,
      versionHash,
    );
    return fromBinary(schema, record.data);
  }

  async getAuditByTag<Desc extends DescMessage>(
    kind: ApiResourceKind,
    resourceId: string,
    tag: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>> {
    const record = await this.getAuditRecordByTag(kind, resourceId, tag);
    return fromBinary(schema, record.data);
  }

  async listAuditHistory(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<Uint8Array[]> {
    const records = await this.listAuditRecords(kind, resourceId);
    return records.map((record) => record.data);
  }

  async deleteAuditByResourceId(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<number> {
    const db = this.open();
    const result = db
      .prepare(`DELETE FROM resource_audit WHERE kind = ? AND resource_id = ?`)
      .run(apiResourceKindName(kind), resourceId);
    return Number(result.changes);
  }

  async countAuditEntries(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<number> {
    const db = this.open();
    const row = db
      .prepare(
        `SELECT COUNT(*) AS count FROM resource_audit WHERE kind = ? AND resource_id = ?`,
      )
      .get(apiResourceKindName(kind), resourceId) as { count: number };
    return row.count;
  }

  async getLatestAuditHash(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<string> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);
    // id DESC breaks archived_at ties from sub-second inserts.
    const row = db
      .prepare(
        `SELECT version_hash FROM resource_audit
         WHERE kind = ? AND resource_id = ?
         ORDER BY archived_at DESC, id DESC
         LIMIT 1`,
      )
      .get(kindName, resourceId) as { version_hash: string | null } | undefined;
    if (row === undefined) {
      throw new AuditNotFoundError(`${kindName}/${resourceId}`);
    }
    return row.version_hash ?? "";
  }

  async setAuditTag(
    kind: ApiResourceKind,
    resourceId: string,
    versionHash: string,
    tag: string,
  ): Promise<void> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);

    // Single transaction: clear the prior holder, assign the target. A
    // missing target rolls back, leaving the prior holder untouched — the
    // #341 head-repoint contract.
    db.exec("BEGIN");
    try {
      db.prepare(
        `UPDATE resource_audit SET tag = ''
         WHERE kind = ? AND resource_id = ? AND tag = ?`,
      ).run(kindName, resourceId, tag);

      const result = db
        .prepare(
          `UPDATE resource_audit SET tag = ?
           WHERE kind = ? AND resource_id = ? AND version_hash = ?`,
        )
        .run(tag, kindName, resourceId, versionHash);

      if (Number(result.changes) === 0) {
        throw new AuditNotFoundError(
          `${kindName}/${resourceId} (hash=${versionHash})`,
        );
      }

      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async listPermissionHistory(
    org: string,
    page: PermissionHistoryPage,
  ): Promise<PermissionHistoryRecord[]> {
    const db = this.open();
    const { ascending, bound, limit } = permissionHistoryBounds(page);
    const comparison = ascending ? ">" : "<";
    const rows = db
      .prepare(
        `SELECT ${PERMISSION_HISTORY_COLUMNS} FROM grant_history
         WHERE org = ? AND (? IS NULL OR sequence ${comparison} ?)
         ORDER BY sequence ${ascending ? "ASC" : "DESC"}
         LIMIT ?`,
      )
      .all(org, bound ?? null, bound ?? null, limit) as Array<Record<string, unknown>>;
    return rows.map(permissionHistoryRecordOf);
  }

  async prunePermissionHistory(before: Date, limit: number): Promise<number> {
    const db = this.open();
    const { cutoff, limit: batch } = permissionHistoryPruneBounds(before, limit);
    // The Postgres driver's twin: no lock, the order the index keeps, the
    // (org, sequence) tie-break across a batch boundary.
    const result = db
      .prepare(
        `DELETE FROM grant_history
         WHERE (org, sequence) IN (
           SELECT org, sequence FROM grant_history
           WHERE occurred_at < ?
           ORDER BY occurred_at, org, sequence
           LIMIT ?
         )`,
      )
      .run(cutoff, batch);
    return Number(result.changes);
  }

  async permissionHistoryHead(org: string): Promise<bigint> {
    const head = this.open()
      .prepare(`SELECT last_sequence FROM grant_history_heads WHERE org = ?`)
      .get(org) as { last_sequence: number | bigint } | undefined;
    return head === undefined ? 0n : BigInt(head.last_sequence);
  }

  async listAuditRecords(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<AuditRecord[]> {
    const db = this.open();
    const rows = db
      .prepare(
        `SELECT id, data, version_hash, tag FROM resource_audit
         WHERE kind = ? AND resource_id = ?
         ORDER BY archived_at DESC, id DESC`,
      )
      .all(apiResourceKindName(kind), resourceId) as SqliteAuditRow[];
    return rows.map(auditRecordOf);
  }

  async listAuditRecordsPage(
    kind: ApiResourceKind,
    resourceId: string,
    after: string | undefined,
    limit: number,
  ): Promise<AuditRecord[]> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);
    // The cursor row's own (archived_at, id) bounds the page, so the
    // instant never travels as text; a row-value comparison matches the
    // ORDER BY's descending pair exactly.
    if (after === undefined) {
      const rows = db
        .prepare(
          `SELECT id, data, version_hash, tag FROM resource_audit
           WHERE kind = ? AND resource_id = ?
           ORDER BY archived_at DESC, id DESC
           LIMIT ?`,
        )
        .all(kindName, resourceId, limit) as SqliteAuditRow[];
      return rows.map(auditRecordOf);
    }
    const rows = db
      .prepare(
        `SELECT id, data, version_hash, tag FROM resource_audit
         WHERE kind = ? AND resource_id = ? AND (archived_at, id) < (
           SELECT archived_at, id FROM resource_audit
           WHERE kind = ? AND resource_id = ? AND id = ?)
         ORDER BY archived_at DESC, id DESC
         LIMIT ?`,
      )
      .all(
        kindName,
        resourceId,
        kindName,
        resourceId,
        BigInt(after),
        limit,
      ) as SqliteAuditRow[];
    return rows.map(auditRecordOf);
  }

  async countAuditRecordsThrough(
    kind: ApiResourceKind,
    resourceId: string,
    through: string,
  ): Promise<number> {
    const kindName = apiResourceKindName(kind);
    // The same row-value comparison as the page's bound, inclusive; a
    // cursor naming no row compares to NULL and counts nothing.
    const row = this.open()
      .prepare(
        `SELECT count(*) AS n FROM resource_audit
         WHERE kind = ? AND resource_id = ? AND (archived_at, id) <= (
           SELECT archived_at, id FROM resource_audit
           WHERE kind = ? AND resource_id = ? AND id = ?)`,
      )
      .get(kindName, resourceId, kindName, resourceId, BigInt(through)) as
      | { n: number | bigint }
      | undefined;
    return Number(row?.n ?? 0);
  }

  async getAuditRecordByHash(
    kind: ApiResourceKind,
    resourceId: string,
    versionHash: string,
  ): Promise<AuditRecord> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);
    // Duplicates for one hash are legal — newest wins.
    const row = db
      .prepare(
        `SELECT id, data, version_hash, tag FROM resource_audit
         WHERE kind = ? AND resource_id = ? AND version_hash = ?
         ORDER BY archived_at DESC, id DESC
         LIMIT 1`,
      )
      .get(kindName, resourceId, versionHash) as SqliteAuditRow | undefined;
    if (row === undefined) {
      throw new AuditNotFoundError(
        `${kindName}/${resourceId} (hash=${versionHash})`,
      );
    }
    return auditRecordOf(row);
  }

  async getAuditRecordByTag(
    kind: ApiResourceKind,
    resourceId: string,
    tag: string,
  ): Promise<AuditRecord> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);
    const row = db
      .prepare(
        `SELECT id, data, version_hash, tag FROM resource_audit
         WHERE kind = ? AND resource_id = ? AND tag = ?
         ORDER BY archived_at DESC, id DESC
         LIMIT 1`,
      )
      .get(kindName, resourceId, tag) as SqliteAuditRow | undefined;
    if (row === undefined) {
      throw new AuditNotFoundError(`${kindName}/${resourceId} (tag=${tag})`);
    }
    return auditRecordOf(row);
  }

  // ---------------------------------------------------------------------------
  // Routine fires (fire ledger)
  // ---------------------------------------------------------------------------

  async upsertRoutineFire(record: RoutineFireRecord): Promise<void> {
    const db = this.open();
    // Default recorded_at is RFC-3339 whole seconds —
    // the ledger's house convention for lexicographic comparison.
    const recordedAt =
      record.recordedAt !== "" ? record.recordedAt : rfc3339Seconds(new Date());

    // The ON CONFLICT WHERE guard is the terminal-immutability contract:
    // rows with a completed_at never get downgraded by a replayed write.
    db.prepare(
      `INSERT INTO routine_fires
        (routine_id, fire_id, org, nominal_fire_time, origin, outcome, reason, run_id, fired_by, recorded_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (routine_id, fire_id) DO UPDATE SET
        outcome = excluded.outcome,
        reason = excluded.reason,
        run_id = excluded.run_id,
        completed_at = excluded.completed_at
      WHERE routine_fires.completed_at = ''`,
    ).run(
      record.routineId,
      record.fireId,
      record.org,
      record.nominalFireTime,
      record.origin,
      record.outcome,
      record.reason,
      record.runId,
      encodeFiredBy(record.firedBy),
      recordedAt,
      record.completedAt,
    );
  }

  async markLatestRoutineFireTerminal(
    routineId: string,
    origin: string,
    outcome: string,
    reason: string,
    completedAt: string,
  ): Promise<void> {
    const db = this.open();
    db.prepare(
      `UPDATE routine_fires SET outcome = ?, reason = ?, completed_at = ?
       WHERE routine_id = ? AND origin = ? AND completed_at = ''
       AND nominal_fire_time = (
         SELECT MAX(nominal_fire_time) FROM routine_fires
         WHERE routine_id = ? AND origin = ? AND completed_at = ''
       )`,
    ).run(outcome, reason, completedAt, routineId, origin, routineId, origin);
  }

  async listRoutineFires(
    routineId: string,
    after: RoutineFireCursor | undefined,
    limit: number,
  ): Promise<RoutineFireRecord[]> {
    // Newest first by nominal time, ties by fire id, compared as bytes
    // (BINARY, as Postgres's COLLATE "C"), so the order is total and the
    // cursor continues exactly where the previous read stopped.
    const rows = this.open()
      .prepare(
        `SELECT routine_id, fire_id, org, nominal_fire_time, origin, outcome, reason, run_id, fired_by, recorded_at, completed_at
         FROM routine_fires
         WHERE routine_id = ?
           AND (? IS NULL OR (nominal_fire_time, fire_id) < (?, ?))
         ORDER BY nominal_fire_time DESC, fire_id DESC
         LIMIT ?`,
      )
      .all(
        routineId,
        after?.nominalFireTime ?? null,
        after?.nominalFireTime ?? null,
        after?.fireId ?? "",
        limit,
      ) as Array<{
      routine_id: string;
      fire_id: string;
      org: string;
      nominal_fire_time: string;
      origin: string;
      outcome: string;
      reason: string;
      run_id: string;
      fired_by: Uint8Array | null;
      recorded_at: string;
      completed_at: string;
    }>;

    return rows.map((row) => ({
      routineId: row.routine_id,
      fireId: row.fire_id,
      org: row.org,
      nominalFireTime: row.nominal_fire_time,
      origin: row.origin,
      outcome: row.outcome,
      reason: row.reason,
      runId: row.run_id,
      firedBy: decodeFiredBy(row.fired_by),
      recordedAt: row.recorded_at,
      completedAt: row.completed_at,
    }));
  }

  async countRoutineFiresSince(
    routineId: string,
    origin: string,
    recordedSince: string,
  ): Promise<number> {
    // idx_routine_fires_recency (routine_id, recorded_at DESC) serves the range.
    const row = this.open()
      .prepare(
        `SELECT COUNT(*) AS fired FROM routine_fires
          WHERE routine_id = ? AND origin = ? AND recorded_at >= ?`,
      )
      .get(routineId, origin, recordedSince) as { fired: number } | undefined;
    return Number(row?.fired ?? 0);
  }

  async deleteRoutineFiresByRoutine(routineId: string): Promise<number> {
    const db = this.open();
    const result = db
      .prepare(`DELETE FROM routine_fires WHERE routine_id = ?`)
      .run(routineId);
    return Number(result.changes);
  }

  async deleteRoutineFiresByOrg(org: string): Promise<number> {
    const result = this.open()
      .prepare(`DELETE FROM routine_fires WHERE org = ?`)
      .run(org);
    return Number(result.changes);
  }

  async pruneRoutineFires(recordedBefore: string): Promise<number> {
    const db = this.open();
    const result = db
      .prepare(`DELETE FROM routine_fires WHERE recorded_at < ?`)
      .run(recordedBefore);
    return Number(result.changes);
  }


  // ---------------------------------------------------------------------------
  // Search index (FTS5)
  // ---------------------------------------------------------------------------

  async upsertSearchIndex(
    kind: ApiResourceKind,
    resourceId: string,
    entry: SearchIndexEntry,
  ): Promise<void> {
    const db = this.open();
    const kindName = apiResourceKindName(kind);

    // FTS5 has no UPDATE — DELETE + INSERT in one transaction.
    db.exec("BEGIN");
    try {
      db.prepare(
        `DELETE FROM search_index WHERE kind = ? AND resource_id = ?`,
      ).run(kindName, resourceId);
      db.prepare(
        `INSERT INTO search_index (kind, resource_id, name, description, tags, org, visibility, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        kindName,
        resourceId,
        entry.name,
        entry.description,
        entry.tags,
        entry.org,
        entry.visibility,
        entry.createdAt,
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async deleteSearchIndex(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<void> {
    const db = this.open();
    db.prepare(
      `DELETE FROM search_index WHERE kind = ? AND resource_id = ?`,
    ).run(apiResourceKindName(kind), resourceId);
  }

  async deleteSearchIndexByOrg(org: string): Promise<number> {
    if (org === "") {
      return 0;
    }
    const result = this.open()
      .prepare(`DELETE FROM search_index WHERE org = ?`)
      .run(org);
    return Number(result.changes);
  }

  async querySearchIndex(
    query: SearchIndexQuery,
  ): Promise<SearchIndexQueryResult> {
    const db = this.open();

    const kindPlaceholders = query.kinds.map(() => "?").join(",");
    const kindArgs = [...query.kinds];

    // The scope-filter fragments: the org filter, strict (a row is in the
    // requested org or it is not; visibility never widens or narrows the
    // scope), then the authorized-id allowlist.
    const scopeClauses: string[] = [];
    const scopeArgs: string[] = [];
    if (query.orgFilter !== "") {
      scopeClauses.push(`AND org = ?`);
      scopeArgs.push(query.orgFilter);
    }
    if (query.authorizedIdsByKind !== undefined) {
      // The scoping arm: per-kind resource_id allowlists.
      // An empty set contributes NO clause — that kind matches nothing —
      // and all-kinds-empty renders a constant-false predicate (never an
      // `IN ()` accident, per the interface contract).
      const kindClauses: string[] = [];
      for (const kind of query.kinds) {
        const ids = query.authorizedIdsByKind.get(kind);
        if (ids === undefined) {
          kindClauses.push(`kind = ?`);
          scopeArgs.push(kind);
        } else if (ids.size > 0) {
          const idPlaceholders = [...ids].map(() => "?").join(",");
          kindClauses.push(`(kind = ? AND resource_id IN (${idPlaceholders}))`);
          scopeArgs.push(kind, ...ids);
        }
      }
      scopeClauses.push(
        kindClauses.length === 0
          ? `AND 1 = 0`
          : `AND (${kindClauses.join(" OR ")})`,
      );
    }
    const scopeSql = scopeClauses.join("\n        ");

    // Search mode is "terms present", even when they sanitize to an empty
    // MATCH expression — FTS5's rejection of that expression is the
    // preserved behavior for such queries (see fts5.ts).
    const searchMode = query.terms !== undefined;
    const matchClause = searchMode ? `search_index MATCH ? AND ` : "";
    const matchArgs =
      query.terms !== undefined ? [renderFts5MatchExpression(query.terms)] : [];

    // Statement 1 — full counts per kind (zero-count
    // kinds never appear: the counts come from GROUP BY over matches).
    const countRows = db
      .prepare(
        `SELECT kind, COUNT(*) as cnt
         FROM search_index
         WHERE ${matchClause}kind IN (${kindPlaceholders})
         ${scopeSql}
         GROUP BY kind`,
      )
      .all(...matchArgs, ...kindArgs, ...scopeArgs) as Array<{
      kind: string;
      cnt: number;
    }>;

    const countsByKind: Record<string, number> = {};
    let totalCount = 0;
    for (const row of countRows) {
      countsByKind[row.kind] = row.cnt;
      totalCount += row.cnt;
    }

    // No match: the empty result, without the page statement.
    if (totalCount === 0) {
      return { countsByKind: {}, totalCount: 0, hits: [] };
    }

    // Statement 2 — the ranked page. Search mode: bm25 with the pinned
    // weight vector (kind=1, resource_id=0, name=10, description=5,
    // tags=5), ascending rank (bm25 is negative, lower = better). List
    // mode: rank pinned 1.0, newest first. Each order ends in a unique
    // key, as the Postgres driver's does, so a page token's position names
    // the same row on every read: rows created in the same instant or of
    // equal rank otherwise come back in any order.
    const pageSql = searchMode
      ? `SELECT kind, resource_id, bm25(search_index, 1.0, 0, 10.0, 5.0, 5.0) as rank
         FROM search_index
         WHERE search_index MATCH ? AND kind IN (${kindPlaceholders})
         ${scopeSql}
         ORDER BY rank, kind, resource_id
         LIMIT ? OFFSET ?`
      : `SELECT kind, resource_id, 1.0 as rank
         FROM search_index
         WHERE kind IN (${kindPlaceholders})
         ${scopeSql}
         ORDER BY created_at DESC, rowid DESC
         LIMIT ? OFFSET ?`;

    const pageRows = db
      .prepare(pageSql)
      .all(
        ...matchArgs,
        ...kindArgs,
        ...scopeArgs,
        query.limit,
        query.offset,
      ) as Array<{ kind: string; resource_id: string; rank: number }>;

    // The interface promises wire-ready scores: normalize bm25
    // here; list mode's pinned 1.0 maps to exactly 1.0 through the same
    // function.
    const hits: SearchIndexHit[] = pageRows.map((row) => ({
      kind: row.kind,
      resourceId: row.resource_id,
      score: normalizeBm25Score(row.rank),
    }));

    return { countsByKind, totalCount, hits };
  }

  async clearSearchIndex(): Promise<void> {
    const db = this.open();
    db.exec("DELETE FROM search_index");
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  async close(): Promise<void> {
    if (this.db === undefined) {
      return; // already closed
    }
    const db = this.db;
    this.db = undefined;
    db.close();
  }

  /** Live connection or the "store is closed" error. */
  private open(): DatabaseSync {
    if (this.db === undefined) {
      throw new Error("store is closed");
    }
    return this.db;
  }
}

// =============================================================================
// Bootstrap state
// =============================================================================

class SqliteBootstrapStateStore implements BootstrapStateStore {
  constructor(private readonly open: () => DatabaseSync) {}

  async get(key: string): Promise<string> {
    const row = this.open()
      .prepare(`SELECT value FROM bootstrap_state WHERE key = ?`)
      .get(key) as { value: string } | undefined;
    // Missing key → "" and NOT an error (interface.ts).
    return row?.value ?? "";
  }

  async set(key: string, value: string): Promise<void> {
    this.open()
      .prepare(
        `INSERT OR REPLACE INTO bootstrap_state (key, value, updated_at) VALUES (?, ?, datetime('now'))`,
      )
      .run(key, value);
  }

  async claim(key: string, value: string): Promise<string> {
    // One synchronous connection: the insert and the read cannot interleave
    // with another writer in this process, and SQLite serializes processes.
    const db = this.open();
    db.prepare(
      `INSERT INTO bootstrap_state (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT (key) DO NOTHING`,
    ).run(key, value);
    const row = db
      .prepare(`SELECT value FROM bootstrap_state WHERE key = ?`)
      .get(key) as { value: string } | undefined;
    // "" only when a delete ran between the two statements; the caller
    // treats it as no value, as `get` does.
    return row?.value ?? "";
  }

  async getAll(): Promise<Map<string, string>> {
    const rows = this.open()
      .prepare(`SELECT key, value FROM bootstrap_state`)
      .all() as Array<{ key: string; value: string }>;
    return new Map(rows.map((row) => [row.key, row.value]));
  }

  async delete(key: string): Promise<void> {
    this.open().prepare(`DELETE FROM bootstrap_state WHERE key = ?`).run(key);
  }

  async clear(): Promise<void> {
    this.open().exec(`DELETE FROM bootstrap_state`);
  }
}

/**
 * One permission-history entry, numbered from its organization's head and
 * stamped never before the head's time, on the caller's BEGIN IMMEDIATE
 * transaction (postgres/store.ts's twin).
 */
function appendPermissionHistory(db: DatabaseSync, entry: PermissionHistoryEntry): void {
  const head = db
    .prepare(`SELECT last_sequence, last_occurred_at FROM grant_history_heads WHERE org = ?`)
    .get(entry.org) as { last_sequence: number; last_occurred_at: string } | undefined;
  const sequence = (head === undefined ? 0 : Number(head.last_sequence)) + 1;
  const occurredAt = instantNotBefore(Date.now(), head?.last_occurred_at);
  db.prepare(
    `INSERT INTO grant_history
       (org, sequence, occurred_at, change, cause, actor_id, actor_class, grant_id,
        principal_kind, principal_id, principal_relation, relation, resource_kind, resource_id, data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.org,
    sequence,
    occurredAt,
    entry.change,
    entry.cause,
    entry.actorId,
    entry.actorClass,
    entry.grantId,
    entry.principalKind,
    entry.principalId,
    entry.principalRelation,
    entry.relation,
    entry.resourceKind,
    entry.resourceId,
    entry.data,
  );
  db.prepare(
    `INSERT INTO grant_history_heads (org, last_sequence, last_occurred_at) VALUES (?, ?, ?)
     ON CONFLICT (org) DO UPDATE SET last_sequence = excluded.last_sequence, last_occurred_at = excluded.last_occurred_at`,
  ).run(entry.org, sequence, occurredAt);
}

/**
 * A row's key rows made equal to its facts, on the caller's open
 * transaction (postgres/store.ts's twin).
 */
function replaceListKeys(
  db: DatabaseSync,
  kindName: string,
  id: string,
  facts: ListIndexFacts,
): void {
  db.prepare(`DELETE FROM resource_list_keys WHERE kind = ? AND id = ?`).run(
    kindName,
    id,
  );
  const insert = db.prepare(
    `INSERT INTO resource_list_keys (kind, id, key, value, created_at) VALUES (?, ?, ?, ?, ?)`,
  );
  for (const entry of facts.keys) {
    insert.run(kindName, id, entry.key, entry.value, facts.createdAt);
  }
}

/** A declared kind's facts from stored bytes; undefined when they do not decode. */
function factsOfBytes(
  declaration: ListIndexDeclaration,
  data: Uint8Array,
): ListIndexFacts | undefined {
  try {
    return listIndexFactsOf(declaration, fromBinary(declaration.schema, data));
  } catch {
    return undefined;
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Error && error.message.includes("UNIQUE constraint failed")
  );
}

// =============================================================================
// Resource names
// =============================================================================

/** A name row as the driver reads it. */
interface ResourceNameRow {
  kind: string;
  org: string;
  name: string;
  id: string;
  state: string;
  claimed_at: string;
  expires_at: string;
}

const RESOURCE_NAME_COLUMNS =
  "kind, org, name, id, state, claimed_at, expires_at";

/** Holders per `currentMany` statement: three bound parameters each, under SQLite's limit. */
const CURRENT_MANY_CHUNK = 300;

function resourceNameEntryOf(row: ResourceNameRow): ResourceNameEntry {
  return {
    kind: row.kind,
    org: row.org,
    name: row.name,
    id: row.id,
    state: row.state === "previous" ? "previous" : "current",
    claimedAt: row.claimed_at,
    expiresAt: row.expires_at,
  };
}

/**
 * The name store, the Postgres driver's in this engine's terms. Every
 * multi-statement write runs in BEGIN IMMEDIATE, which takes the write lock
 * up front, so it also excludes another process on the same file; nothing
 * awaits inside, so nothing interleaves on the one connection.
 */
class SqliteResourceNameStore implements ResourceNameStore {
  constructor(private readonly open: () => DatabaseSync) {}

  async resolve(
    key: ResourceNameKey,
    now: string,
  ): Promise<ResourceNameEntry | undefined> {
    const row = this.open()
      .prepare(
        `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
         WHERE kind = ? AND org = ? AND name = ?
           AND (expires_at = '' OR expires_at > ?)`,
      )
      .get(key.kind, key.org, key.name, now) as ResourceNameRow | undefined;
    return row === undefined ? undefined : resourceNameEntryOf(row);
  }

  async current(
    kind: string,
    org: string,
    id: string,
  ): Promise<ResourceNameEntry | undefined> {
    const row = this.open()
      .prepare(
        `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
         WHERE kind = ? AND org = ? AND id = ? AND state = 'current'`,
      )
      .get(kind, org, id) as ResourceNameRow | undefined;
    return row === undefined ? undefined : resourceNameEntryOf(row);
  }

  async currentMany(
    holders: ReadonlyArray<ResourceNameHolder>,
  ): Promise<ReadonlyArray<ResourceNameEntry>> {
    if (holders.length === 0) {
      return [];
    }
    // One statement over a VALUES list, chunked under SQLite's bound
    // parameter limit (three per holder).
    const entries: ResourceNameEntry[] = [];
    for (let at = 0; at < holders.length; at += CURRENT_MANY_CHUNK) {
      const chunk = holders.slice(at, at + CURRENT_MANY_CHUNK);
      const rows = this.open()
        .prepare(
          `WITH wanted(kind, org, id) AS (VALUES ${chunk.map(() => "(?, ?, ?)").join(", ")})
           SELECT ${RESOURCE_NAME_COLUMNS.split(", ").map((c) => `n.${c}`).join(", ")}
           FROM resource_names n
           JOIN wanted w ON n.kind = w.kind AND n.org = w.org AND n.id = w.id
           WHERE n.state = 'current'`,
        )
        .all(...chunk.flatMap((h) => [h.kind, h.org, h.id])) as unknown as ResourceNameRow[];
      entries.push(...rows.map(resourceNameEntryOf));
    }
    return entries;
  }

  async claim(
    key: ResourceNameKey,
    id: string,
    now: string,
  ): Promise<ResourceNameClaim> {
    return this.transaction((db) => {
      removeExpiredName(db, key, now);
      const inserted = db
        .prepare(
          `INSERT OR IGNORE INTO resource_names (kind, org, name, id, state, claimed_at)
           VALUES (?, ?, ?, ?, 'current', ?)`,
        )
        .run(key.kind, key.org, key.name, id, now);
      if (Number(inserted.changes) === 1) {
        return {
          claimed: true,
          entry: { ...key, id, state: "current", claimedAt: now, expiresAt: "" },
        };
      }
      return { claimed: false, entry: nameHolderOf(db, key) };
    });
  }

  async rename(rename: ResourceNameRename): Promise<ResourceNameRenamed> {
    assertRenameMoves(rename);
    const to = { kind: rename.kind, org: rename.org, name: rename.to };
    return this.transaction((db) => {
      removeExpiredName(db, to, rename.now);
      const takenBack = db
        .prepare(
          `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
           WHERE kind = ? AND org = ? AND name = ? AND id = ?`,
        )
        .get(to.kind, to.org, to.name, rename.id) as ResourceNameRow | undefined;
      const row = db
        .prepare(
          `INSERT INTO resource_names (kind, org, name, id, state, claimed_at)
           VALUES (?, ?, ?, ?, 'current', ?)
           ON CONFLICT (kind, org, name) DO UPDATE
             SET state = 'current', claimed_at = excluded.claimed_at, expires_at = ''
             WHERE resource_names.id = excluded.id
           RETURNING ${RESOURCE_NAME_COLUMNS}`,
        )
        .get(to.kind, to.org, to.name, rename.id, rename.now) as
        | ResourceNameRow
        | undefined;
      if (row === undefined) {
        return { claimed: false, entry: nameHolderOf(db, to) };
      }
      // Every other current name, not only `from`: a concurrent rename that
      // moved `from` first leaves its own new name current, and this one
      // demotes it too. Read as they stood, then demoted: the outcome lists
      // them for revertRename (#2764). The one synchronous BEGIN IMMEDIATE
      // transaction lets nothing in between the two statements. Each is
      // held provisionally until the rename commits or is undone (#2926).
      const demoted = db
        .prepare(
          `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
           WHERE kind = ? AND org = ? AND id = ?
             AND state = 'current' AND name <> ?`,
        )
        .all(rename.kind, rename.org, rename.id, rename.to) as unknown as ResourceNameRow[];
      db.prepare(
        `UPDATE resource_names
         SET state = 'previous', claimed_at = ?, expires_at = ?
         WHERE kind = ? AND org = ? AND id = ?
           AND state = 'current' AND name <> ?`,
      ).run(
        rename.now,
        provisionalHoldOf(rename),
        rename.kind,
        rename.org,
        rename.id,
        rename.to,
      );
      const undo: ResourceNameUndo = {
        demoted: demoted.map(resourceNameEntryOf),
        ...(takenBack === undefined ? {} : { takenBack: resourceNameEntryOf(takenBack) }),
      };
      return { claimed: true, entry: resourceNameEntryOf(row), ...undo };
    });
  }

  async revertRename(
    rename: ResourceNameRename,
    undo: ResourceNameUndo,
  ): Promise<void> {
    const { takenBack } = undo;
    this.transaction((db) => {
      if (takenBack === undefined) {
        db.prepare(
          `DELETE FROM resource_names
           WHERE kind = ? AND org = ? AND name = ? AND id = ?`,
        ).run(rename.kind, rename.org, rename.to, rename.id);
      } else {
        db.prepare(
          `UPDATE resource_names SET state = ?, claimed_at = ?, expires_at = ?
           WHERE kind = ? AND org = ? AND name = ? AND id = ?`,
        ).run(
          takenBack.state,
          takenBack.claimedAt,
          takenBack.expiresAt,
          rename.kind,
          rename.org,
          rename.to,
          rename.id,
        );
      }
      // The names this rename demoted get their earlier state back, each
      // only while its row is as this rename left it, and only when the
      // resource holds no current name, judged once for them all
      // (postgres/store.ts says why, #2764).
      const holdsCurrent = (): boolean =>
        db
          .prepare(
            `SELECT 1 FROM resource_names
             WHERE kind = ? AND org = ? AND id = ? AND state = 'current'`,
          )
          .get(rename.kind, rename.org, rename.id) !== undefined;
      if (!holdsCurrent()) {
        const provisional = provisionalHoldOf(rename);
        const restore = db.prepare(
          `UPDATE resource_names SET state = 'current', claimed_at = ?, expires_at = ?
           WHERE kind = ? AND org = ? AND name = ? AND id = ?
             AND state = 'previous' AND claimed_at = ? AND expires_at = ?`,
        );
        for (const name of undo.demoted) {
          restore.run(
            name.claimedAt,
            name.expiresAt,
            rename.kind,
            rename.org,
            name.name,
            rename.id,
            rename.now,
            provisional,
          );
        }
      }
      // The last resort: `from` is current again when nothing listed could
      // be restored and no overlapping rename made its own name current
      // meanwhile (postgres/store.ts says why).
      db.prepare(
        `UPDATE resource_names SET state = 'current', expires_at = ''
         WHERE kind = ? AND org = ? AND name = ? AND id = ?
           AND NOT EXISTS (
             SELECT 1 FROM resource_names
             WHERE kind = ? AND org = ? AND id = ? AND state = 'current'
           )`,
      ).run(rename.kind, rename.org, rename.from, rename.id, rename.kind, rename.org, rename.id);
    });
  }

  async commitRename(
    rename: ResourceNameRename,
    undo: ResourceNameUndo,
  ): Promise<void> {
    const provisional = provisionalHoldOf(rename);
    if (provisional === rename.fromExpiresAt || undo.demoted.length === 0) {
      return; // the move already stamped the caller's own expiry
    }
    // Only rows still as this rename left them (postgres/store.ts says
    // why, #2764); BEGIN IMMEDIATE runs it one at a time with renames.
    this.transaction((db) => {
      const commit = db.prepare(
        `UPDATE resource_names SET expires_at = ?
         WHERE kind = ? AND org = ? AND name = ? AND id = ?
           AND state = 'previous' AND claimed_at = ? AND expires_at = ?`,
      );
      for (const name of undo.demoted) {
        commit.run(
          rename.fromExpiresAt,
          rename.kind,
          rename.org,
          name.name,
          rename.id,
          rename.now,
          provisional,
        );
      }
    });
  }

  async release(kind: string, org: string, id: string): Promise<void> {
    this.open()
      .prepare(`DELETE FROM resource_names WHERE kind = ? AND org = ? AND id = ?`)
      .run(kind, org, id);
  }

  async releaseName(key: ResourceNameKey, id: string): Promise<void> {
    this.open()
      .prepare(
        `DELETE FROM resource_names WHERE kind = ? AND org = ? AND name = ? AND id = ?`,
      )
      .run(key.kind, key.org, key.name, id);
  }

  private transaction<T>(fn: (db: DatabaseSync) => T): T {
    return immediateTransaction(this.open(), fn);
  }
}

/**
 * Runs a synchronous multi-statement write under BEGIN IMMEDIATE, which
 * takes the write lock up front: rolled back when `fn` throws.
 */
function immediateTransaction<T>(db: DatabaseSync, fn: (db: DatabaseSync) => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Removes the name's row when it is a previous name that expired by `now`. */
function removeExpiredName(
  db: DatabaseSync,
  key: ResourceNameKey,
  now: string,
): void {
  db.prepare(
    `DELETE FROM resource_names
     WHERE kind = ? AND org = ? AND name = ?
       AND state = 'previous' AND expires_at <> '' AND expires_at <= ?`,
  ).run(key.kind, key.org, key.name, now);
}

/** The row that won a lost write, read inside the losing transaction. */
function nameHolderOf(db: DatabaseSync, key: ResourceNameKey): ResourceNameEntry {
  const row = db
    .prepare(
      `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
       WHERE kind = ? AND org = ? AND name = ?`,
    )
    .get(key.kind, key.org, key.name) as ResourceNameRow | undefined;
  if (row === undefined) {
    throw new Error(
      `resource name '${key.kind}/${key.org}/${key.name}': its holder disappeared during the write`,
    );
  }
  return resourceNameEntryOf(row);
}

// =============================================================================
// Sign-in pending state, registered clients and Connect links
// =============================================================================

const PENDING_OAUTH_STATE_COLUMNS = `state, code_verifier, client_id, client_secret, token_endpoint,
  identity_account_id, auth_method, token_auth_method, redirect_uri, org, vault_id,
  address, login_app, resource, client_registration, connect_link, provider_name,
  userinfo_url, created_at`;

/** The columns a read returns: the start's, then the answer the callback page handed back. */
const STORED_PENDING_OAUTH_STATE_COLUMNS = `${PENDING_OAUTH_STATE_COLUMNS},
  answered_code, answer_error, answered_at`;

interface PendingOAuthStateRow {
  state: string;
  code_verifier: string;
  client_id: string;
  client_secret: string;
  token_endpoint: string;
  identity_account_id: string;
  auth_method: string;
  token_auth_method: string;
  redirect_uri: string;
  org: string;
  vault_id: string;
  address: string;
  login_app: string;
  resource: string;
  client_registration: string;
  connect_link: string;
  provider_name: string;
  userinfo_url: string;
  created_at: number;
  answered_code: string | null;
  answer_error: string | null;
  answered_at: number | null;
}

class SqlitePendingOAuthStateStore implements PendingOAuthStateStore {
  constructor(private readonly open: () => DatabaseSync) {}

  async save(state: PendingOAuthState): Promise<void> {
    const createdAt =
      state.createdAt !== 0 ? state.createdAt : Math.floor(Date.now() / 1000);
    this.open()
      .prepare(
        `INSERT INTO pending_oauth_state (${PENDING_OAUTH_STATE_COLUMNS})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        state.state,
        state.codeVerifier,
        state.clientId,
        state.clientSecret,
        state.tokenEndpoint,
        state.identityAccountId,
        state.authMethod,
        state.tokenAuthMethod,
        state.redirectUri,
        state.org,
        state.vaultId,
        state.address,
        state.loginApp,
        state.resource,
        state.clientRegistration,
        state.connectLink,
        state.providerName,
        state.userinfoUrl,
        createdAt,
      );
  }

  async find(stateParam: string): Promise<StoredPendingOAuthState | undefined> {
    const row = this.open()
      .prepare(
        `SELECT ${STORED_PENDING_OAUTH_STATE_COLUMNS} FROM pending_oauth_state
         WHERE state = ? AND created_at >= ?`,
      )
      .get(stateParam, pendingOAuthStateCutoff()) as PendingOAuthStateRow | undefined;
    return row === undefined ? undefined : pendingOAuthStateOf(row);
  }

  async recordAnswer(stateParam: string, answer: PendingSignInAnswer): Promise<boolean> {
    // One conditional statement: of two hand-backs racing, one records.
    const result = this.open()
      .prepare(
        `UPDATE pending_oauth_state
         SET answered_code = ?, answer_error = ?, answered_at = ?
         WHERE state = ? AND answered_at IS NULL AND created_at >= ?`,
      )
      .run(
        answer.kind === "code" ? answer.code : null,
        answer.kind === "refused" ? answer.reason : null,
        Math.floor(Date.now() / 1000),
        stateParam,
        pendingOAuthStateCutoff(),
      );
    return Number(result.changes) === 1;
  }

  async getAndDelete(
    stateParam: string,
  ): Promise<StoredPendingOAuthState | undefined> {
    const db = this.open();

    // Read + delete are one transaction so a state can be redeemed at most
    // once. All statements are synchronous — nothing can
    // interleave into the open transaction.
    db.exec("BEGIN");
    try {
      const row = db
        .prepare(
          `SELECT ${STORED_PENDING_OAUTH_STATE_COLUMNS} FROM pending_oauth_state WHERE state = ?`,
        )
        .get(stateParam) as PendingOAuthStateRow | undefined;

      if (row === undefined) {
        db.exec("COMMIT");
        return undefined;
      }

      db.prepare(`DELETE FROM pending_oauth_state WHERE state = ?`).run(
        stateParam,
      );
      db.exec("COMMIT");

      if (row.created_at < pendingOAuthStateCutoff()) {
        return undefined; // expired: deleted on the way out, never redeemed
      }
      return pendingOAuthStateOf(row);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async cleanupExpired(): Promise<number> {
    const result = this.open()
      .prepare(`DELETE FROM pending_oauth_state WHERE created_at < ?`)
      .run(pendingOAuthStateCutoff());
    return Number(result.changes);
  }

  async deleteByOrg(org: string): Promise<number> {
    const result = this.open()
      .prepare(`DELETE FROM pending_oauth_state WHERE org = ?`)
      .run(org);
    return Number(result.changes);
  }

  async deleteByConnectLink(tokenHash: string): Promise<number> {
    const result = this.open()
      .prepare(`DELETE FROM pending_oauth_state WHERE connect_link = ?`)
      .run(tokenHash);
    return Number(result.changes);
  }
}

/** The oldest created_at (Unix seconds) a live state may carry: older ones have outlived their ten minutes. */
function pendingOAuthStateCutoff(): number {
  return Math.floor(Date.now() / 1000) - PENDING_OAUTH_STATE_TTL_MS / 1000;
}

function pendingOAuthStateOf(row: PendingOAuthStateRow): StoredPendingOAuthState {
  return {
    state: row.state,
    codeVerifier: row.code_verifier,
    clientId: row.client_id,
    clientSecret: row.client_secret,
    tokenEndpoint: row.token_endpoint,
    identityAccountId: row.identity_account_id,
    authMethod: row.auth_method,
    tokenAuthMethod: row.token_auth_method,
    redirectUri: row.redirect_uri,
    org: row.org,
    vaultId: row.vault_id,
    address: row.address,
    loginApp: row.login_app,
    resource: row.resource,
    clientRegistration: row.client_registration,
    connectLink: row.connect_link,
    providerName: row.provider_name,
    userinfoUrl: row.userinfo_url,
    createdAt: row.created_at,
    answer: pendingSignInAnswerOf(row.answered_code, row.answer_error, row.answered_at),
  };
}

class SqliteOAuthClientRegistrationStore
  implements OAuthClientRegistrationStore
{
  constructor(private readonly open: () => DatabaseSync) {}

  async find(loginServer: string, redirectUri: string): Promise<string | undefined> {
    const row = this.open()
      .prepare(
        `SELECT client_id FROM oauth_client_registration
         WHERE login_server = ? AND redirect_uri = ?`,
      )
      .get(loginServer, redirectUri) as { client_id: string } | undefined;
    return row?.client_id;
  }

  async save(
    loginServer: string,
    redirectUri: string,
    clientId: string,
    now: string,
  ): Promise<string> {
    const db = this.open();
    db.prepare(
      `INSERT OR IGNORE INTO oauth_client_registration
         (login_server, redirect_uri, client_id, created_at)
       VALUES (?, ?, ?, ?)`,
    ).run(loginServer, redirectUri, clientId, now);
    const kept = await this.find(loginServer, redirectUri);
    return kept ?? clientId;
  }

  async forget(loginServer: string, redirectUri: string, clientId: string): Promise<void> {
    this.open()
      .prepare(
        `DELETE FROM oauth_client_registration
         WHERE login_server = ? AND redirect_uri = ? AND client_id = ?`,
      )
      .run(loginServer, redirectUri, clientId);
  }

  async loginServersHolding(clientId: string): Promise<readonly string[]> {
    const rows = this.open()
      .prepare(`SELECT DISTINCT login_server FROM oauth_client_registration WHERE client_id = ?`)
      .all(clientId) as Array<{ login_server: string }>;
    return rows.map((row) => row.login_server);
  }
}

const CONNECT_LINK_COLUMNS =
  "token_hash, org, vault_id, address, return_url, created_by, created_by_class, created_by_bound_org, created_at, expires_at, used_at";

interface ConnectLinkRow {
  token_hash: string;
  org: string;
  vault_id: string;
  address: string;
  return_url: string;
  created_by: string;
  created_by_class: string;
  created_by_bound_org: string;
  created_at: number;
  expires_at: number;
  used_at: number;
}

class SqliteConnectLinkStore implements ConnectLinkStore {
  constructor(private readonly open: () => DatabaseSync) {}

  async create(link: ConnectLinkRecord): Promise<void> {
    this.open()
      .prepare(
        `INSERT INTO connect_link (${CONNECT_LINK_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        link.tokenHash,
        link.org,
        link.vaultId,
        link.address,
        link.returnUrl,
        link.createdBy,
        link.createdByClass,
        link.createdByBoundOrg,
        link.createdAt,
        link.expiresAt,
        link.usedAt,
      );
  }

  async findUsable(tokenHash: string, now: number): Promise<ConnectLinkRecord | undefined> {
    const row = this.open()
      .prepare(
        `SELECT ${CONNECT_LINK_COLUMNS} FROM connect_link
         WHERE token_hash = ? AND used_at = 0 AND expires_at > ?`,
      )
      .get(tokenHash, now) as ConnectLinkRow | undefined;
    return row === undefined ? undefined : connectLinkOf(row);
  }

  async spend(tokenHash: string, now: number): Promise<boolean> {
    const result = this.open()
      .prepare(
        `UPDATE connect_link SET used_at = ?
         WHERE token_hash = ? AND used_at = 0 AND expires_at > ?`,
      )
      .run(now, tokenHash, now);
    return Number(result.changes) === 1;
  }

  async restore(tokenHash: string, usedAt: number): Promise<void> {
    this.open()
      .prepare(`UPDATE connect_link SET used_at = 0 WHERE token_hash = ? AND used_at = ?`)
      .run(tokenHash, usedAt);
  }

  async deleteExpired(now: number): Promise<number> {
    const result = this.open()
      .prepare(`DELETE FROM connect_link WHERE expires_at <= ?`)
      .run(now);
    return Number(result.changes);
  }

  async deleteByVault(vaultId: string): Promise<number> {
    const result = this.open()
      .prepare(`DELETE FROM connect_link WHERE vault_id = ?`)
      .run(vaultId);
    return Number(result.changes);
  }

  async deleteByOrg(org: string): Promise<number> {
    const result = this.open()
      .prepare(`DELETE FROM connect_link WHERE org = ?`)
      .run(org);
    return Number(result.changes);
  }
}

function connectLinkOf(row: ConnectLinkRow): ConnectLinkRecord {
  return {
    tokenHash: row.token_hash,
    org: row.org,
    vaultId: row.vault_id,
    address: row.address,
    returnUrl: row.return_url,
    createdBy: row.created_by,
    createdByClass: row.created_by_class,
    createdByBoundOrg: row.created_by_bound_org,
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    usedAt: Number(row.used_at),
  };
}

const CONNECT_ATTEMPT_COLUMNS =
  "id, org, created_by, person, plugin_id, agent_id, server, created_at, expires_at";

interface ConnectAttemptRow {
  id: string;
  org: string;
  created_by: string;
  person: string;
  plugin_id: string;
  agent_id: string;
  server: string;
  created_at: number;
  expires_at: number;
}

class SqliteConnectAttemptStore implements ConnectAttemptStore {
  constructor(private readonly open: () => DatabaseSync) {}

  async create(attempt: ConnectAttemptRecord): Promise<void> {
    this.open()
      .prepare(
        `INSERT INTO connect_attempt (${CONNECT_ATTEMPT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        attempt.id,
        attempt.org,
        attempt.createdBy,
        attempt.person,
        attempt.holder.kind === "plugin" ? attempt.holder.pluginId : "",
        attempt.holder.kind === "agent" ? attempt.holder.agentId : "",
        attempt.server,
        attempt.createdAt,
        attempt.expiresAt,
      );
  }

  async findLive(id: string, now: number): Promise<ConnectAttemptRecord | undefined> {
    const row = this.open()
      .prepare(
        `SELECT ${CONNECT_ATTEMPT_COLUMNS} FROM connect_attempt WHERE id = ? AND expires_at > ?`,
      )
      .get(id, now) as ConnectAttemptRow | undefined;
    return row === undefined ? undefined : connectAttemptOf(row);
  }

  async delete(id: string): Promise<void> {
    this.open().prepare(`DELETE FROM connect_attempt WHERE id = ?`).run(id);
  }

  async deleteExpired(now: number): Promise<number> {
    const result = this.open()
      .prepare(`DELETE FROM connect_attempt WHERE expires_at <= ?`)
      .run(now);
    return Number(result.changes);
  }

  async deleteByOrg(org: string): Promise<number> {
    const result = this.open()
      .prepare(`DELETE FROM connect_attempt WHERE org = ?`)
      .run(org);
    return Number(result.changes);
  }
}

function connectAttemptOf(row: ConnectAttemptRow): ConnectAttemptRecord {
  return {
    id: row.id,
    org: row.org,
    createdBy: row.created_by,
    person: row.person,
    holder:
      row.agent_id !== ""
        ? { kind: "agent", agentId: row.agent_id }
        : { kind: "plugin", pluginId: row.plugin_id },
    server: row.server,
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
  };
}

// =============================================================================
// Organization deletions (interface.ts, OrganizationDeletionStore)
// =============================================================================

const ORGANIZATION_DELETION_COLUMNS =
  "org, phase, marked_at, accepted_at, heartbeat_at, stage, last_error";

interface OrganizationDeletionRow {
  org: string;
  phase: string;
  marked_at: string;
  accepted_at: string;
  heartbeat_at: string;
  stage: string;
  last_error: string;
}

class SqliteOrganizationDeletionStore implements OrganizationDeletionStore {
  constructor(private readonly open: () => DatabaseSync) {}

  async mark(org: string, now: string): Promise<boolean> {
    const result = this.open()
      .prepare(
        `INSERT OR IGNORE INTO organization_deletions (org, phase, marked_at)
         VALUES (?, 'pending', ?)`,
      )
      .run(org, now);
    return Number(result.changes) === 1;
  }

  async accept(org: string, now: string): Promise<boolean> {
    const result = this.open()
      .prepare(
        `UPDATE organization_deletions SET phase = 'accepted', accepted_at = ?
         WHERE org = ? AND phase = 'pending'`,
      )
      .run(now, org);
    return Number(result.changes) === 1;
  }

  async unmark(org: string): Promise<boolean> {
    const result = this.open()
      .prepare(
        `DELETE FROM organization_deletions WHERE org = ? AND phase = 'pending'`,
      )
      .run(org);
    return Number(result.changes) === 1;
  }

  async isDeleting(org: string): Promise<boolean> {
    const row = this.open()
      .prepare(`SELECT 1 AS present FROM organization_deletions WHERE org = ?`)
      .get(org);
    return row !== undefined;
  }

  async get(org: string): Promise<OrganizationDeletion | undefined> {
    const row = this.open()
      .prepare(
        `SELECT ${ORGANIZATION_DELETION_COLUMNS} FROM organization_deletions WHERE org = ?`,
      )
      .get(org) as OrganizationDeletionRow | undefined;
    return row === undefined ? undefined : organizationDeletionOf(row);
  }

  async list(): Promise<OrganizationDeletion[]> {
    const rows = this.open()
      .prepare(
        `SELECT ${ORGANIZATION_DELETION_COLUMNS} FROM organization_deletions ORDER BY org`,
      )
      .all() as unknown as OrganizationDeletionRow[];
    return rows.map(organizationDeletionOf);
  }

  async heartbeat(org: string, stage: string, now: string): Promise<void> {
    this.open()
      .prepare(
        `UPDATE organization_deletions SET heartbeat_at = ?, stage = ?, last_error = ''
         WHERE org = ? AND phase = 'accepted'`,
      )
      .run(now, stage, org);
  }

  async recordError(
    org: string,
    stage: string,
    message: string,
    now: string,
  ): Promise<void> {
    this.open()
      .prepare(
        `UPDATE organization_deletions SET heartbeat_at = ?, stage = ?, last_error = ?
         WHERE org = ? AND phase = 'accepted'`,
      )
      .run(now, stage, message, org);
  }

  async release(org: string): Promise<void> {
    this.open()
      .prepare(`DELETE FROM organization_deletions WHERE org = ?`)
      .run(org);
  }
}

function organizationDeletionOf(
  row: OrganizationDeletionRow,
): OrganizationDeletion {
  return {
    org: row.org,
    phase: row.phase === "accepted" ? "accepted" : "pending",
    markedAt: row.marked_at,
    acceptedAt: row.accepted_at,
    heartbeatAt: row.heartbeat_at,
    stage: row.stage,
    lastError: row.last_error,
  };
}

// =============================================================================
// Session events (session-events.ts, SessionEventStore)
// =============================================================================

const SESSION_EVENT_COLUMNS =
  "session_id, seq, event_id, run_id, thread_id, type, processed_at, data";

interface SessionEventRow {
  session_id: string;
  seq: number;
  event_id: string;
  run_id: string;
  thread_id: string;
  type: string;
  processed_at: string;
  data: Uint8Array;
}

function sessionEventOf(row: SessionEventRow): SessionEventRecord {
  return {
    sessionId: row.session_id,
    seq: Number(row.seq),
    eventId: row.event_id,
    runId: row.run_id,
    threadId: row.thread_id,
    type: row.type,
    processedAt: row.processed_at,
    data: row.data,
  };
}

/** A list key's value in a row's facts; "" when the row holds none. */
function keyValue(facts: ListIndexFacts, key: string): string {
  return facts.keys.find((k) => k.key === key)?.value ?? "";
}

/** Refuses a write whose row names another session than the one it was written under. */
function assertSameSession(kindName: string, id: string, locked: string, rows: string): void {
  if (rows !== locked) {
    throw new Error(
      `${kindName}/${id} names session '${rows}', not the session '${locked}' its write locked`,
    );
  }
}

/**
 * A stored row's session (postgres/store.ts's twin): through its session
 * key when its facts are proven current, from its bytes when unproven.
 * Throws ResourceNotFoundError when the row is absent.
 */
function storedSessionOf(
  db: DatabaseSync,
  declaration: ListIndexDeclaration,
  id: string,
  sessionKey: string,
): string {
  const kindName = apiResourceKindName(declaration.kind);
  const own = db
    .prepare(`SELECT data FROM (${UNPROVEN_ROWS_SQL}) WHERE id = ? LIMIT 1`)
    .get(...unprovenRowsParams(kindName, declaration.revision), id) as { data: Uint8Array } | undefined;
  if (own !== undefined) {
    // A row that does not decode reads as in no session; the write then
    // fails decoding it, before anything is written.
    const facts = factsOfBytes(declaration, own.data);
    return facts === undefined ? "" : keyValue(facts, sessionKey);
  }
  if (db.prepare(`SELECT 1 FROM resources WHERE kind = ? AND id = ?`).get(kindName, id) === undefined) {
    throw new ResourceNotFoundError(`${kindName}/${id}`);
  }
  const key = db
    .prepare(`SELECT value FROM resource_list_keys WHERE kind = ? AND id = ? AND key = ?`)
    .get(kindName, id, sessionKey) as { value: string } | undefined;
  return key?.value ?? "";
}

/**
 * The rows other than `id` that hold `key` valued `sessionId`
 * (postgres/store.ts's twin): the proven rows from the key table alone, no
 * row read, and every unproven row evaluated from its bytes in place of its
 * possibly stale key rows.
 */
function othersHolding(
  db: DatabaseSync,
  declaration: ListIndexDeclaration,
  id: string,
  key: string,
  sessionId: string,
): string[] {
  const kindName = apiResourceKindName(declaration.kind);
  const keyed = db
    .prepare(
      `SELECT id FROM resource_list_keys WHERE kind = ? AND key = ? AND value = ? AND id <> ?`,
    )
    .all(kindName, key, sessionId, id) as Array<{ id: string }>;
  const unproven = oneRowPerId(
    db
      .prepare(UNPROVEN_ROWS_SQL)
      .all(...unprovenRowsParams(kindName, declaration.revision)) as Array<{
      id: string;
      data: Uint8Array;
    }>,
  );
  const unprovenIds = new Set(unproven.map((row) => row.id));
  const holding = keyed.map((row) => row.id).filter((rowId) => !unprovenIds.has(rowId));
  for (const row of unproven) {
    const facts = row.id === id ? undefined : factsOfBytes(declaration, row.data);
    if (facts !== undefined && keyValue(facts, key) === sessionId) {
      holding.push(row.id);
    }
  }
  return holding.sort();
}

/** The session's newest event among `types` (postgres/store.ts's twin). */
function latestOfTypes(
  db: DatabaseSync,
  sessionId: string,
  types: ReadonlyArray<string>,
): SessionEventRecord | undefined {
  const newestOf = db.prepare(
    `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events
     WHERE session_id = ? AND type = ? ORDER BY seq DESC LIMIT 1`,
  );
  let newest: SessionEventRecord | undefined;
  for (const type of types) {
    const row = newestOf.get(sessionId, type) as SessionEventRow | undefined;
    if (row !== undefined && (newest === undefined || Number(row.seq) > newest.seq)) {
      newest = sessionEventOf(row);
    }
  }
  return newest;
}

/** The open gates of `runIds` in a session, in log order (postgres/store.ts's twin). */
function openGatesOfRuns(
  db: DatabaseSync,
  sessionId: string,
  runIds: ReadonlyArray<string>,
): OpenSessionEventGate[] {
  const opened = db
    .prepare(
      `SELECT run_id, opens_gate, seq FROM session_events
       WHERE session_id = ? AND opens_gate <> '' AND run_id IN (${runIds.map(() => "?").join(", ")})`,
    )
    .all(sessionId, ...runIds) as Array<{ run_id: string; opens_gate: string; seq: number }>;
  if (opened.length === 0) {
    return [];
  }
  const closedBy = db.prepare(
    `SELECT 1 AS one FROM session_events
     WHERE session_id = ? AND closes_gate = ? AND run_id = ? LIMIT 1`,
  );
  const closed = opened
    .filter((row) => closedBy.get(sessionId, row.opens_gate, row.run_id) !== undefined)
    .map((row) => ({ runId: row.run_id, toolUseId: row.opens_gate }));
  return openGatesOf(
    opened.map((row) => ({ runId: row.run_id, toolUseId: row.opens_gate, seq: Number(row.seq) })),
    closed,
  );
}

/** A run's events of `types` in a session, in log order (postgres/store.ts's twin); none for no type. */
function eventsOfRun(
  db: DatabaseSync,
  sessionId: string,
  runId: string,
  types: ReadonlyArray<string>,
): SessionEventRecord[] {
  if (types.length === 0) {
    return [];
  }
  const rows = db
    .prepare(
      `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events
       WHERE session_id = ? AND run_id = ? AND type IN (${types.map(() => "?").join(", ")})
       ORDER BY seq ASC`,
    )
    .all(sessionId, runId, ...types) as unknown as SessionEventRow[];
  return rows.map(sessionEventOf);
}

/**
 * The run of the session's newest event of `type` that belongs to a run,
 * passing over a queued message (postgres/store.ts's twin); undefined when
 * it has none.
 */
function runOfNewestOfType(db: DatabaseSync, sessionId: string, type: string): string | undefined {
  const row = db
    .prepare(
      `SELECT run_id FROM session_events WHERE session_id = ? AND type = ? AND run_id <> '' ORDER BY seq DESC LIMIT 1`,
    )
    .get(sessionId, type) as { run_id: string } | undefined;
  return row?.run_id;
}

/**
 * Appends drafts after the session's newest event, on the caller's open
 * write transaction; a queued message is accepted at no time
 * (postgres/store.ts's twin).
 */
function insertSessionEvents(
  db: DatabaseSync,
  sessionId: string,
  org: string,
  drafts: ReadonlyArray<SessionEventDraft>,
  gates: SessionEventGateDeclaration | undefined,
  options: { readonly queued?: boolean } = {},
): SessionEventRecord[] {
  if (drafts.length === 0) {
    return [];
  }
  // The session's high-water mark, never lowered by a deletion
  // (postgres/store.ts's twin).
  const last = db
    .prepare(`SELECT last_seq, last_processed_at FROM session_event_heads WHERE session_id = ?`)
    .get(sessionId) as { last_seq: number; last_processed_at: string } | undefined;
  const headProcessedAt = instantNotBefore(Date.now(), last?.last_processed_at);
  const processedAt = options.queued === true ? "" : headProcessedAt;
  let seq = last === undefined ? 0 : Number(last.last_seq);
  const insert = db.prepare(
    `INSERT INTO session_events
       (session_id, seq, event_id, run_id, thread_id, type, org, processed_at, data, opens_gate, closes_gate, gate_revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const records = drafts.map((draft) => {
    seq += 1;
    const derived = gatesOfDraft(gates, draft);
    insert.run(
      sessionId,
      seq,
      draft.eventId,
      draft.runId,
      draft.threadId,
      draft.type,
      org,
      processedAt,
      draft.data,
      derived.opens,
      derived.closes,
      gates?.revision ?? 0,
    );
    return { ...draft, sessionId, seq, processedAt };
  });
  db.prepare(
    `INSERT INTO session_event_heads (session_id, org, last_seq, last_processed_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (session_id) DO UPDATE SET last_seq = excluded.last_seq, last_processed_at = excluded.last_processed_at`,
  ).run(sessionId, org, seq, options.queued === true ? (last?.last_processed_at ?? headProcessedAt) : processedAt);
  return records;
}

/** The session's queue, in the order sent (postgres/store.ts's twin). */
function queuedOf(db: DatabaseSync, sessionId: string): QueuedSessionMessage[] {
  const rows = db
    .prepare(
      `SELECT e.session_id, e.seq, e.event_id, e.run_id, e.thread_id, e.type, e.processed_at, e.data,
              q.sender, q.turn, q.lane
       FROM session_queued_messages q
       JOIN session_events e ON e.session_id = q.session_id AND e.event_id = q.event_id
       WHERE q.session_id = ?
       ORDER BY e.seq ASC`,
    )
    .all(sessionId) as unknown as Array<SessionEventRow & { sender: string; turn: Uint8Array; lane: Uint8Array }>;
  return rows.map((row) => ({ record: sessionEventOf(row), sender: row.sender, turn: row.turn, lane: new Uint8Array(row.lane) }));
}

/** How many messages wait in the session's queue. */
function queuedCountOf(db: DatabaseSync, sessionId: string): number {
  const row = db
    .prepare(`SELECT count(*) AS n FROM session_queued_messages WHERE session_id = ?`)
    .get(sessionId) as { n: number };
  return Number(row.n);
}

/** Removes the queued messages a write takes (postgres/store.ts's twin); refuses when any no longer waits. */
function takeQueued(db: DatabaseSync, sessionId: string, eventIds: ReadonlyArray<string>): void {
  const dropSide = db.prepare(`DELETE FROM session_queued_messages WHERE session_id = ? AND event_id = ?`);
  const dropEvent = db.prepare(`DELETE FROM session_events WHERE session_id = ? AND event_id = ?`);
  for (const eventId of eventIds) {
    if (Number(dropSide.run(sessionId, eventId).changes) === 0) {
      throw new QueuedSessionMessageGoneError(sessionId, eventId);
    }
    dropEvent.run(sessionId, eventId);
  }
}

class SqliteSessionEventStore implements SessionEventStore {
  constructor(
    private readonly open: () => DatabaseSync,
    private readonly gates: SessionEventGateDeclaration | undefined,
  ) {}

  async list(sessionId: string, query: SessionEventQuery): Promise<SessionEventRecord[]> {
    assertSessionEventLimit(query.limit);
    const params: Array<string | number> = [sessionId];
    const where = ["session_id = ?"];
    if (query.types !== undefined && query.types.length > 0) {
      where.push(`type IN (${query.types.map(() => "?").join(", ")})`);
      params.push(...query.types);
    }
    if (query.runId !== undefined) {
      where.push("run_id = ?");
      params.push(query.runId);
    }
    if (query.eventIds !== undefined) {
      if (query.eventIds.length === 0) {
        return [];
      }
      where.push(`event_id IN (${query.eventIds.map(() => "?").join(", ")})`);
      params.push(...query.eventIds);
    }
    const bounds: Array<[string | undefined, string]> = [
      [query.processedAtGt, ">"],
      [query.processedAtGte, ">="],
      [query.processedAtLt, "<"],
      [query.processedAtLte, "<="],
    ];
    for (const [value, op] of bounds) {
      if (value !== undefined) {
        where.push(`processed_at ${op} ?`);
        params.push(value);
      }
    }
    const descending = query.order === "desc";
    if (query.afterSeq !== undefined) {
      where.push(`seq ${descending ? "<" : ">"} ?`);
      params.push(query.afterSeq);
    }
    params.push(query.limit);
    const rows = this.open()
      .prepare(
        `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events
         WHERE ${where.join(" AND ")}
         ORDER BY seq ${descending ? "DESC" : "ASC"} LIMIT ?`,
      )
      .all(...params) as unknown as SessionEventRow[];
    return rows.map(sessionEventOf);
  }

  async listByOrg(org: string, query: SessionEventOrgQuery): Promise<SessionEventRecord[]> {
    assertSessionEventLimit(query.limit);
    if (query.types.length === 0) {
      return [];
    }
    const params: Array<string | number> = [org, ...query.types];
    const where = ["org = ?", `type IN (${query.types.map(() => "?").join(", ")})`, "processed_at <> ''"];
    if (query.after !== undefined) {
      where.push("(processed_at > ? OR (processed_at = ? AND event_id > ?))");
      params.push(query.after.processedAt, query.after.processedAt, query.after.eventId);
    }
    params.push(query.limit);
    const rows = this.open()
      .prepare(
        `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events
         WHERE ${where.join(" AND ")}
         ORDER BY processed_at ASC, event_id ASC LIMIT ?`,
      )
      .all(...params) as unknown as SessionEventRow[];
    return rows.map(sessionEventOf);
  }

  async openGates(sessionId: string, runId: string): Promise<OpenSessionEventGate[]> {
    return openGatesOfRuns(this.open(), sessionId, [runId]);
  }

  async queued(sessionId: string): Promise<QueuedSessionMessage[]> {
    return queuedOf(this.open(), sessionId);
  }

  async append(
    sessionId: string,
    org: string,
    drafts: ReadonlyArray<SessionEventDraft>,
    guard: SessionEventGuard,
  ): Promise<SessionEventAppend> {
    if (sessionId === "") {
      throw new Error("session events need a session");
    }
    const unique = dedupeSessionEventDrafts(sessionId, drafts);
    const db = this.open();
    db.exec("BEGIN IMMEDIATE");
    try {
      const kindName = apiResourceKindName(guard.kind);
      const row = db
        .prepare(`SELECT data FROM resources WHERE kind = ? AND id = ?`)
        .get(kindName, guard.id) as { data: Uint8Array } | undefined;
      if (row === undefined) {
        throw new ResourceNotFoundError(`${kindName}/${guard.id}`);
      }
      guard.admit(fromBinary(guard.schema, row.data));

      const find = db.prepare(
        `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events WHERE session_id = ? AND event_id = ?`,
      );
      const held = new Map<string, SessionEventRecord>();
      const fresh: SessionEventDraft[] = [];
      for (const draft of unique) {
        const stored = find.get(sessionId, draft.eventId) as unknown as SessionEventRow | undefined;
        if (stored === undefined) {
          fresh.push(draft);
        } else if (!sameBytes(stored.data, draft.data)) {
          throw new SessionEventConflictError(sessionId, draft.eventId);
        } else {
          held.set(draft.eventId, sessionEventOf(stored));
        }
      }
      const appended = insertSessionEvents(db, sessionId, org, fresh, this.gates);
      db.exec("COMMIT");
      const byId = new Map(appended.map((record) => [record.eventId, record]));
      return {
        records: unique.map((draft) => byId.get(draft.eventId) ?? held.get(draft.eventId)!),
        appended,
      };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  // The events first, then the session's high-water mark: a failure between
  // the two leaves a mark with no events, never events numbered from zero
  // again, and the session is being deleted either way.
  async deleteBySession(sessionId: string): Promise<number> {
    const db = this.open();
    const result = db.prepare(`DELETE FROM session_events WHERE session_id = ?`).run(sessionId);
    db.prepare(`DELETE FROM session_queued_messages WHERE session_id = ?`).run(sessionId);
    db.prepare(`DELETE FROM session_event_heads WHERE session_id = ?`).run(sessionId);
    return Number(result.changes);
  }

  async deleteByOrg(org: string): Promise<number> {
    const db = this.open();
    const result = db.prepare(`DELETE FROM session_events WHERE org = ?`).run(org);
    db.prepare(`DELETE FROM session_queued_messages WHERE org = ?`).run(org);
    db.prepare(`DELETE FROM session_event_heads WHERE org = ?`).run(org);
    return Number(result.changes);
  }
}

/**
 * An audit row as the audit reads select it: a type alias, not an
 * interface, so it carries the implicit index signature a driver row cast
 * needs.
 */
type SqliteAuditRow = {
  readonly id: number | bigint;
  readonly data: Uint8Array;
  readonly version_hash: string | null;
  readonly tag: string | null;
};

function auditRecordOf(row: SqliteAuditRow): AuditRecord {
  return {
    data: row.data,
    versionHash: row.version_hash ?? "",
    tag: row.tag ?? "",
    seq: String(row.id),
  };
}

// =============================================================================
// File blobs
// =============================================================================

const FILE_BLOB_COLUMNS = "blob_key, org, state, size_bytes, expires_at";

interface FileBlobRow {
  blob_key: string;
  org: string;
  state: string;
  size_bytes: number;
  expires_at: number;
}

function fileBlobOf(row: FileBlobRow): FileBlobRecord {
  return {
    blobKey: row.blob_key,
    org: row.org,
    state: row.state as FileBlobState,
    sizeBytes: Number(row.size_bytes),
    expiresAt: Number(row.expires_at),
  };
}

function readFileBlob(db: DatabaseSync, blobKey: string): FileBlobRecord | undefined {
  const row = db
    .prepare(`SELECT ${FILE_BLOB_COLUMNS} FROM file_blobs WHERE blob_key = ?`)
    .get(blobKey) as FileBlobRow | undefined;
  return row === undefined ? undefined : fileBlobOf(row);
}

/**
 * The File blob store (../file-blobs.ts; postgres/store.ts's twin). Every
 * write that reads before it writes runs under BEGIN IMMEDIATE, which
 * serializes it against every other writer of the file, so a blob's row is
 * as good as locked from the first statement.
 */
class SqliteFileBlobStore implements FileBlobStore {
  constructor(
    private readonly open: () => DatabaseSync,
    private readonly listIndexes: ListIndexRegistry,
  ) {}

  async recordBlob(blob: FileBlobRecord): Promise<void> {
    this.open()
      .prepare(`INSERT INTO file_blobs (${FILE_BLOB_COLUMNS}) VALUES (?, ?, ?, ?, ?)`)
      .run(blob.blobKey, blob.org, blob.state, blob.sizeBytes, blob.expiresAt);
  }

  async getBlob(blobKey: string): Promise<FileBlobRecord | undefined> {
    return readFileBlob(this.open(), blobKey);
  }

  async claimStaged(
    blobKey: string,
    org: string,
    now: number,
    leaseUntil: number,
  ): Promise<FileBlobRecord | undefined> {
    return immediateTransaction(this.open(), (db) => {
      const row = readFileBlob(db, blobKey);
      if (row === undefined || row.org !== org || row.state !== "staged" || row.expiresAt <= now) {
        return undefined;
      }
      db.prepare(`UPDATE file_blobs SET state = 'orphaned', expires_at = ? WHERE blob_key = ?`).run(
        leaseUntil,
        blobKey,
      );
      return row;
    });
  }

  async insert<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    msg: MessageShape<Desc>,
    blob: { readonly blobKey: string; readonly org: string; readonly sizeBytes: number },
    now: number,
  ): Promise<boolean> {
    stampEtag(schema, msg);
    const data = toBinary(schema, msg);
    const kindName = apiResourceKindName(kind);
    const facts = this.listIndexes.factsOf(kind, msg);
    return immediateTransaction(this.open(), (db) => {
      const refusal = fileBlobRefusal(blob.blobKey, readFileBlob(db, blob.blobKey), blob.org, now);
      if (refusal !== undefined) {
        throw refusal;
      }
      const inserted =
        Number(
          db
            .prepare(INSERT_NEW_RESOURCE_SQL)
            .run(kindName, id, data, facts?.org ?? null, facts?.createdAt ?? null, facts?.revision ?? null).changes,
        ) > 0;
      if (!inserted) {
        return false;
      }
      if (facts !== undefined) {
        replaceListKeys(db, kindName, id, facts);
      }
      db.prepare(`INSERT INTO file_blob_refs (file_id, blob_key, org) VALUES (?, ?, ?)`).run(
        id,
        blob.blobKey,
        blob.org,
      );
      db.prepare(
        `UPDATE file_blobs
         SET size_bytes = CASE WHEN state = 'stored' THEN size_bytes ELSE ? END,
             state = 'stored',
             expires_at = 0
         WHERE blob_key = ?`,
      ).run(blob.sizeBytes, blob.blobKey);
      return true;
    });
  }

  async blobKeyOf(fileId: string): Promise<string | undefined> {
    const row = this.open()
      .prepare(`SELECT blob_key FROM file_blob_refs WHERE file_id = ?`)
      .get(fileId) as { blob_key: string } | undefined;
    return row?.blob_key;
  }

  async remove(kind: ApiResourceKind, id: string): Promise<FileRemoval> {
    const kindName = apiResourceKindName(kind);
    return immediateTransaction(this.open(), (db) => {
      const removed = db.prepare(`DELETE FROM resources WHERE kind = ? AND id = ?`).run(kindName, id).changes;
      db.prepare(`DELETE FROM resource_list_keys WHERE kind = ? AND id = ?`).run(kindName, id);
      const result: FileRemoval = { removed: Number(removed) > 0, orphanedBlobKey: undefined };
      const ref = (
        db.prepare(`DELETE FROM file_blob_refs WHERE file_id = ? RETURNING blob_key`).all(id) as Array<{
          blob_key: string;
        }>
      )[0];
      if (ref === undefined) {
        return result;
      }
      const named = db.prepare(`SELECT 1 FROM file_blob_refs WHERE blob_key = ? LIMIT 1`).get(ref.blob_key);
      if (named !== undefined) {
        return result;
      }
      const orphaned = db
        .prepare(`UPDATE file_blobs SET state = 'orphaned', expires_at = 0 WHERE blob_key = ? AND state = 'stored'`)
        .run(ref.blob_key).changes;
      return Number(orphaned) > 0 ? { ...result, orphanedBlobKey: ref.blob_key } : result;
    });
  }

  async listSweepable(now: number, limit: number): Promise<string[]> {
    const rows = this.open()
      .prepare(
        `SELECT blob_key FROM file_blobs
         WHERE state IN ('staged', 'orphaned') AND expires_at <= ?
         ORDER BY expires_at, blob_key
         LIMIT ?`,
      )
      .all(now, limit) as Array<{ blob_key: string }>;
    return rows.map((row) => row.blob_key);
  }

  async forgetBlob(blobKey: string, now: number): Promise<boolean> {
    const removed = this.open()
      .prepare(
        `DELETE FROM file_blobs
         WHERE blob_key = ? AND state IN ('staged', 'orphaned') AND expires_at <= ?
           AND NOT EXISTS (SELECT 1 FROM file_blob_refs WHERE blob_key = ?)`,
      )
      .run(blobKey, now, blobKey).changes;
    return Number(removed) > 0;
  }

  async listBlobKeysByOrg(org: string, after: string, limit: number): Promise<string[]> {
    const rows = this.open()
      .prepare(`SELECT blob_key FROM file_blobs WHERE org = ? AND blob_key > ? ORDER BY blob_key LIMIT ?`)
      .all(org, after, limit) as Array<{ blob_key: string }>;
    return rows.map((row) => row.blob_key);
  }

  async deleteByOrg(org: string): Promise<number> {
    return immediateTransaction(this.open(), (db) => {
      db.prepare(`DELETE FROM file_blob_refs WHERE org = ?`).run(org);
      return Number(db.prepare(`DELETE FROM file_blobs WHERE org = ?`).run(org).changes);
    });
  }
}
