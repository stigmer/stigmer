/**
 * Postgres driver — implements the Store contract over node-postgres,
 * method-for-method against sqlite/store.ts so the two drivers
 * stay contract-twins: same typed errors, same full-scan find* semantics
 * (shared scanners in ../proto-fields.ts), same ledger string formats.
 * Selected at boot when DATABASE_URL is set (boot/config.ts precedence);
 * opening waits a bounded time for a database that does not answer yet
 * (pool.ts, `firstConnection`).
 *
 * Concurrency model (a deliberate semantic widening): atomicity is
 * per-resource, not global. updateResource runs
 * BEGIN → SELECT ... FOR UPDATE → modify() → UPDATE → COMMIT on one pooled
 * connection — the synchronous `modify` contract (interface.ts) means no
 * caller I/O can ever hold the row lock open. Concurrent writes to
 * DIFFERENT resources may interleave; sqlite's incidental global write
 * serialization is deliberately NOT emulated (an advisory lock around
 * every write would discard the
 * concurrency a team-scale database exists to provide).
 *
 * Other write contracts and their mechanisms here:
 * - fire-identity schedule-run upserts: ON CONFLICT DO UPDATE guarded by
 *   completed_at = '' (terminal rows immutable);
 * - single-holder audit tags: two UPDATEs in one transaction, missing
 *   target rolls back (the #341 head-repoint contract);
 * - at-most-once OAuth state redemption: DELETE ... RETURNING (atomic
 *   without an explicit transaction);
 * - create-only inserts: ON CONFLICT (kind, id) DO NOTHING, so the primary
 *   key decides a race; with a permission change, the organization's
 *   history lock first, then the row, and the entry in the row's
 *   transaction (../permission-history.ts).
 *
 * BIGINT/COUNT results arrive from pg as strings (precision posture);
 * every numeric read is explicitly Number()-converted at the row mapping.
 *
 * Proven by the shared store contract suite (../__tests__/store-contract.ts)
 * under TEST_DATABASE_URL, __tests__/ (migrations, tsquery, driver
 * physicals), and end-to-end by the conformance suites on local-postgres /
 * local-postgres-execution.
 */
import { fromBinary, toBinary } from "@bufbuild/protobuf";
import type { DescMessage, MessageShape } from "@bufbuild/protobuf";
import type { Pool, PoolClient } from "pg";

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
import type {
  ListIndexDeclaration,
  ListIndexFacts,
  ListIndexQuery,
  ListIndexRow,
  ListIndexSweep,
} from "../list-index.js";
import { provenReads } from "./list-index-read.js";
import { NOOP_STORE_LOGGER } from "../logger.js";
import { firstConnection, newBoundedPool } from "./pool.js";
import type { BoundedPool, PoolStats } from "./pool.js";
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
  SessionEventGateDeclaration,
  ResourceEventWriteResult,
  ResourceEventWriter,
  SessionEventAppend,
  SessionEventContext,
  SessionEventDraft,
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
import { assertRenameMoves, provisionalHoldOf } from "../resource-names.js";
import type { StoreLogger } from "../logger.js";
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
import { stampEtag } from "../etag.js";
import { fileBlobRefusal } from "../file-blobs.js";
import type {
  FileBlobRecord,
  FileBlobState,
  FileBlobStore,
  FileRemoval,
} from "../file-blobs.js";
import { runMigrations } from "./migrations.js";
import { normalizeTsRankScore, renderTsQueryExpression } from "./tsquery.js";

/**
 * The text search config every query-side to_tsquery call must name —
 * it MUST match the config baked into the migration's generated tsvector
 * (a mismatched config searches a differently-stemmed document and
 * silently returns wrong membership).
 */
const TEXT_SEARCH_CONFIG = "english";

/** What an upsert does to a row that is already there. */
const UPSERT_RESOURCE_CONFLICT_SQL = `ON CONFLICT (kind, id) DO UPDATE SET
    data = excluded.data,
    updated_at = excluded.updated_at,
    list_org = excluded.list_org,
    list_created_at = excluded.list_created_at,
    list_index_revision = excluded.list_index_revision,
    list_indexed_at = excluded.list_indexed_at`;

/**
 * The one upsert every resource write goes through: the row, its
 * `updated_at`, and the list index's facts stamped with the SAME `now()`
 * (constant within a transaction), so a later writer that bumps
 * `updated_at` without knowing the index leaves the row unproven. An
 * undeclared kind writes NULL facts and is stamped all the same, which
 * keeps it out of the unproven partial index.
 */
const UPSERT_RESOURCE_SQL = `
  INSERT INTO resources
    (kind, id, data, updated_at, list_org, list_created_at, list_index_revision, list_indexed_at)
  VALUES ($1, $2, $3, now(), $4, $5, $6, now())
  ${UPSERT_RESOURCE_CONFLICT_SQL}`;

/** The same upsert for many rows of one kind, a column to an array (saveResources). */
const UPSERT_RESOURCES_SQL = `
  INSERT INTO resources
    (kind, id, data, updated_at, list_org, list_created_at, list_index_revision, list_indexed_at)
  SELECT $1, r.id, r.data, now(), r.list_org, r.list_created_at, r.list_index_revision, now()
  FROM unnest($2::text[], $3::bytea[], $4::text[], $5::text[], $6::integer[])
    AS r (id, data, list_org, list_created_at, list_index_revision)
  ${UPSERT_RESOURCE_CONFLICT_SQL}`;

/** insertResource's create-only write: the primary key (kind, id) decides, and a held id changes nothing. */
const INSERT_NEW_RESOURCE_SQL = `
  INSERT INTO resources
    (kind, id, data, updated_at, list_org, list_created_at, list_index_revision, list_indexed_at)
  VALUES ($1, $2, $3, now(), $4, $5, $6, now())
  ON CONFLICT (kind, id) DO NOTHING`;

/**
 * The rows of kind `$1` whose facts are not proven current under revision
 * `$2` (list-index.ts), each arm one index range that fetches a row only
 * when it matches: the stamp arm repeats the partial index's predicate
 * verbatim (the only form the planner matches it in), the revision arms
 * are three ranges of the revision index. A single OR over the revision
 * is answered, without statistics, by visiting every heap row of the kind
 * (measured), which grows with the kind; these arms are empty in steady
 * state. They overlap (an unstamped row has no revision either), so the
 * caller keeps one row per id.
 */
const UNPROVEN_ROWS_SQL = `
  SELECT id, data FROM resources WHERE kind = $1 AND list_indexed_at IS DISTINCT FROM updated_at
  UNION ALL
  SELECT id, data FROM resources WHERE kind = $1 AND list_index_revision IS NULL
  UNION ALL
  SELECT id, data FROM resources WHERE kind = $1 AND list_index_revision < $2
  UNION ALL
  SELECT id, data FROM resources WHERE kind = $1 AND list_index_revision > $2`;

/**
 * The ids of kind `$1`'s rows stamped current with no facts, and the
 * revision each was stamped under: the rows a read or the reconciliation
 * marked because their bytes do not decode (proven factless,
 * list-index.ts), plus any stamped under another revision, which the
 * caller drops and the unproven arms answer for. The only index predicate
 * is the created index's range (`list_created_at IS NULL`); the revision
 * is checked by the caller, because naming it here would tie, on a table
 * with no statistics, with the revision index, whose range holds every
 * proven row of the kind. Factless rows are few: marked rows, and rows an
 * older binary wrote until a read repairs them. Measured on Postgres 16
 * over 5,003 rows of two kinds, with no statistics and after ANALYZE:
 * this read and the batch below are each one range of
 * idx_resources_list_created (`kind`, `list_created_at IS NULL`).
 */
const FACTLESS_ROWS_SQL = `
  SELECT id, list_index_revision AS revision FROM resources
  WHERE kind = $1 AND list_created_at IS NULL AND list_indexed_at = updated_at`;

/**
 * FACTLESS_ROWS_SQL in id batches with the bytes, for the reconciliation
 * at open: the same range of the created index, walked in that index's
 * own id order, from after `$2`, at most `$3` rows.
 */
const FACTLESS_ROWS_BATCH_SQL = `
  SELECT id, data, list_index_revision AS revision FROM resources
  WHERE kind = $1 AND list_created_at IS NULL AND list_indexed_at = updated_at
    AND id COLLATE "C" > $2
  ORDER BY id COLLATE "C" LIMIT $3`;

/** How many unproven rows the reconciliation at open decodes per round trip. */
const RECONCILE_BATCH = 500;

/** How many ids the reconciliation's line about rows that do not decode names. */
const UNDECODABLE_IDS_LOGGED = 10;

/** What a read logs once, when it marks a row that does not decode. */
const MARKED_ONE_MESSAGE =
  "list index: a row does not decode; marked, lists skip it until it is rewritten";

/** What the reconciliation at open logs once per kind with rows that do not decode. */
const MARKED_AT_OPEN_MESSAGE =
  "list index: rows do not decode; lists skip them until they are rewritten";

/** The tables the list reads plan over; fixed names, never input. */
const LIST_TABLES = ["resources", "resource_list_keys"] as const;

/**
 * Whether the planner has what the list reads need, per list table: column
 * statistics, and for `resources` data in the stamp statistic schema v2
 * added (`resources_list_proven`, migrations.ts). `pg_stats`, not
 * `pg_class.reltuples`: an index built on a loaded table, as a restore
 * builds them, sets the row count and gathers no statistics. The stamp
 * statistic is listed from its creation with every value NULL, so it holds
 * data once an ANALYZE has set its null fraction. Only the
 * table's owner sees the expression statistic and may ANALYZE, so the
 * owner check rides along. Parameter: the statistic's name.
 */
const LIST_STATISTICS_SQL = `
  SELECT c.relname AS name,
         pg_has_role(c.relowner, 'USAGE') AS owned,
         EXISTS (SELECT 1 FROM pg_stats s
                  WHERE s.schemaname = n.nspname AND s.tablename = c.relname) AS has_columns,
         EXISTS (SELECT 1 FROM pg_stats_ext_exprs e
                  WHERE e.schemaname = n.nspname AND e.tablename = c.relname
                    AND e.statistics_name = $1 AND e.null_frac IS NOT NULL) AS has_stamp
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.oid IN ('resources'::regclass, 'resource_list_keys'::regclass)
   ORDER BY c.relname COLLATE "C"`;

/** The stamp statistic's name (schema v2). */
const LIST_STAMP_STATISTIC = "resources_list_proven";

/** What the store logs when it gathers the list tables' statistics at open. */
const LIST_STATISTICS_GATHERED_MESSAGE = "list statistics gathered";

/** What the store logs at open for a list table it cannot analyze and that has no statistics. */
const LIST_STATISTICS_MISSING_MESSAGE =
  "list statistics missing on a table this role does not own; list reads may sort until its owner runs ANALYZE on it";

/**
 * What one row's bytes told a read: its facts, or that they do not
 * decode and whether this read's mark landed (it does not when a newer
 * write replaced the bytes first, or the write failed).
 */
type RowJudgement =
  | { readonly decoded: true; readonly facts: ListIndexFacts }
  | { readonly decoded: false; readonly marked: boolean };

/**
 * What the Postgres driver opens with: the shared options, and the bounds
 * of its connection pool (pool.ts), which mean nothing to SQLite. Unset
 * bounds take the pool's defaults; the composition root passes the
 * operator's DATABASE_POOL_MAX and DATABASE_POOL_CHECKOUT_TIMEOUT_MS
 * (boot/config.ts).
 */
export interface PostgresStoreOpenOptions extends StoreOpenOptions {
  readonly poolMax?: number;
  readonly poolCheckoutTimeoutMs?: number;
  /** How long the first connection may keep failing (pool.ts, DEFAULT_FIRST_CONNECTION_WAIT_MS); a test shortens it. */
  readonly firstConnectionWaitMs?: number;
}

export class PostgresStore implements Store {
  readonly bootstrapState: BootstrapStateStore;
  readonly resourceNames: ResourceNameStore;
  readonly pendingOAuthStates: PendingOAuthStateStore;
  readonly oauthClientRegistrations: OAuthClientRegistrationStore;
  readonly connectLinks: ConnectLinkStore;
  readonly connectAttempts: ConnectAttemptStore;
  readonly organizationDeletions: OrganizationDeletionStore;
  readonly sessionEvents: SessionEventStore;
  readonly files: FileBlobStore;

  private pool: BoundedPool | undefined;
  private readonly logger: StoreLogger;
  private readonly listIndexes: ListIndexRegistry;
  private readonly gates: SessionEventGateDeclaration | undefined;

  private constructor(
    pool: BoundedPool,
    logger: StoreLogger,
    listIndexes: ListIndexRegistry,
    gates: SessionEventGateDeclaration | undefined,
  ) {
    this.pool = pool;
    this.logger = logger;
    this.listIndexes = listIndexes;
    this.gates = gates;
    this.bootstrapState = new PostgresBootstrapStateStore(() => this.open());
    this.resourceNames = new PostgresResourceNameStore(() => this.open());
    this.pendingOAuthStates = new PostgresPendingOAuthStateStore(() =>
      this.open(),
    );
    this.oauthClientRegistrations = new PostgresOAuthClientRegistrationStore(
      () => this.open(),
    );
    this.connectLinks = new PostgresConnectLinkStore(() => this.open());
    this.connectAttempts = new PostgresConnectAttemptStore(() => this.open());
    this.organizationDeletions = new PostgresOrganizationDeletionStore(() =>
      this.open(),
    );
    this.sessionEvents = new PostgresSessionEventStore(
      () => this.open(),
      (fn) => this.withTransaction(fn),
      gates,
    );
    this.files = new PostgresFileBlobStore(
      () => this.open(),
      (fn) => this.withTransaction(fn),
      listIndexes,
    );
  }

  /**
   * Connects to databaseUrl, runs migrations (advisory-locked, so
   * concurrent boots serialize), reconciles the list index (derives the
   * facts of every unproven row of a declared kind; compare-and-set, so
   * replicas opening together cannot conflict), gathers the planner
   * statistics the list reads plan from when they are missing, and returns the ready
   * store. Any failure here is a loud boot throw — never a degraded server
   * (the same posture as SqliteStore.open; the composition root does not
   * catch it).
   */
  static async open(
    databaseUrl: string,
    logger: StoreLogger = NOOP_STORE_LOGGER,
    options: PostgresStoreOpenOptions = {},
  ): Promise<PostgresStore> {
    const listIndexes = new ListIndexRegistry(options.listIndexes ?? []);
    // Bounded in size and in how long a checkout waits; a checkout that
    // fails is a DatabaseUnavailableError (pool.ts). An idle pooled
    // connection dropping (server restart, network blip) emits 'error' on
    // the pool; without a listener that is a process crash. The next query
    // checks out a fresh connection, so warn-only.
    const pool = newBoundedPool({
      connectionString: databaseUrl,
      max: options.poolMax,
      checkoutTimeoutMs: options.poolCheckoutTimeoutMs,
      onIdleError: (error) => {
        logger.warn("postgres pool idle-connection error", {
          error: error.message,
        });
      },
    });

    // Migrations run on a dedicated client: pg_advisory_lock is
    // session-scoped, so lock and unlock must ride the same connection.
    // It is the boot's first connection, so it waits a bounded time for a
    // database that does not answer yet (pool.ts says why).
    let client: PoolClient;
    try {
      client = await firstConnection(pool, {
        waitMs: options.firstConnectionWaitMs,
        logger,
      });
    } catch (error) {
      await pool.end();
      throw error;
    }
    try {
      await runMigrations(client, { logger });
    } catch (error) {
      client.release();
      await pool.end();
      throw error;
    }
    client.release();

    const store = new PostgresStore(pool, logger, listIndexes, options.sessionEventGates);
    try {
      const listFactsWritten = await store.reconcileListIndexes();
      await store.gatherListStatistics(listFactsWritten);
      await store.reconcileSessionEventGates();
    } catch (error) {
      await store.close();
      throw error;
    }
    return store;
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
    stampEtag(schema, msg);
    const data = Buffer.from(toBinary(schema, msg));
    const kindName = apiResourceKindName(kind);
    const facts = this.listIndexes.factsOf(kind, msg);
    if (facts === undefined) {
      await this.open().query(UPSERT_RESOURCE_SQL, [
        kindName,
        id,
        data,
        null,
        null,
        null,
      ]);
      return;
    }
    await this.withTransaction(async (client) => {
      await client.query(UPSERT_RESOURCE_SQL, [
        kindName,
        id,
        data,
        facts.org,
        facts.createdAt,
        facts.revision,
      ]);
      await replaceListKeys(client, kindName, id, facts);
    });
  }

  /**
   * saveResource for many rows of one kind, in one transaction of three
   * statements however many rows there are, for a writer far from its
   * database (the sample organization's seeder). The ids must differ.
   */
  async saveResources<Desc extends DescMessage>(
    kind: ApiResourceKind,
    schema: Desc,
    rows: ReadonlyArray<{ readonly id: string; readonly msg: MessageShape<Desc> }>,
  ): Promise<void> {
    const kindName = apiResourceKindName(kind);
    const entries = rows.map(({ id, msg }) => {
      stampEtag(schema, msg);
      return {
        id,
        data: Buffer.from(toBinary(schema, msg)),
        facts: this.listIndexes.factsOf(kind, msg),
      };
    });
    const keys = entries.flatMap(({ id, facts }) =>
      (facts?.keys ?? []).map((entry) => ({
        id,
        ...entry,
        createdAt: facts?.createdAt,
      })),
    );
    await this.withTransaction(async (client) => {
      await client.query(UPSERT_RESOURCES_SQL, [
        kindName,
        entries.map((e) => e.id),
        entries.map((e) => e.data),
        entries.map((e) => e.facts?.org ?? null),
        entries.map((e) => e.facts?.createdAt ?? null),
        entries.map((e) => e.facts?.revision ?? null),
      ]);
      await client.query(
        `DELETE FROM resource_list_keys WHERE kind = $1 AND id = ANY($2::text[])`,
        [kindName, entries.filter((e) => e.facts !== undefined).map((e) => e.id)],
      );
      await client.query(
        `INSERT INTO resource_list_keys (kind, id, key, value, created_at)
         SELECT $1, k.id, k.key, k.value, k.created_at
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS k (id, key, value, created_at)`,
        [
          kindName,
          keys.map((k) => k.id),
          keys.map((k) => k.key),
          keys.map((k) => k.value),
          keys.map((k) => k.createdAt),
        ],
      );
    });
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
    const data = Buffer.from(toBinary(schema, msg));
    const kindName = apiResourceKindName(kind);
    const facts = this.listIndexes.factsOf(kind, msg);
    if (facts === undefined && change === undefined) {
      const result = await this.open().query(INSERT_NEW_RESOURCE_SQL, [
        kindName,
        id,
        data,
        null,
        null,
        null,
      ]);
      return (result.rowCount ?? 0) > 0;
    }
    return this.withTransaction(async (client) => {
      // The organization's history lock first, then the row: the one lock
      // order every recorded write takes (../permission-history.ts).
      if (change !== undefined) {
        await lockPermissionHistory(client, change.org);
      }
      const result = await client.query(INSERT_NEW_RESOURCE_SQL, [
        kindName,
        id,
        data,
        facts?.org ?? null,
        facts?.createdAt ?? null,
        facts?.revision ?? null,
      ]);
      const inserted = (result.rowCount ?? 0) > 0;
      if (inserted && facts !== undefined) {
        await replaceListKeys(client, kindName, id, facts);
      }
      if (inserted && change !== undefined) {
        await appendPermissionHistory(
          client,
          permissionHistoryEntryOf(change, "granted", id, data),
        );
      }
      return inserted;
    });
  }

  async getResource<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>> {
    const kindName = apiResourceKindName(kind);
    const result = await this.open().query(
      `SELECT data FROM resources WHERE kind = $1 AND id = $2`,
      [kindName, id],
    );
    const row = result.rows[0] as { data: Uint8Array } | undefined;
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
    const kindName = apiResourceKindName(kind);
    const result = await this.open().query(
      `SELECT data FROM resources WHERE kind = $1 AND id = $2`,
      [kindName, id],
    );
    const row = result.rows[0] as { data: Uint8Array } | undefined;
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
    const kindName = apiResourceKindName(kind);

    // FOR UPDATE locks exactly this row for the transaction — the
    // per-resource atomicity contract. `modify` is synchronous by contract
    // (interface.ts), so no caller I/O can extend the lock's hold time.
    return this.withTransaction(async (client) => {
      const result = await client.query(
        `SELECT data, list_indexed_at IS NOT DISTINCT FROM updated_at AS stamped, list_index_revision
         FROM resources WHERE kind = $1 AND id = $2 FOR UPDATE`,
        [kindName, id],
      );
      const row = result.rows[0] as
        | {
            data: Uint8Array;
            stamped: boolean;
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
      await client.query(
        `UPDATE resources SET data = $3, updated_at = now(),
           list_org = $4, list_created_at = $5, list_index_revision = $6, list_indexed_at = now()
         WHERE kind = $1 AND id = $2`,
        [
          kindName,
          id,
          Buffer.from(data),
          after?.org ?? null,
          after?.createdAt ?? null,
          after?.revision ?? null,
        ],
      );
      if (
        after !== undefined &&
        (!row.stamped ||
          row.list_index_revision !== after.revision ||
          before === undefined ||
          !sameListKeyRows(before, after))
      ) {
        await replaceListKeys(client, kindName, id, after);
      }
      return msg;
    });
  }

  async listResources(kind: ApiResourceKind): Promise<Uint8Array[]> {
    const result = await this.open().query(
      `SELECT data FROM resources WHERE kind = $1`,
      [apiResourceKindName(kind)],
    );
    return (result.rows as Array<{ data: Uint8Array }>).map((row) => row.data);
  }

  async queryResources<K extends string>(
    declaration: ListIndexDeclaration<K>,
    query: ListIndexQuery<K>,
  ): Promise<ListIndexRow[]> {
    return (await this.readListIndex(declaration, query, false)).rows;
  }

  async queryResourcesForSweep<K extends string>(
    declaration: ListIndexDeclaration<K>,
    query: ListIndexQuery<K>,
  ): Promise<ListIndexSweep> {
    return this.readListIndex(declaration, query, true);
  }

  /**
   * Both list reads: the proven rows through the index, every unproven row
   * judged from its bytes, and, for a sweep only, the kind's marked rows,
   * which no list reads. `undecodable` is complete only for a sweep.
   */
  private async readListIndex<K extends string>(
    declaration: ListIndexDeclaration<K>,
    query: ListIndexQuery<K>,
    sweep: boolean,
  ): Promise<ListIndexSweep> {
    this.listIndexes.require(declaration);
    assertListIndexLimit(query.limit);
    const kindName = apiResourceKindName(declaration.kind);

    // A key read is driven from the key table, ordered by that index's own
    // columns, so the plan is one index range whatever the planner's
    // statistics say (a freshly written table has none); several keys are
    // one such read each, merged below. Without a key the organization
    // index is the range. A creation window is two ranges of each, the
    // window and the stampless rows (list-index-read.ts, provenReads),
    // merged the same way. An empty key list matches no proven row, but
    // the unproven rows are still judged, so a sweep hears of a damaged
    // one.
    const provenRows: ListIndexRow[] = [];
    const reads = provenReads(kindName, declaration.revision, query);
    for (const read of reads) {
      const result = await this.open().query(read.sql, read.params);
      for (const row of result.rows as Array<{
        id: string;
        data: Uint8Array;
        created_at: string;
      }>) {
        provenRows.push({
          id: row.id,
          data: row.data,
          cursor: { createdAt: row.created_at, id: row.id },
        });
      }
    }

    const unproven = await this.open().query(UNPROVEN_ROWS_SQL, [
      kindName,
      declaration.revision,
    ]);
    const unprovenRows: ListIndexRow[] = [];
    const undecodable = new Set<string>();
    for (const row of oneRowPerId(
      unproven.rows as Array<{ id: string; data: Uint8Array }>,
    )) {
      const judged = await this.deriveAndRepair(declaration, row.id, row.data);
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
      // Read after the unproven rows were judged, so a row this read marked
      // is named either way; the set keeps it once.
      const factless = await this.open().query(FACTLESS_ROWS_SQL, [kindName]);
      for (const row of factless.rows as Array<{
        id: string;
        revision: number | null;
      }>) {
        if (row.revision === declaration.revision) {
          undecodable.add(row.id);
        }
      }
    }
    return {
      rows: mergeListIndexRows(provenRows, unprovenRows, query.limit),
      undecodable: [...undecodable].sort(),
    };
  }

  async deleteResource(
    kind: ApiResourceKind,
    id: string,
    change?: PermissionChange,
  ): Promise<boolean> {
    assertPermissionChangeKind(kind, change);
    const kindName = apiResourceKindName(kind);
    if (change === undefined) {
      const removed = await this.open().query(
        `DELETE FROM resources WHERE kind = $1 AND id = $2`,
        [kindName, id],
      );
      await this.open().query(
        `DELETE FROM resource_list_keys WHERE kind = $1 AND id = $2`,
        [kindName, id],
      );
      return (removed.rowCount ?? 0) > 0;
    }
    return this.withTransaction(async (client) => {
      await lockPermissionHistory(client, change.org);
      const removed = await client.query(
        `DELETE FROM resources WHERE kind = $1 AND id = $2 RETURNING data`,
        [kindName, id],
      );
      await client.query(
        `DELETE FROM resource_list_keys WHERE kind = $1 AND id = $2`,
        [kindName, id],
      );
      const row = removed.rows[0] as { data: Uint8Array } | undefined;
      if (row !== undefined) {
        await appendPermissionHistory(
          client,
          permissionHistoryEntryOf(change, "revoked", id, row.data),
        );
      }
      return row !== undefined;
    });
  }

  async writeResourceAppendingEvents<Desc extends DescMessage>(
    kind: ApiResourceKind,
    id: string,
    schema: Desc,
    write: ResourceEventWriter<Desc>,
    scope: SessionEventScope,
  ): Promise<ResourceEventWriteResult<Desc>> {
    const declaration = this.listIndexes.declarationOf(kind);
    const kindName = apiResourceKindName(kind);
    if (declaration === undefined) {
      throw new Error(`${kindName} is not list-indexed; it cannot write session events`);
    }
    const sessionId =
      scope.sessionId ??
      (await this.storedSessionOf(declaration, id, scope.sessionKey));

    return this.withTransaction(async (client) => {
      // The session first, then the row: the one lock order every writer
      // of a session's log takes (session-events.ts).
      if (sessionId !== "") {
        await lockSession(client, sessionId);
      }
      const result = await client.query(
        `SELECT data, list_indexed_at IS NOT DISTINCT FROM updated_at AS stamped, list_index_revision
         FROM resources WHERE kind = $1 AND id = $2 FOR UPDATE`,
        [kindName, id],
      );
      const stored = result.rows[0] as
        | { data: Uint8Array; stamped: boolean; list_index_revision: number | null }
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
        const latestState = await latestOfTypes(client, sessionId, scope.stateEventTypes);
        const othersWaiting =
          scope.waitingKey === undefined
            ? []
            : await this.othersHolding(client, declaration, id, scope.waitingKey, sessionId);
        const queued = scope.queued === true ? await queuedOf(client, sessionId) : [];
        context = {
          othersWorking: (await this.othersHolding(client, declaration, id, scope.workingKey, sessionId))
            .length,
          latestStateType: latestState?.type,
          latestState,
          runOfNewestType:
            scope.runOfNewestType === undefined
              ? undefined
              : await runOfNewestOfType(client, sessionId, scope.runOfNewestType),
          othersWaiting,
          gates:
            scope.waitingKey === undefined
              ? []
              : await openGatesOfRuns(client, sessionId, [...othersWaiting, id]),
          runEvents:
            scope.runEventTypes === undefined
              ? []
              : await eventsOfRun(client, sessionId, id, scope.runEventTypes),
          othersPaused:
            scope.pausedKey === undefined
              ? []
              : await this.othersHolding(client, declaration, id, scope.pausedKey, sessionId),
          queuedCount: scope.queued === true ? queued.length : await queuedCountOf(client, sessionId),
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
        await client.query(UPSERT_RESOURCE_SQL, [
          kindName,
          id,
          Buffer.from(toBinary(schema, row)),
          after.org,
          after.createdAt,
          after.revision,
        ]);
        if (
          stored === undefined ||
          !stored.stamped ||
          stored.list_index_revision !== after.revision ||
          before === undefined ||
          !sameListKeyRows(before, after)
        ) {
          await replaceListKeys(client, kindName, id, after);
        }
        if (outcome.takeQueued !== undefined && outcome.takeQueued.length > 0) {
          await takeQueued(client, sessionId, outcome.takeQueued);
        }
      } else {
        await client.query(`DELETE FROM resources WHERE kind = $1 AND id = $2`, [kindName, id]);
        await client.query(`DELETE FROM resource_list_keys WHERE kind = $1 AND id = $2`, [
          kindName,
          id,
        ]);
        if (sessionId !== "") {
          await client.query(
            `DELETE FROM session_events
             WHERE session_id = $1 AND run_id = $2 AND NOT (type = ANY($3::text[]))`,
            [sessionId, id, [...outcome.remove.keepEventTypes]],
          );
        }
      }
      const events =
        outcome.events.length === 0
          ? []
          : await insertSessionEvents(
              client,
              sessionId,
              org,
              dedupeSessionEventDrafts(sessionId, outcome.events),
              this.gates,
            );
      return { previous, row, events };
    });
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
    return this.withTransaction(async (client) => {
      await lockSession(client, sessionId);
      const outcome = write({
        working: await this.othersHolding(client, declaration, "", scope.workingKey, sessionId),
        waiting: await this.othersHolding(client, declaration, "", scope.waitingKey, sessionId),
        paused: await this.othersHolding(client, declaration, "", scope.pausedKey, sessionId),
        queued: await queuedOf(client, sessionId),
        latestState: await latestOfTypes(client, sessionId, scope.stateEventTypes),
      });
      let enqueued: SessionEventRecord | undefined;
      if (outcome.enqueue !== undefined) {
        [enqueued] = await insertSessionEvents(
          client,
          sessionId,
          org,
          dedupeSessionEventDrafts(sessionId, [outcome.enqueue.draft]),
          this.gates,
          { queued: true },
        );
        await client.query(
          `INSERT INTO session_queued_messages (session_id, event_id, org, sender, turn, lane) VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            sessionId,
            outcome.enqueue.draft.eventId,
            org,
            outcome.enqueue.entry.sender,
            Buffer.from(outcome.enqueue.entry.turn),
            Buffer.from(outcome.enqueue.entry.lane ?? new Uint8Array()),
          ],
        );
      }
      const dropped =
        outcome.drop === undefined || outcome.drop.length === 0
          ? []
          : (
              (
                await client.query(
                  `DELETE FROM session_queued_messages WHERE session_id = $1 AND event_id = ANY($2::text[])
                   RETURNING event_id`,
                  [sessionId, [...outcome.drop]],
                )
              ).rows as Array<{ event_id: string }>
            ).map((row) => row.event_id);
      const events =
        outcome.events === undefined || outcome.events.length === 0
          ? []
          : await insertSessionEvents(
              client,
              sessionId,
              org,
              dedupeSessionEventDrafts(sessionId, outcome.events),
              this.gates,
            );
      return { enqueued, dropped, events };
    });
  }

  /**
   * A stored row's session, read through its session key without decoding
   * the row when its facts are proven current; from its bytes when it is
   * unproven. Throws ResourceNotFoundError when the row is absent: a write
   * that names no session must find its row.
   */
  private async storedSessionOf(
    declaration: ListIndexDeclaration,
    id: string,
    sessionKey: string,
  ): Promise<string> {
    const kindName = apiResourceKindName(declaration.kind);
    const unproven = await this.open().query(
      `SELECT data FROM (${UNPROVEN_ROWS_SQL}) unproven WHERE id = $3 LIMIT 1`,
      [kindName, declaration.revision, id],
    );
    const own = unproven.rows[0] as { data: Uint8Array } | undefined;
    if (own !== undefined) {
      // A row that does not decode reads as in no session; the write then
      // fails decoding it, before anything is written.
      const facts = factsOfBytes(declaration, own.data);
      return facts === undefined ? "" : keyValue(facts, sessionKey);
    }
    const result = await this.open().query(
      `SELECT k.value FROM resources r
       LEFT JOIN resource_list_keys k ON k.kind = r.kind AND k.id = r.id AND k.key = $3
       WHERE r.kind = $1 AND r.id = $2`,
      [kindName, id, sessionKey],
    );
    const row = result.rows[0] as { value: string | null } | undefined;
    if (row === undefined) {
      throw new ResourceNotFoundError(`${kindName}/${id}`);
    }
    return row.value ?? "";
  }

  /**
   * The rows other than `id` that hold `key` valued `sessionId`: the proven
   * rows from the key table alone (no row is read), and every unproven row
   * of the kind evaluated from its bytes in place of its key rows, which
   * may be stale (none in steady state; the reconciliation at open derives
   * them).
   */
  private async othersHolding(
    client: PoolClient,
    declaration: ListIndexDeclaration,
    id: string,
    key: string,
    sessionId: string,
  ): Promise<string[]> {
    const kindName = apiResourceKindName(declaration.kind);
    const keyed = await client.query(
      `SELECT id FROM resource_list_keys WHERE kind = $1 AND key = $2 AND value = $3 AND id <> $4`,
      [kindName, key, sessionId, id],
    );
    const unproven = oneRowPerId(
      (await client.query(UNPROVEN_ROWS_SQL, [kindName, declaration.revision])).rows as Array<{
        id: string;
        data: Uint8Array;
      }>,
    );
    const unprovenIds = new Set(unproven.map((row) => row.id));
    const holding = (keyed.rows as Array<{ id: string }>)
      .map((row) => row.id)
      .filter((rowId) => !unprovenIds.has(rowId));
    for (const row of unproven) {
      const facts = row.id === id ? undefined : factsOfBytes(declaration, row.data);
      if (facts !== undefined && keyValue(facts, key) === sessionId) {
        holding.push(row.id);
      }
    }
    return holding.sort();
  }

  /**
   * Derives the gates of every session event stamped with another revision
   * than the declaration's (session-events.ts, "Gates"), in batches by
   * (session, seq): the events of a gate type from their bytes, every other
   * event by its stamp alone. A store opened without a declaration derives
   * nothing.
   */
  private async reconcileSessionEventGates(): Promise<void> {
    const gates = this.gates;
    if (gates === undefined) {
      return;
    }
    let derived = 0;
    for (let afterSession = "", afterSeq = 0; ; ) {
      const batch = (
        await this.open().query(
          `SELECT session_id, seq, type, data FROM (
             SELECT session_id, seq, type, data FROM session_events WHERE gate_revision < $1
             UNION ALL
             SELECT session_id, seq, type, data FROM session_events WHERE gate_revision > $1
           ) stale
           WHERE type = ANY($2::text[]) AND (session_id, seq) > ($3, $4)
           ORDER BY session_id, seq LIMIT $5`,
          [gates.revision, [...gates.types], afterSession, afterSeq, RECONCILE_BATCH],
        )
      ).rows as Array<{ session_id: string; seq: string; type: string; data: Uint8Array }>;
      for (const row of batch) {
        const derivedGates = gatesOfDraft(gates, row);
        await this.open().query(
          `UPDATE session_events SET opens_gate = $3, closes_gate = $4, gate_revision = $5
           WHERE session_id = $1 AND seq = $2`,
          [row.session_id, row.seq, derivedGates.opens, derivedGates.closes, gates.revision],
        );
        derived += 1;
        afterSession = row.session_id;
        afterSeq = Number(row.seq);
      }
      if (batch.length < RECONCILE_BATCH) {
        break;
      }
    }
    await this.open().query(
      `UPDATE session_events SET opens_gate = '', closes_gate = '', gate_revision = $1
       WHERE (gate_revision < $1 OR gate_revision > $1) AND NOT (type = ANY($2::text[]))`,
      [gates.revision, [...gates.types]],
    );
    if (derived > 0) {
      this.logger.info("session event gates derived", { events: derived });
    }
  }

  async findByField<Desc extends DescMessage>(
    kind: ApiResourceKind,
    fieldPath: string,
    value: string,
    schema: Desc,
  ): Promise<MessageShape<Desc>> {
    const kindName = apiResourceKindName(kind);
    const rows = await this.listResources(kind);
    const match = scanForFieldMatch(rows, schema, fieldPath, value);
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
    const rows = await this.listResources(kind);
    return filterRowsByField(rows, schema, fieldPath, value);
  }

  async findAllByLabel<Desc extends DescMessage>(
    kind: ApiResourceKind,
    labelKey: string,
    labelValue: string,
    schema: Desc,
  ): Promise<Uint8Array[]> {
    const rows = await this.listResources(kind);
    return filterRowsByLabel(rows, schema, labelKey, labelValue);
  }

  async findResourcesRawOrderedAfter(
    kind: ApiResourceKind,
    afterIdExclusive: string,
    limit: number,
  ): Promise<RawResourceDocument[]> {
    if (limit <= 0) {
      throw new Error(`limit must be positive, got ${limit}`);
    }
    // Keyset pagination over the (kind, id) primary key — stable under
    // concurrent writes (the interface's maintenance-surface contract).
    const result = await this.open().query(
      `SELECT id, data FROM resources WHERE kind = $1 AND id > $2 ORDER BY id LIMIT $3`,
      [apiResourceKindName(kind), afterIdExclusive, limit],
    );
    return result.rows as Array<{ id: string; data: Uint8Array }>;
  }

  async replaceResourceDataIfUnchanged(
    kind: ApiResourceKind,
    id: string,
    expectedData: Uint8Array,
    newData: Uint8Array,
  ): Promise<boolean> {
    // BYTEA equality in the WHERE clause makes the compare-and-swap one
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
    const swap = async (client: Pool | PoolClient): Promise<boolean> => {
      const result = await client.query(
        `UPDATE resources SET data = $1, updated_at = now(),
           list_org = $5, list_created_at = $6, list_index_revision = $7,
           list_indexed_at = CASE WHEN $8::boolean THEN now() ELSE NULL END
         WHERE kind = $2 AND id = $3 AND data = $4`,
        [
          Buffer.from(newData),
          kindName,
          id,
          Buffer.from(expectedData),
          facts?.org ?? null,
          facts?.createdAt ?? null,
          facts?.revision ?? null,
          declaration === undefined || facts !== undefined,
        ],
      );
      return result.rowCount === 1;
    };
    if (facts === undefined) {
      return swap(this.open());
    }
    return this.withTransaction(async (client) => {
      const swapped = await swap(client);
      if (swapped) {
        await replaceListKeys(client, kindName, id, facts);
      }
      return swapped;
    });
  }

  async deleteResourcesByKind(kind: ApiResourceKind): Promise<number> {
    const kindName = apiResourceKindName(kind);
    const result = await this.open().query(
      `DELETE FROM resources WHERE kind = $1`,
      [kindName],
    );
    await this.open().query(`DELETE FROM resource_list_keys WHERE kind = $1`, [
      kindName,
    ]);
    return result.rowCount ?? 0;
  }

  // ---------------------------------------------------------------------------
  // The list index's repair (list-index.ts)
  // ---------------------------------------------------------------------------

  /**
   * An unproven row judged from its bytes and the judgement written back
   * (recordJudgement). Logs nothing about bytes that do not decode: the
   * caller does, once per row a read marks and once per kind at open.
   */
  private async deriveAndRepair(
    declaration: ListIndexDeclaration,
    id: string,
    data: Uint8Array,
  ): Promise<RowJudgement> {
    const facts = factsOfBytes(declaration, data);
    const recorded = await this.recordJudgement(declaration, id, data, facts);
    return facts === undefined
      ? { decoded: false, marked: recorded }
      : { decoded: true, facts };
  }

  /**
   * Writes a row's judgement while its bytes are still the ones judged —
   * the compare-and-set on `data` means a newer write is never
   * overwritten, and two replicas judging one row write the same thing.
   * Facts repair the row; no facts (bytes that do not decode) mark it
   * proven factless under the declaration's revision (list-index.ts):
   * NULL facts, no key rows, stamped like a repair, so no unproven arm and
   * no proven read finds it again (stigmer/stigmer#3152). True when the
   * write landed.
   */
  private async recordJudgement(
    declaration: ListIndexDeclaration,
    id: string,
    data: Uint8Array,
    facts: ListIndexFacts | undefined,
  ): Promise<boolean> {
    const kindName = apiResourceKindName(declaration.kind);
    let landed = false;
    try {
      await this.withTransaction(async (client) => {
        const result = await client.query(
          `UPDATE resources SET list_org = $4, list_created_at = $5,
             list_index_revision = $6, list_indexed_at = updated_at
           WHERE kind = $1 AND id = $2 AND data = $3`,
          [
            kindName,
            id,
            Buffer.from(data),
            facts?.org ?? null,
            facts?.createdAt ?? null,
            declaration.revision,
          ],
        );
        if (result.rowCount !== 1) {
          return;
        }
        if (facts === undefined) {
          await client.query(
            `DELETE FROM resource_list_keys WHERE kind = $1 AND id = $2`,
            [kindName, id],
          );
        } else {
          await replaceListKeys(client, kindName, id, facts);
        }
        landed = true;
      });
    } catch (error) {
      // The judgement is right whether or not it was written back; a
      // failed write only leaves the row for the next read to judge.
      landed = false;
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
    }
    return landed;
  }

  /**
   * Re-judges every row of each declared kind marked as not decoding (a
   * newer binary may read what an older one marked, or the bytes were
   * repaired outside the store), derives every unproven row, both in
   * id-keyed batches, and stamps every other kind's unstamped rows (they
   * carry no facts), so the unproven set is empty when the server starts
   * serving. Reads stay exact without it; it keeps them cheap. The rows
   * that still do not decode are logged once per kind. Answers whether it
   * wrote any row's list facts or stamp, so the statistics step refreshes
   * what changed under the planner.
   */
  private async reconcileListIndexes(): Promise<boolean> {
    const declarations = this.listIndexes.declarations();
    let reconciled = false;
    for (const declaration of declarations) {
      const kindName = apiResourceKindName(declaration.kind);
      const undecodable: string[] = [];
      let derived = 0;
      for (let after = ""; ; ) {
        const batch = await this.open().query(FACTLESS_ROWS_BATCH_SQL, [
          kindName,
          after,
          RECONCILE_BATCH,
        ]);
        const rows = batch.rows as Array<{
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
            await this.recordJudgement(declaration, row.id, row.data, facts);
            derived += 1;
          }
        }
        if (rows.length < RECONCILE_BATCH) {
          break;
        }
      }
      let after = "";
      for (;;) {
        const batch = await this.open().query(
          `SELECT id, data FROM (${UNPROVEN_ROWS_SQL}) unproven WHERE id > $3
           ORDER BY id LIMIT $4`,
          [kindName, declaration.revision, after, RECONCILE_BATCH],
        );
        // Duplicates from overlapping arms sit side by side in id order and
        // the next batch starts after the last id, so none is repaired twice
        // across batches and the count still ends the loop.
        const rows = batch.rows as Array<{ id: string; data: Uint8Array }>;
        for (const row of oneRowPerId(rows)) {
          const judged = await this.deriveAndRepair(
            declaration,
            row.id,
            row.data,
          );
          if (judged.decoded) {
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
        reconciled = true;
      }
    }
    const stamped = await this.open().query(
      `UPDATE resources SET list_indexed_at = updated_at
       WHERE list_indexed_at IS DISTINCT FROM updated_at AND NOT (kind = ANY($1::text[]))`,
      [declarations.map((d) => apiResourceKindName(d.kind))],
    );
    return reconciled || (stamped.rowCount ?? 0) > 0;
  }

  /**
   * Gives the planner what the list reads plan from before the first one
   * plans. Postgres has no index hints: a list read is one range of its
   * index only when the planner's statistics say a page is near (the
   * store README, the list index). Without them it guesses few rows match
   * and sorts the kind instead. Autovacuum gathers them only once a tenth
   * of a table has changed, which on a large, stable table can be days, so
   * a restored database, the first open after schema v2 added the stamp
   * statistic, and one whose list facts this open just wrote are each
   * analyzed here, the tables that need it in one statement, with one line
   * saying why. A table that has its statistics costs one catalogue read.
   * An empty table never keeps any, so a new database asks again at every
   * open and analyzes nothing of size.
   *
   * Only a table this role owns is analyzed: Postgres skips any other
   * with a warning, and hides the stamp statistic from a role that does
   * not own the table, so a non-owner would ask, be refused and warn at
   * every open. For a table it does not own and that has no statistics at
   * all, the store says so once per open, for its operator to analyze.
   */
  private async gatherListStatistics(listFactsWritten: boolean): Promise<void> {
    const result = await this.open().query(LIST_STATISTICS_SQL, [
      LIST_STAMP_STATISTIC,
    ]);
    const tables = result.rows as Array<{
      name: string;
      owned: boolean;
      has_columns: boolean;
      has_stamp: boolean;
    }>;
    const reasons: Record<string, string> = {};
    for (const table of tables) {
      if (!table.owned) {
        if (!table.has_columns) {
          this.logger.warn(LIST_STATISTICS_MISSING_MESSAGE, {
            table: table.name,
          });
        }
        continue;
      }
      const why: string[] = [];
      if (!table.has_columns) {
        why.push("no column statistics");
      }
      if (table.name === "resources" && !table.has_stamp) {
        why.push("the stamp statistic holds none");
      }
      if (listFactsWritten) {
        why.push("list facts were written at open");
      }
      if (why.length > 0) {
        reasons[table.name] = why.join("; ");
      }
    }
    const analyzed = LIST_TABLES.filter((name) => name in reasons);
    if (analyzed.length === 0) {
      return;
    }
    await this.open().query(`ANALYZE ${analyzed.join(", ")}`);
    this.logger.info(LIST_STATISTICS_GATHERED_MESSAGE, reasons);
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
    const data = toBinary(schema, msg);
    await this.open().query(
      `INSERT INTO resource_audit (kind, resource_id, data, version_hash, tag, archived_at)
       VALUES ($1, $2, $3, $4, $5, now())`,
      [
        apiResourceKindName(kind),
        resourceId,
        Buffer.from(data),
        versionHash,
        tag,
      ],
    );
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
    const result = await this.open().query(
      `DELETE FROM resource_audit WHERE kind = $1 AND resource_id = $2`,
      [apiResourceKindName(kind), resourceId],
    );
    return result.rowCount ?? 0;
  }

  async countAuditEntries(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<number> {
    const result = await this.open().query(
      `SELECT COUNT(*) AS count FROM resource_audit WHERE kind = $1 AND resource_id = $2`,
      [apiResourceKindName(kind), resourceId],
    );
    return Number((result.rows[0] as { count: string | number }).count);
  }

  async getLatestAuditHash(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<string> {
    const kindName = apiResourceKindName(kind);
    // id DESC breaks archived_at ties from sub-timestamp inserts — the
    // same recency contract as sqlite's rowid tie-break.
    const result = await this.open().query(
      `SELECT version_hash FROM resource_audit
       WHERE kind = $1 AND resource_id = $2
       ORDER BY archived_at DESC, id DESC
       LIMIT 1`,
      [kindName, resourceId],
    );
    const row = result.rows[0] as { version_hash: string | null } | undefined;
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
    const kindName = apiResourceKindName(kind);

    // Single transaction: clear the prior holder, assign the target. A
    // missing target rolls back, leaving the prior holder untouched — the
    // #341 head-repoint contract.
    await this.withTransaction(async (client) => {
      await client.query(
        `UPDATE resource_audit SET tag = ''
         WHERE kind = $1 AND resource_id = $2 AND tag = $3`,
        [kindName, resourceId, tag],
      );

      const result = await client.query(
        `UPDATE resource_audit SET tag = $1
         WHERE kind = $2 AND resource_id = $3 AND version_hash = $4`,
        [tag, kindName, resourceId, versionHash],
      );

      if ((result.rowCount ?? 0) === 0) {
        throw new AuditNotFoundError(
          `${kindName}/${resourceId} (hash=${versionHash})`,
        );
      }
    });
  }

  async listPermissionHistory(
    org: string,
    page: PermissionHistoryPage,
  ): Promise<PermissionHistoryRecord[]> {
    const { ascending, bound, limit } = permissionHistoryBounds(page);
    const comparison = ascending ? ">" : "<";
    const result = await this.open().query(
      `SELECT ${PERMISSION_HISTORY_COLUMNS} FROM grant_history
       WHERE org = $1 AND ($2::bigint IS NULL OR sequence ${comparison} $2::bigint)
       ORDER BY sequence ${ascending ? "ASC" : "DESC"}
       LIMIT $3`,
      [org, bound === undefined ? null : bound.toString(), limit],
    );
    return (result.rows as Array<Record<string, unknown>>).map(permissionHistoryRecordOf);
  }

  async prunePermissionHistory(before: Date, limit: number): Promise<number> {
    const { cutoff, limit: batch } = permissionHistoryPruneBounds(before, limit);
    // No lock: an entry still being written is stamped after the cutoff, so
    // it is never a candidate. The order matches the index, and the
    // (org, sequence) tie-break keeps two entries sharing a millisecond in
    // number order across a batch boundary.
    const result = await this.open().query(
      `DELETE FROM grant_history
       WHERE (org, sequence) IN (
         SELECT org, sequence FROM grant_history
         WHERE occurred_at < $1
         ORDER BY occurred_at, org, sequence
         LIMIT $2
       )`,
      [cutoff, batch],
    );
    return result.rowCount ?? 0;
  }

  async permissionHistoryHead(org: string): Promise<bigint> {
    const result = await this.open().query(
      `SELECT last_sequence FROM grant_history_heads WHERE org = $1`,
      [org],
    );
    const head = result.rows[0] as { last_sequence: string } | undefined;
    return head === undefined ? 0n : BigInt(head.last_sequence);
  }

  async listAuditRecords(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<AuditRecord[]> {
    const result = await this.open().query(
      `SELECT id, data, version_hash, tag FROM resource_audit
       WHERE kind = $1 AND resource_id = $2
       ORDER BY archived_at DESC, id DESC`,
      [apiResourceKindName(kind), resourceId],
    );
    return (result.rows as PostgresAuditRow[]).map(auditRecordOf);
  }

  async listAuditRecordsPage(
    kind: ApiResourceKind,
    resourceId: string,
    after: string | undefined,
    limit: number,
  ): Promise<AuditRecord[]> {
    const params: unknown[] = [apiResourceKindName(kind), resourceId, limit];
    // The cursor row's own (archived_at, id) bounds the page, so the
    // instant never travels as text; a row-value comparison matches the
    // ORDER BY's descending pair exactly.
    let afterClause = "";
    if (after !== undefined) {
      params.push(after);
      afterClause = `AND (archived_at, id) < (
         SELECT archived_at, id FROM resource_audit
         WHERE kind = $1 AND resource_id = $2 AND id = $4::bigint)`;
    }
    const result = await this.open().query(
      `SELECT id, data, version_hash, tag FROM resource_audit
       WHERE kind = $1 AND resource_id = $2 ${afterClause}
       ORDER BY archived_at DESC, id DESC
       LIMIT $3`,
      params,
    );
    return (result.rows as PostgresAuditRow[]).map(auditRecordOf);
  }

  async countAuditRecordsThrough(
    kind: ApiResourceKind,
    resourceId: string,
    through: string,
  ): Promise<number> {
    // The same row-value comparison as the page's bound, inclusive; a
    // cursor naming no row compares to NULL and counts nothing.
    const result = await this.open().query(
      `SELECT count(*)::int AS n FROM resource_audit
       WHERE kind = $1 AND resource_id = $2 AND (archived_at, id) <= (
         SELECT archived_at, id FROM resource_audit
         WHERE kind = $1 AND resource_id = $2 AND id = $3::bigint)`,
      [apiResourceKindName(kind), resourceId, through],
    );
    return (result.rows as { n: number }[])[0]?.n ?? 0;
  }

  async getAuditRecordByHash(
    kind: ApiResourceKind,
    resourceId: string,
    versionHash: string,
  ): Promise<AuditRecord> {
    const kindName = apiResourceKindName(kind);
    // Duplicates for one hash are legal — newest wins.
    const result = await this.open().query(
      `SELECT id, data, version_hash, tag FROM resource_audit
       WHERE kind = $1 AND resource_id = $2 AND version_hash = $3
       ORDER BY archived_at DESC, id DESC
       LIMIT 1`,
      [kindName, resourceId, versionHash],
    );
    const row = result.rows[0] as PostgresAuditRow | undefined;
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
    const kindName = apiResourceKindName(kind);
    const result = await this.open().query(
      `SELECT id, data, version_hash, tag FROM resource_audit
       WHERE kind = $1 AND resource_id = $2 AND tag = $3
       ORDER BY archived_at DESC, id DESC
       LIMIT 1`,
      [kindName, resourceId, tag],
    );
    const row = result.rows[0] as PostgresAuditRow | undefined;
    if (row === undefined) {
      throw new AuditNotFoundError(`${kindName}/${resourceId} (tag=${tag})`);
    }
    return auditRecordOf(row);
  }

  // ---------------------------------------------------------------------------
  // Routine fires (fire ledger)
  // ---------------------------------------------------------------------------

  async upsertRoutineFire(record: RoutineFireRecord): Promise<void> {
    // Default recorded_at is RFC-3339 whole seconds —
    // the ledger's house convention for lexicographic comparison.
    const recordedAt =
      record.recordedAt !== "" ? record.recordedAt : rfc3339Seconds(new Date());
    const firedBy = encodeFiredBy(record.firedBy);

    // The ON CONFLICT WHERE guard is the terminal-immutability contract:
    // rows with a completed_at never get downgraded by a replayed write.
    await this.open().query(
      `INSERT INTO routine_fires
        (routine_id, fire_id, org, nominal_fire_time, origin, outcome, reason, run_id, fired_by, recorded_at, completed_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      ON CONFLICT (routine_id, fire_id) DO UPDATE SET
        outcome = excluded.outcome,
        reason = excluded.reason,
        run_id = excluded.run_id,
        completed_at = excluded.completed_at
      WHERE routine_fires.completed_at = ''`,
      [
        record.routineId,
        record.fireId,
        record.org,
        record.nominalFireTime,
        record.origin,
        record.outcome,
        record.reason,
        record.runId,
        firedBy === null ? null : Buffer.from(firedBy),
        recordedAt,
        record.completedAt,
      ],
    );
  }

  async markLatestRoutineFireTerminal(
    routineId: string,
    origin: string,
    outcome: string,
    reason: string,
    completedAt: string,
  ): Promise<void> {
    await this.open().query(
      `UPDATE routine_fires SET outcome = $1, reason = $2, completed_at = $3
       WHERE routine_id = $4 AND origin = $5 AND completed_at = ''
       AND nominal_fire_time = (
         SELECT MAX(nominal_fire_time) FROM routine_fires
         WHERE routine_id = $4 AND origin = $5 AND completed_at = ''
       )`,
      [outcome, reason, completedAt, routineId, origin],
    );
  }

  async listRoutineFires(
    routineId: string,
    after: RoutineFireCursor | undefined,
    limit: number,
  ): Promise<RoutineFireRecord[]> {
    // Newest first by nominal time, ties by fire id: COLLATE "C" compares
    // as bytes, so this driver and sqlite (BINARY) agree, and the cursor's
    // row comparison continues exactly where the previous read stopped.
    const result = await this.open().query(
      `SELECT routine_id, fire_id, org, nominal_fire_time, origin, outcome, reason, run_id, fired_by, recorded_at, completed_at
       FROM routine_fires
       WHERE routine_id = $1
         AND ($2::text IS NULL
              OR (nominal_fire_time COLLATE "C", fire_id COLLATE "C") < ($2::text COLLATE "C", $3::text COLLATE "C"))
       ORDER BY nominal_fire_time COLLATE "C" DESC, fire_id COLLATE "C" DESC
       LIMIT $4`,
      [routineId, after?.nominalFireTime ?? null, after?.fireId ?? "", limit],
    );

    return (
      result.rows as Array<{
        routine_id: string;
        fire_id: string;
        org: string;
        nominal_fire_time: string;
        origin: string;
        outcome: string;
        reason: string;
        run_id: string;
        fired_by: Buffer | null;
        recorded_at: string;
        completed_at: string;
      }>
    ).map((row) => ({
      routineId: row.routine_id,
      fireId: row.fire_id,
      org: row.org,
      nominalFireTime: row.nominal_fire_time,
      origin: row.origin,
      outcome: row.outcome,
      reason: row.reason,
      runId: row.run_id,
      firedBy: decodeFiredBy(row.fired_by === null ? null : new Uint8Array(row.fired_by)),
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
    const result = await this.open().query<{ fired: string }>(
      `SELECT COUNT(*) AS fired FROM routine_fires
        WHERE routine_id = $1 AND origin = $2 AND recorded_at >= $3`,
      [routineId, origin, recordedSince],
    );
    return Number(result.rows[0]?.fired ?? 0);
  }

  async deleteRoutineFiresByRoutine(routineId: string): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM routine_fires WHERE routine_id = $1`,
      [routineId],
    );
    return result.rowCount ?? 0;
  }

  async deleteRoutineFiresByOrg(org: string): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM routine_fires WHERE org = $1`,
      [org],
    );
    return result.rowCount ?? 0;
  }

  async pruneRoutineFires(recordedBefore: string): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM routine_fires WHERE recorded_at < $1`,
      [recordedBefore],
    );
    return result.rowCount ?? 0;
  }


  // ---------------------------------------------------------------------------
  // Search index (tsvector/tsquery — the search contract's Postgres rendering)
  // ---------------------------------------------------------------------------

  async upsertSearchIndex(
    kind: ApiResourceKind,
    resourceId: string,
    entry: SearchIndexEntry,
  ): Promise<void> {
    const kindName = apiResourceKindName(kind);

    // DELETE + INSERT in one transaction, not ON CONFLICT DO UPDATE: a
    // re-upserted row must take a fresh `seq`, keeping the list-mode
    // tie-break "newest write last-wins" — the same recency semantics the
    // sqlite driver gets from FTS5's delete+insert rowid.
    await this.withTransaction(async (client) => {
      await client.query(
        `DELETE FROM search_index WHERE kind = $1 AND resource_id = $2`,
        [kindName, resourceId],
      );
      await client.query(
        `INSERT INTO search_index (kind, resource_id, name, description, tags, org, visibility, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          kindName,
          resourceId,
          entry.name,
          entry.description,
          entry.tags,
          entry.org,
          entry.visibility,
          entry.createdAt,
        ],
      );
    });
  }

  async deleteSearchIndex(
    kind: ApiResourceKind,
    resourceId: string,
  ): Promise<void> {
    await this.open().query(
      `DELETE FROM search_index WHERE kind = $1 AND resource_id = $2`,
      [apiResourceKindName(kind), resourceId],
    );
  }

  async deleteSearchIndexByOrg(org: string): Promise<number> {
    if (org === "") {
      return 0;
    }
    const result = await this.open().query(
      `DELETE FROM search_index WHERE org = $1`,
      [org],
    );
    return result.rowCount ?? 0;
  }

  async querySearchIndex(
    query: SearchIndexQuery,
  ): Promise<SearchIndexQueryResult> {
    // Search mode is "terms present", even when they sanitize to an empty
    // tsquery expression — to_tsquery's rejection of that expression is
    // the preserved behavior for such queries (see tsquery.ts; the FTS5
    // driver fails the same way on an empty MATCH).
    const searchMode = query.terms !== undefined;

    const args: unknown[] = [];
    const push = (value: unknown): string => {
      args.push(value);
      return `$${args.length}`;
    };

    let matchClause = "";
    if (query.terms !== undefined) {
      const param = push(renderTsQueryExpression(query.terms));
      matchClause = `search @@ to_tsquery('${TEXT_SEARCH_CONFIG}', ${param}) AND `;
    }

    // `::text[]` is load-bearing: node-pg serializes a JS array as a
    // Postgres array literal, but ANY() without the cast can fail to
    // infer the element type ("op ANY/ALL (array) requires array on
    // right side").
    const kindParam = `${push(query.kinds as string[])}::text[]`;

    // The scope-filter fragments — same composition as the sqlite driver:
    // the org filter, strict (visibility never widens or narrows the
    // scope), then the authorized-id allowlist.
    const scopeClauses: string[] = [];
    if (query.orgFilter !== "") {
      const orgParam = push(query.orgFilter);
      scopeClauses.push(`AND org = ${orgParam}`);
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
          kindClauses.push(`kind = ${push(kind)}`);
        } else if (ids.size > 0) {
          const idsParam = `${push([...ids])}::text[]`;
          kindClauses.push(
            `(kind = ${push(kind)} AND resource_id = ANY(${idsParam}))`,
          );
        }
      }
      scopeClauses.push(
        kindClauses.length === 0
          ? `AND FALSE`
          : `AND (${kindClauses.join(" OR ")})`,
      );
    }
    const scopeSql = scopeClauses.join("\n        ");

    // Statement 1 — full counts per kind (zero-count kinds never appear:
    // the counts come from GROUP BY over matches).
    const countResult = await this.open().query(
      `SELECT kind, COUNT(*) AS cnt
       FROM search_index
       WHERE ${matchClause}kind = ANY(${kindParam})
       ${scopeSql}
       GROUP BY kind`,
      args,
    );

    const countsByKind: Record<string, number> = {};
    let totalCount = 0;
    for (const row of countResult.rows as Array<{
      kind: string;
      cnt: string | number;
    }>) {
      const cnt = Number(row.cnt);
      countsByKind[row.kind] = cnt;
      totalCount += cnt;
    }

    // Count short-circuit before the page statement (the sqlite driver's
    // twin).
    if (totalCount === 0) {
      return { countsByKind: {}, totalCount: 0, hits: [] };
    }

    // Statement 2 — the ranked page. Search mode: ts_rank over the
    // weighted document, higher = better, with explicit (kind,
    // resource_id) tie-breaks for the within-driver determinism the search
    // contract requires. List mode: score pinned exactly 1.0, newest first with the
    // seq tie-break (created_at is whole seconds — see migrations.ts).
    const limitParam = push(query.limit);
    const offsetParam = push(query.offset);
    const pageSql = searchMode
      ? `SELECT kind, resource_id, ts_rank(search, to_tsquery('${TEXT_SEARCH_CONFIG}', $1)) AS rank
         FROM search_index
         WHERE search @@ to_tsquery('${TEXT_SEARCH_CONFIG}', $1) AND kind = ANY(${kindParam})
         ${scopeSql}
         ORDER BY rank DESC, kind ASC, resource_id ASC
         LIMIT ${limitParam} OFFSET ${offsetParam}`
      : `SELECT kind, resource_id, 1.0 AS rank
         FROM search_index
         WHERE kind = ANY(${kindParam})
         ${scopeSql}
         ORDER BY created_at DESC, seq DESC
         LIMIT ${limitParam} OFFSET ${offsetParam}`;

    const pageResult = await this.open().query(pageSql, args);

    // The interface promises wire-ready scores: normalize ts_rank here;
    // list mode's score is pinned exactly 1.0 (the driver returns the
    // wire score).
    const hits: SearchIndexHit[] = (
      pageResult.rows as Array<{
        kind: string;
        resource_id: string;
        rank: string | number;
      }>
    ).map((row) => ({
      kind: row.kind,
      resourceId: row.resource_id,
      score: searchMode ? normalizeTsRankScore(Number(row.rank)) : 1.0,
    }));

    return { countsByKind, totalCount, hits };
  }

  async clearSearchIndex(): Promise<void> {
    await this.open().query(`DELETE FROM search_index`);
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  async close(): Promise<void> {
    if (this.pool === undefined) {
      return; // already closed
    }
    const pool = this.pool;
    this.pool = undefined;
    await pool.end();
  }

  /**
   * The connection pool's state (pool.ts, `PoolStats`), for the
   * composition root's pool gauges; zeros once the store is closed.
   */
  poolStats(): PoolStats {
    if (this.pool === undefined) {
      return { max: 0, total: 0, idle: 0, waiting: 0, checkoutFailures: 0 };
    }
    return this.pool.stats();
  }

  /** Live pool or the contract's "store is closed" error (both drivers). */
  private open(): BoundedPool {
    if (this.pool === undefined) {
      throw new Error("store is closed");
    }
    return this.pool;
  }

  /**
   * BEGIN/COMMIT/ROLLBACK on one checked-out client — pg pools route each
   * query to any idle connection, so multi-statement transactions must pin
   * one. The rollback error (connection already broken) never masks the
   * original failure.
   */
  private async withTransaction<T>(
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.open().connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        this.logger.warn("postgres transaction rollback failed", {
          error: String(rollbackError),
        });
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

// =============================================================================
// Bootstrap state
// =============================================================================

class PostgresBootstrapStateStore implements BootstrapStateStore {
  constructor(private readonly open: () => Pool) {}

  async get(key: string): Promise<string> {
    const result = await this.open().query(
      `SELECT value FROM bootstrap_state WHERE key = $1`,
      [key],
    );
    const row = result.rows[0] as { value: string } | undefined;
    // Missing key → "" and NOT an error — the cross-driver contract.
    return row?.value ?? "";
  }

  async set(key: string, value: string): Promise<void> {
    await this.open().query(
      `INSERT INTO bootstrap_state (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`,
      [key, value],
    );
  }

  async claim(key: string, value: string): Promise<string> {
    // The insert either writes the row or yields to the one already there
    // (a concurrent insert waits on the unique index and then does nothing);
    // the read then sees whichever value won.
    await this.open().query(
      `INSERT INTO bootstrap_state (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO NOTHING`,
      [key, value],
    );
    const result = await this.open().query(
      `SELECT value FROM bootstrap_state WHERE key = $1`,
      [key],
    );
    const row = result.rows[0] as { value: string } | undefined;
    // "" only when a delete ran between the two statements; the caller
    // treats it as no value, as `get` does.
    return row?.value ?? "";
  }

  async getAll(): Promise<Map<string, string>> {
    const result = await this.open().query(
      `SELECT key, value FROM bootstrap_state`,
    );
    return new Map(
      (result.rows as Array<{ key: string; value: string }>).map((row) => [
        row.key,
        row.value,
      ]),
    );
  }

  async delete(key: string): Promise<void> {
    await this.open().query(`DELETE FROM bootstrap_state WHERE key = $1`, [
      key,
    ]);
  }

  async clear(): Promise<void> {
    await this.open().query(`DELETE FROM bootstrap_state`);
  }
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
 * The name store. A write that may meet an expired previous name removes it
 * first, in the same transaction as the write that takes the name, so
 * expiry needs no sweep. Each multi-statement write pins one client: pg
 * pools route each query to any idle connection.
 */
class PostgresResourceNameStore implements ResourceNameStore {
  constructor(private readonly open: () => Pool) {}

  async resolve(
    key: ResourceNameKey,
    now: string,
  ): Promise<ResourceNameEntry | undefined> {
    const result = await this.open().query<ResourceNameRow>(
      `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
       WHERE kind = $1 AND org = $2 AND name = $3
         AND (expires_at = '' OR expires_at > $4)`,
      [key.kind, key.org, key.name, now],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : resourceNameEntryOf(row);
  }

  async current(
    kind: string,
    org: string,
    id: string,
  ): Promise<ResourceNameEntry | undefined> {
    const result = await this.open().query<ResourceNameRow>(
      `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
       WHERE kind = $1 AND org = $2 AND id = $3 AND state = 'current'`,
      [kind, org, id],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : resourceNameEntryOf(row);
  }

  async currentMany(
    holders: ReadonlyArray<ResourceNameHolder>,
  ): Promise<ReadonlyArray<ResourceNameEntry>> {
    if (holders.length === 0) {
      return [];
    }
    const result = await this.open().query<ResourceNameRow>(
      `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
       WHERE state = 'current'
         AND (kind, org, id) IN (
           SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
         )`,
      [
        holders.map((h) => h.kind),
        holders.map((h) => h.org),
        holders.map((h) => h.id),
      ],
    );
    return result.rows.map(resourceNameEntryOf);
  }

  async claim(
    key: ResourceNameKey,
    id: string,
    now: string,
  ): Promise<ResourceNameClaim> {
    return this.transaction(async (client) => {
      await removeExpired(client, key, now);
      // ON CONFLICT DO NOTHING: the primary key picks the one winner of
      // concurrent claims, with no error-text sniffing.
      const inserted = await client.query(
        `INSERT INTO resource_names (kind, org, name, id, state, claimed_at)
         VALUES ($1, $2, $3, $4, 'current', $5)
         ON CONFLICT (kind, org, name) DO NOTHING`,
        [key.kind, key.org, key.name, id, now],
      );
      if ((inserted.rowCount ?? 0) === 1) {
        return {
          claimed: true,
          entry: { ...key, id, state: "current", claimedAt: now, expiresAt: "" },
        };
      }
      return { claimed: false, entry: await holderOf(client, key) };
    });
  }

  async rename(rename: ResourceNameRename): Promise<ResourceNameRenamed> {
    assertRenameMoves(rename);
    const to = { kind: rename.kind, org: rename.org, name: rename.to };
    return this.transaction(async (client) => {
      // Renames of one resource run one at a time: under READ COMMITTED a
      // concurrent rename's demotion below could miss a name the other
      // inserted after it began, leaving two current names.
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1 || '/' || $2 || '/' || $3, 0))`,
        [rename.kind, rename.org, rename.id],
      );
      await removeExpired(client, to, rename.now);
      const before = await client.query<ResourceNameRow>(
        `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
         WHERE kind = $1 AND org = $2 AND name = $3 AND id = $4`,
        [to.kind, to.org, to.name, rename.id],
      );
      const takenBack = before.rows[0];
      const taken = await client.query<ResourceNameRow>(
        `INSERT INTO resource_names (kind, org, name, id, state, claimed_at)
         VALUES ($1, $2, $3, $4, 'current', $5)
         ON CONFLICT (kind, org, name) DO UPDATE
           SET state = 'current', claimed_at = excluded.claimed_at, expires_at = ''
           WHERE resource_names.id = excluded.id
         RETURNING ${RESOURCE_NAME_COLUMNS}`,
        [to.kind, to.org, to.name, rename.id, rename.now],
      );
      const row = taken.rows[0];
      if (row === undefined) {
        return { claimed: false, entry: await holderOf(client, to) };
      }
      // Every other current name, not only `from`: a concurrent rename that
      // moved `from` first leaves its own new name current, and this one
      // demotes it too. One statement reads each row as it stood and demotes
      // it, so the outcome lists exactly what changed, even against a claim,
      // which takes no lock above (revertRename restores from the list,
      // #2764). One UPDATE ... FROM rather than a read then an update, which
      // could each see a different set of rows. Each is held provisionally
      // until the rename commits or is undone (#2926).
      const demoted = await client.query<{ name: string; claimed_at: string }>(
        `WITH before AS (
           SELECT name, claimed_at FROM resource_names
           WHERE kind = $1 AND org = $2 AND id = $4
             AND state = 'current' AND name <> $3
           FOR UPDATE
         )
         UPDATE resource_names n
         SET state = 'previous', claimed_at = $5, expires_at = $6
         FROM before
         WHERE n.kind = $1 AND n.org = $2 AND n.name = before.name
         RETURNING n.name, before.claimed_at`,
        [
          rename.kind,
          rename.org,
          rename.to,
          rename.id,
          rename.now,
          provisionalHoldOf(rename),
        ],
      );
      const undo: ResourceNameUndo = {
        demoted: demoted.rows.map((d) => ({
          kind: rename.kind,
          org: rename.org,
          name: d.name,
          id: rename.id,
          state: "current",
          claimedAt: d.claimed_at,
          expiresAt: "",
        })),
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
    await this.transaction(async (client) => {
      // One at a time with the resource's renames (rename's lock).
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1 || '/' || $2 || '/' || $3, 0))`,
        [rename.kind, rename.org, rename.id],
      );
      if (takenBack === undefined) {
        await client.query(
          `DELETE FROM resource_names
           WHERE kind = $1 AND org = $2 AND name = $3 AND id = $4`,
          [rename.kind, rename.org, rename.to, rename.id],
        );
      } else {
        await client.query(
          `UPDATE resource_names SET state = $5, claimed_at = $6, expires_at = $7
           WHERE kind = $1 AND org = $2 AND name = $3 AND id = $4`,
          [
            rename.kind,
            rename.org,
            rename.to,
            rename.id,
            takenBack.state,
            takenBack.claimedAt,
            takenBack.expiresAt,
          ],
        );
      }
      // The names this rename demoted get their earlier state back, each
      // only while its row is as this rename left it, and only when the
      // resource holds no current name: a rename that overlapped this one
      // and made its own name current since stands, and one that restamped
      // a listed name owns it now (#2764). One statement, so every listed
      // name is judged against the same "holds no current name".
      if (undo.demoted.length > 0) {
        await client.query(
          `UPDATE resource_names n
           SET state = 'current', claimed_at = d.claimed_at, expires_at = d.expires_at
           FROM unnest($5::text[], $6::text[], $7::text[]) AS d(name, claimed_at, expires_at)
           WHERE n.kind = $1 AND n.org = $2 AND n.name = d.name AND n.id = $3
             AND n.state = 'previous' AND n.claimed_at = $4 AND n.expires_at = $8
             AND NOT EXISTS (
               SELECT 1 FROM resource_names
               WHERE kind = $1 AND org = $2 AND id = $3 AND state = 'current'
             )`,
          [
            rename.kind,
            rename.org,
            rename.id,
            rename.now,
            undo.demoted.map((d) => d.name),
            undo.demoted.map((d) => d.claimedAt),
            undo.demoted.map((d) => d.expiresAt),
            provisionalHoldOf(rename),
          ],
        );
      }
      // The last resort: `from` is current again when nothing listed could
      // be restored (another resource took it) and no overlapping rename
      // made its own name current meanwhile, so the resource keeps exactly
      // one current name.
      await client.query(
        `UPDATE resource_names SET state = 'current', expires_at = ''
         WHERE kind = $1 AND org = $2 AND name = $3 AND id = $4
           AND NOT EXISTS (
             SELECT 1 FROM resource_names
             WHERE kind = $1 AND org = $2 AND id = $4 AND state = 'current'
           )`,
        [rename.kind, rename.org, rename.from, rename.id],
      );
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
    await this.transaction(async (client) => {
      // One at a time with the resource's renames (rename's lock).
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1 || '/' || $2 || '/' || $3, 0))`,
        [rename.kind, rename.org, rename.id],
      );
      // Only rows still as this rename left them: a later rename that took
      // a listed name back or restamped it owns it now (revertRename's
      // rule, #2764).
      await client.query(
        `UPDATE resource_names SET expires_at = $6
         WHERE kind = $1 AND org = $2 AND id = $3 AND name = ANY($4::text[])
           AND state = 'previous' AND claimed_at = $5 AND expires_at = $7`,
        [
          rename.kind,
          rename.org,
          rename.id,
          undo.demoted.map((d) => d.name),
          rename.now,
          rename.fromExpiresAt,
          provisional,
        ],
      );
    });
  }

  async release(kind: string, org: string, id: string): Promise<void> {
    await this.open().query(
      `DELETE FROM resource_names WHERE kind = $1 AND org = $2 AND id = $3`,
      [kind, org, id],
    );
  }

  async releaseName(key: ResourceNameKey, id: string): Promise<void> {
    await this.open().query(
      `DELETE FROM resource_names WHERE kind = $1 AND org = $2 AND name = $3 AND id = $4`,
      [key.kind, key.org, key.name, id],
    );
  }

  private async transaction<T>(
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.open().connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      // The rollback's own failure (a broken connection) never masks the
      // write's.
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

/** Removes the name's row when it is a previous name that expired by `now`. */
async function removeExpired(
  client: PoolClient,
  key: ResourceNameKey,
  now: string,
): Promise<void> {
  await client.query(
    `DELETE FROM resource_names
     WHERE kind = $1 AND org = $2 AND name = $3
       AND state = 'previous' AND expires_at <> '' AND expires_at <= $4`,
    [key.kind, key.org, key.name, now],
  );
}

/**
 * The row that won a lost write, read inside the losing transaction after
 * the conflict. A conflicting insert locks nothing, so a concurrent release
 * can commit in between; then there is no holder to answer with, and the
 * write fails as a fault the caller retries rather than inventing one.
 */
async function holderOf(
  client: PoolClient,
  key: ResourceNameKey,
): Promise<ResourceNameEntry> {
  const result = await client.query<ResourceNameRow>(
    `SELECT ${RESOURCE_NAME_COLUMNS} FROM resource_names
     WHERE kind = $1 AND org = $2 AND name = $3`,
    [key.kind, key.org, key.name],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error(
      `resource name '${key.kind}/${key.org}/${key.name}': its holder disappeared during the write`,
    );
  }
  return resourceNameEntryOf(row);
}

// =============================================================================
// MCP pending OAuth state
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
  created_at: string | number;
  answered_code: string | null;
  answer_error: string | null;
  answered_at: string | number | null;
}

class PostgresPendingOAuthStateStore implements PendingOAuthStateStore {
  constructor(private readonly open: () => Pool) {}

  async save(state: PendingOAuthState): Promise<void> {
    const createdAt =
      state.createdAt !== 0 ? state.createdAt : Math.floor(Date.now() / 1000);
    await this.open().query(
      `INSERT INTO pending_oauth_state (${PENDING_OAUTH_STATE_COLUMNS})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [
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
      ],
    );
  }

  async find(stateParam: string): Promise<StoredPendingOAuthState | undefined> {
    const result = await this.open().query(
      `SELECT ${STORED_PENDING_OAUTH_STATE_COLUMNS} FROM pending_oauth_state
       WHERE state = $1 AND created_at >= $2`,
      [stateParam, pendingOAuthStateCutoff()],
    );
    const row = result.rows[0] as PendingOAuthStateRow | undefined;
    return row === undefined ? undefined : storedPendingOAuthStateOf(row);
  }

  async recordAnswer(stateParam: string, answer: PendingSignInAnswer): Promise<boolean> {
    // One conditional statement: of two hand-backs racing, one records.
    const result = await this.open().query(
      `UPDATE pending_oauth_state
       SET answered_code = $2, answer_error = $3, answered_at = $4
       WHERE state = $1 AND answered_at IS NULL AND created_at >= $5`,
      [
        stateParam,
        answer.kind === "code" ? answer.code : null,
        answer.kind === "refused" ? answer.reason : null,
        Math.floor(Date.now() / 1000),
        pendingOAuthStateCutoff(),
      ],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async getAndDelete(
    stateParam: string,
  ): Promise<StoredPendingOAuthState | undefined> {
    // DELETE ... RETURNING is the at-most-once redemption in one atomic
    // statement — the same contract sqlite implements as a read+delete
    // transaction.
    const result = await this.open().query(
      `DELETE FROM pending_oauth_state WHERE state = $1
       RETURNING ${STORED_PENDING_OAUTH_STATE_COLUMNS}`,
      [stateParam],
    );
    const row = result.rows[0] as PendingOAuthStateRow | undefined;
    if (row === undefined) {
      return undefined;
    }
    if (Number(row.created_at) < pendingOAuthStateCutoff()) {
      return undefined; // expired: deleted on the way out, never redeemed
    }
    return storedPendingOAuthStateOf(row);
  }

  async cleanupExpired(): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM pending_oauth_state WHERE created_at < $1`,
      [pendingOAuthStateCutoff()],
    );
    return result.rowCount ?? 0;
  }

  async deleteByOrg(org: string): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM pending_oauth_state WHERE org = $1`,
      [org],
    );
    return result.rowCount ?? 0;
  }

  async deleteByConnectLink(tokenHash: string): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM pending_oauth_state WHERE connect_link = $1`,
      [tokenHash],
    );
    return result.rowCount ?? 0;
  }
}

/** The oldest created_at (Unix seconds) a live state may carry: older ones have outlived their ten minutes. */
function pendingOAuthStateCutoff(): number {
  return Math.floor(Date.now() / 1000) - PENDING_OAUTH_STATE_TTL_MS / 1000;
}

function storedPendingOAuthStateOf(row: PendingOAuthStateRow): StoredPendingOAuthState {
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
    createdAt: Number(row.created_at),
    answer: pendingSignInAnswerOf(row.answered_code, row.answer_error, row.answered_at),
  };
}

class PostgresOAuthClientRegistrationStore
  implements OAuthClientRegistrationStore
{
  constructor(private readonly open: () => Pool) {}

  async find(loginServer: string, redirectUri: string): Promise<string | undefined> {
    const result = await this.open().query<{ client_id: string }>(
      `SELECT client_id FROM oauth_client_registration
       WHERE login_server = $1 AND redirect_uri = $2`,
      [loginServer, redirectUri],
    );
    return result.rows[0]?.client_id;
  }

  async save(
    loginServer: string,
    redirectUri: string,
    clientId: string,
    now: string,
  ): Promise<string> {
    // The no-op update makes RETURNING answer the kept row on a conflict
    // too, so the winner of two racing registrations is read in one
    // statement.
    const result = await this.open().query<{ client_id: string }>(
      `INSERT INTO oauth_client_registration (login_server, redirect_uri, client_id, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (login_server, redirect_uri)
         DO UPDATE SET client_id = oauth_client_registration.client_id
       RETURNING client_id`,
      [loginServer, redirectUri, clientId, now],
    );
    return result.rows[0]?.client_id ?? clientId;
  }

  async forget(loginServer: string, redirectUri: string, clientId: string): Promise<void> {
    await this.open().query(
      `DELETE FROM oauth_client_registration
       WHERE login_server = $1 AND redirect_uri = $2 AND client_id = $3`,
      [loginServer, redirectUri, clientId],
    );
  }

  async loginServersHolding(clientId: string): Promise<readonly string[]> {
    const result = await this.open().query<{ login_server: string }>(
      `SELECT DISTINCT login_server FROM oauth_client_registration WHERE client_id = $1`,
      [clientId],
    );
    return result.rows.map((row) => row.login_server);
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
  created_at: string | number;
  expires_at: string | number;
  used_at: string | number;
}

class PostgresConnectLinkStore implements ConnectLinkStore {
  constructor(private readonly open: () => Pool) {}

  async create(link: ConnectLinkRecord): Promise<void> {
    await this.open().query(
      `INSERT INTO connect_link (${CONNECT_LINK_COLUMNS})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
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
      ],
    );
  }

  async findUsable(tokenHash: string, now: number): Promise<ConnectLinkRecord | undefined> {
    const result = await this.open().query<ConnectLinkRow>(
      `SELECT ${CONNECT_LINK_COLUMNS} FROM connect_link
       WHERE token_hash = $1 AND used_at = 0 AND expires_at > $2`,
      [tokenHash, now],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : connectLinkOf(row);
  }

  async spend(tokenHash: string, now: number): Promise<boolean> {
    const result = await this.open().query(
      `UPDATE connect_link SET used_at = $2
       WHERE token_hash = $1 AND used_at = 0 AND expires_at > $2`,
      [tokenHash, now],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async restore(tokenHash: string, usedAt: number): Promise<void> {
    await this.open().query(
      `UPDATE connect_link SET used_at = 0 WHERE token_hash = $1 AND used_at = $2`,
      [tokenHash, usedAt],
    );
  }

  async deleteExpired(now: number): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM connect_link WHERE expires_at <= $1`,
      [now],
    );
    return result.rowCount ?? 0;
  }

  async deleteByVault(vaultId: string): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM connect_link WHERE vault_id = $1`,
      [vaultId],
    );
    return result.rowCount ?? 0;
  }

  async deleteByOrg(org: string): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM connect_link WHERE org = $1`,
      [org],
    );
    return result.rowCount ?? 0;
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
  created_at: string | number;
  expires_at: string | number;
}

class PostgresConnectAttemptStore implements ConnectAttemptStore {
  constructor(private readonly open: () => Pool) {}

  async create(attempt: ConnectAttemptRecord): Promise<void> {
    await this.open().query(
      `INSERT INTO connect_attempt (${CONNECT_ATTEMPT_COLUMNS})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        attempt.id,
        attempt.org,
        attempt.createdBy,
        attempt.person,
        attempt.holder.kind === "plugin" ? attempt.holder.pluginId : "",
        attempt.holder.kind === "agent" ? attempt.holder.agentId : "",
        attempt.server,
        attempt.createdAt,
        attempt.expiresAt,
      ],
    );
  }

  async findLive(id: string, now: number): Promise<ConnectAttemptRecord | undefined> {
    const result = await this.open().query<ConnectAttemptRow>(
      `SELECT ${CONNECT_ATTEMPT_COLUMNS} FROM connect_attempt WHERE id = $1 AND expires_at > $2`,
      [id, now],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : connectAttemptOf(row);
  }

  async delete(id: string): Promise<void> {
    await this.open().query(`DELETE FROM connect_attempt WHERE id = $1`, [id]);
  }

  async deleteExpired(now: number): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM connect_attempt WHERE expires_at <= $1`,
      [now],
    );
    return result.rowCount ?? 0;
  }

  async deleteByOrg(org: string): Promise<number> {
    const result = await this.open().query(
      `DELETE FROM connect_attempt WHERE org = $1`,
      [org],
    );
    return result.rowCount ?? 0;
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

/**
 * A row's key rows made equal to its facts: one row per key the row
 * names, the creation instant copied in so a parent's rows are one index
 * range. Runs on the caller's transaction, beside the row write it
 * belongs to.
 */
async function replaceListKeys(
  client: PoolClient,
  kindName: string,
  id: string,
  facts: ListIndexFacts,
): Promise<void> {
  await client.query(
    `DELETE FROM resource_list_keys WHERE kind = $1 AND id = $2`,
    [kindName, id],
  );
  if (facts.keys.length === 0) {
    return;
  }
  const params: unknown[] = [kindName, id, facts.createdAt];
  const tuples = facts.keys.map((entry) => {
    params.push(entry.key, entry.value);
    return `($1, $2, $${params.length - 1}, $${params.length}, $3)`;
  });
  await client.query(
    `INSERT INTO resource_list_keys (kind, id, key, value, created_at) VALUES ${tuples.join(", ")}`,
    params,
  );
}

/** An audit row as the audit reads select it; node-postgres returns BIGSERIAL as text. */
interface PostgresAuditRow {
  readonly id: string;
  readonly data: Uint8Array;
  readonly version_hash: string | null;
  readonly tag: string | null;
}

function auditRecordOf(row: PostgresAuditRow): AuditRecord {
  return {
    data: row.data,
    versionHash: row.version_hash ?? "",
    tag: row.tag ?? "",
    seq: String(row.id),
  };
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

class PostgresOrganizationDeletionStore implements OrganizationDeletionStore {
  constructor(private readonly open: () => Pool) {}

  async mark(org: string, now: string): Promise<boolean> {
    // ON CONFLICT DO NOTHING: the primary key picks the one winner of
    // concurrent deletes, with no error-text sniffing.
    const result = await this.open().query(
      `INSERT INTO organization_deletions (org, phase, marked_at)
       VALUES ($1, 'pending', $2)
       ON CONFLICT (org) DO NOTHING`,
      [org, now],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async accept(org: string, now: string): Promise<boolean> {
    const result = await this.open().query(
      `UPDATE organization_deletions SET phase = 'accepted', accepted_at = $1
       WHERE org = $2 AND phase = 'pending'`,
      [now, org],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async unmark(org: string): Promise<boolean> {
    const result = await this.open().query(
      `DELETE FROM organization_deletions WHERE org = $1 AND phase = 'pending'`,
      [org],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async isDeleting(org: string): Promise<boolean> {
    const result = await this.open().query(
      `SELECT 1 FROM organization_deletions WHERE org = $1`,
      [org],
    );
    return result.rows.length > 0;
  }

  async get(org: string): Promise<OrganizationDeletion | undefined> {
    const result = await this.open().query<OrganizationDeletionRow>(
      `SELECT ${ORGANIZATION_DELETION_COLUMNS} FROM organization_deletions WHERE org = $1`,
      [org],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : organizationDeletionOf(row);
  }

  async list(): Promise<OrganizationDeletion[]> {
    const result = await this.open().query<OrganizationDeletionRow>(
      `SELECT ${ORGANIZATION_DELETION_COLUMNS} FROM organization_deletions ORDER BY org COLLATE "C"`,
    );
    return result.rows.map(organizationDeletionOf);
  }

  async heartbeat(org: string, stage: string, now: string): Promise<void> {
    await this.open().query(
      `UPDATE organization_deletions SET heartbeat_at = $1, stage = $2, last_error = ''
       WHERE org = $3 AND phase = 'accepted'`,
      [now, stage, org],
    );
  }

  async recordError(
    org: string,
    stage: string,
    message: string,
    now: string,
  ): Promise<void> {
    await this.open().query(
      `UPDATE organization_deletions SET heartbeat_at = $1, stage = $2, last_error = $3
       WHERE org = $4 AND phase = 'accepted'`,
      [now, stage, message, org],
    );
  }

  async release(org: string): Promise<void> {
    await this.open().query(
      `DELETE FROM organization_deletions WHERE org = $1`,
      [org],
    );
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
  seq: string;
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

/**
 * The organization's permission-history lock, held to the end of the
 * transaction, so its entries are numbered in commit order. Taken before
 * the row the entry records (../permission-history.ts).
 */
async function lockPermissionHistory(client: PoolClient, org: string): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('grant_history/' || $1, 0))`,
    [org],
  );
}

/**
 * One permission-history entry, numbered from its organization's head and
 * stamped never before the head's time, under the organization's lock on
 * the caller's transaction (sqlite/store.ts's twin).
 */
async function appendPermissionHistory(
  client: PoolClient,
  entry: PermissionHistoryEntry,
): Promise<void> {
  const head = await client.query(
    `SELECT last_sequence, last_occurred_at FROM grant_history_heads WHERE org = $1`,
    [entry.org],
  );
  const last = head.rows[0] as { last_sequence: string; last_occurred_at: string } | undefined;
  const sequence = (last === undefined ? 0 : Number(last.last_sequence)) + 1;
  const occurredAt = instantNotBefore(Date.now(), last?.last_occurred_at);
  await client.query(
    `INSERT INTO grant_history
       (org, sequence, occurred_at, change, cause, actor_id, actor_class, grant_id,
        principal_kind, principal_id, principal_relation, relation, resource_kind, resource_id, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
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
      Buffer.from(entry.data),
    ],
  );
  await client.query(
    `INSERT INTO grant_history_heads (org, last_sequence, last_occurred_at) VALUES ($1, $2, $3)
     ON CONFLICT (org) DO UPDATE SET last_sequence = excluded.last_sequence, last_occurred_at = excluded.last_occurred_at`,
    [entry.org, sequence, occurredAt],
  );
}

/**
 * Serializes the writers of one session's log for the transaction: numbers
 * and times are assigned one writer at a time, and a write's count of the
 * session's working rows cannot race another's.
 */
async function lockSession(client: PoolClient, sessionId: string): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('session_events/' || $1, 0))`,
    [sessionId],
  );
}

/**
 * The type of the session's newest event among `types`: one lookup per type,
 * each the newest entry of the (session_id, type, seq) index, so the cost
 * never grows with the session's log (an ANY over the types could be
 * planned as a backward scan of the session's events filtered by type).
 */
async function latestOfTypes(
  client: PoolClient,
  sessionId: string,
  types: ReadonlyArray<string>,
): Promise<SessionEventRecord | undefined> {
  let newest: SessionEventRecord | undefined;
  for (const type of types) {
    const result = await client.query(
      `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events
       WHERE session_id = $1 AND type = $2 ORDER BY seq DESC LIMIT 1`,
      [sessionId, type],
    );
    const row = result.rows[0] as SessionEventRow | undefined;
    if (row !== undefined && (newest === undefined || Number(row.seq) > newest.seq)) {
      newest = sessionEventOf(row);
    }
  }
  return newest;
}

/**
 * The open gates of `runIds` in a session, in log order: the gates their
 * events open (the opens_gate partial index) that no event of the same run
 * closes (the closes_gate partial index). Nothing is decoded.
 */
async function openGatesOfRuns(
  client: Pool | PoolClient,
  sessionId: string,
  runIds: ReadonlyArray<string>,
): Promise<OpenSessionEventGate[]> {
  const opened = (
    await client.query(
      `SELECT run_id, opens_gate, seq FROM session_events
       WHERE session_id = $1 AND opens_gate <> '' AND run_id = ANY($2::text[])`,
      [sessionId, [...runIds]],
    )
  ).rows as Array<{ run_id: string; opens_gate: string; seq: string }>;
  if (opened.length === 0) {
    return [];
  }
  const closed = (
    await client.query(
      `SELECT run_id, closes_gate FROM session_events
       WHERE session_id = $1 AND closes_gate <> '' AND closes_gate = ANY($2::text[])`,
      [sessionId, opened.map((row) => row.opens_gate)],
    )
  ).rows as Array<{ run_id: string; closes_gate: string }>;
  return openGatesOf(
    opened.map((row) => ({ runId: row.run_id, toolUseId: row.opens_gate, seq: Number(row.seq) })),
    closed.map((row) => ({ runId: row.run_id, toolUseId: row.closes_gate })),
  );
}

/**
 * A run's events of `types` in a session, in log order: the
 * (session_id, run_id, seq) index, under the caller's session lock; none
 * for no type.
 */
async function eventsOfRun(
  client: PoolClient,
  sessionId: string,
  runId: string,
  types: ReadonlyArray<string>,
): Promise<SessionEventRecord[]> {
  if (types.length === 0) {
    return [];
  }
  const result = await client.query(
    `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events
     WHERE session_id = $1 AND run_id = $2 AND type = ANY($3::text[])
     ORDER BY seq ASC`,
    [sessionId, runId, [...types]],
  );
  return (result.rows as SessionEventRow[]).map(sessionEventOf);
}

/**
 * The run of the session's newest event of `type` that belongs to a run;
 * undefined when it has none. A queued message (no run yet) is passed
 * over: it is no turn until one takes it.
 */
async function runOfNewestOfType(
  client: PoolClient,
  sessionId: string,
  type: string,
): Promise<string | undefined> {
  const result = await client.query(
    `SELECT run_id FROM session_events WHERE session_id = $1 AND type = $2 AND run_id <> '' ORDER BY seq DESC LIMIT 1`,
    [sessionId, type],
  );
  const row = result.rows[0] as { run_id: string } | undefined;
  return row?.run_id;
}

/**
 * Appends drafts after the session's newest event, under the caller's
 * session lock. A queued message (`options.queued`) is numbered like any
 * event and accepted at no time: its `processed_at` stays empty and the
 * head's accepted time is left as it was (session-events.ts, "The queue").
 */
async function insertSessionEvents(
  client: PoolClient,
  sessionId: string,
  org: string,
  drafts: ReadonlyArray<SessionEventDraft>,
  gates: SessionEventGateDeclaration | undefined,
  options: { readonly queued?: boolean } = {},
): Promise<SessionEventRecord[]> {
  if (drafts.length === 0) {
    return [];
  }
  // The session's high-water mark, never lowered by a deletion, so no
  // number is handed out twice (migrations.ts, session_event_heads).
  const head = await client.query(
    `SELECT last_seq, last_processed_at FROM session_event_heads WHERE session_id = $1`,
    [sessionId],
  );
  const last = head.rows[0] as { last_seq: string; last_processed_at: string } | undefined;
  const headProcessedAt = instantNotBefore(Date.now(), last?.last_processed_at);
  const processedAt = options.queued === true ? "" : headProcessedAt;
  let seq = last === undefined ? 0 : Number(last.last_seq);
  const records: SessionEventRecord[] = [];
  const params: unknown[] = [];
  const tuples: string[] = [];
  for (const draft of drafts) {
    seq += 1;
    records.push({ ...draft, sessionId, seq, processedAt });
    const derived = gatesOfDraft(gates, draft);
    const base = params.length;
    params.push(
      sessionId,
      seq,
      draft.eventId,
      draft.runId,
      draft.threadId,
      draft.type,
      org,
      processedAt,
      Buffer.from(draft.data),
      derived.opens,
      derived.closes,
      gates?.revision ?? 0,
    );
    tuples.push(
      `(${Array.from({ length: 12 }, (_, i) => `$${base + i + 1}`).join(", ")})`,
    );
  }
  await client.query(
    `INSERT INTO session_events
       (session_id, seq, event_id, run_id, thread_id, type, org, processed_at, data, opens_gate, closes_gate, gate_revision)
     VALUES ${tuples.join(", ")}`,
    params,
  );
  await client.query(
    `INSERT INTO session_event_heads (session_id, org, last_seq, last_processed_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (session_id) DO UPDATE SET last_seq = excluded.last_seq, last_processed_at = excluded.last_processed_at`,
    [sessionId, org, seq, options.queued === true ? (last?.last_processed_at ?? headProcessedAt) : processedAt],
  );
  return records;
}

/** The session's queue, in the order sent: each waiting side row with its `user.message`. */
async function queuedOf(client: Pool | PoolClient, sessionId: string): Promise<QueuedSessionMessage[]> {
  const result = await client.query(
    `SELECT e.session_id, e.seq, e.event_id, e.run_id, e.thread_id, e.type, e.processed_at, e.data,
            q.sender, q.turn, q.lane
     FROM session_queued_messages q
     JOIN session_events e ON e.session_id = q.session_id AND e.event_id = q.event_id
     WHERE q.session_id = $1
     ORDER BY e.seq ASC`,
    [sessionId],
  );
  return (result.rows as Array<SessionEventRow & { sender: string; turn: Uint8Array; lane: Uint8Array }>).map((row) => ({
    record: sessionEventOf(row),
    sender: row.sender,
    turn: row.turn,
    lane: new Uint8Array(row.lane),
  }));
}

/** How many messages wait in the session's queue. */
async function queuedCountOf(client: PoolClient, sessionId: string): Promise<number> {
  const result = await client.query(
    `SELECT count(*) AS n FROM session_queued_messages WHERE session_id = $1`,
    [sessionId],
  );
  return Number((result.rows[0] as { n: string }).n);
}

/**
 * Removes queued messages a write takes, their side rows and their queued
 * events, under the caller's session lock; refuses the write when any no
 * longer waits.
 */
async function takeQueued(client: PoolClient, sessionId: string, eventIds: ReadonlyArray<string>): Promise<void> {
  const removed = new Set(
    (
      (
        await client.query(
          `DELETE FROM session_queued_messages WHERE session_id = $1 AND event_id = ANY($2::text[])
           RETURNING event_id`,
          [sessionId, [...eventIds]],
        )
      ).rows as Array<{ event_id: string }>
    ).map((row) => row.event_id),
  );
  const gone = eventIds.find((eventId) => !removed.has(eventId));
  if (gone !== undefined) {
    throw new QueuedSessionMessageGoneError(sessionId, gone);
  }
  await client.query(`DELETE FROM session_events WHERE session_id = $1 AND event_id = ANY($2::text[])`, [
    sessionId,
    [...eventIds],
  ]);
}

class PostgresSessionEventStore implements SessionEventStore {
  constructor(
    private readonly open: () => Pool,
    private readonly transaction: <T>(fn: (client: PoolClient) => Promise<T>) => Promise<T>,
    private readonly gates: SessionEventGateDeclaration | undefined,
  ) {}

  async list(sessionId: string, query: SessionEventQuery): Promise<SessionEventRecord[]> {
    assertSessionEventLimit(query.limit);
    const params: unknown[] = [sessionId];
    const param = (value: unknown): string => {
      params.push(value);
      return `$${params.length}`;
    };
    const where = ["session_id = $1"];
    if (query.types !== undefined && query.types.length > 0) {
      where.push(`type = ANY(${param([...query.types])}::text[])`);
    }
    if (query.runId !== undefined) {
      where.push(`run_id = ${param(query.runId)}`);
    }
    if (query.eventIds !== undefined) {
      if (query.eventIds.length === 0) {
        return [];
      }
      where.push(`event_id = ANY(${param([...query.eventIds])}::text[])`);
    }
    if (query.processedAtGt !== undefined) {
      where.push(`processed_at > ${param(query.processedAtGt)}`);
    }
    if (query.processedAtGte !== undefined) {
      where.push(`processed_at >= ${param(query.processedAtGte)}`);
    }
    if (query.processedAtLt !== undefined) {
      where.push(`processed_at < ${param(query.processedAtLt)}`);
    }
    if (query.processedAtLte !== undefined) {
      where.push(`processed_at <= ${param(query.processedAtLte)}`);
    }
    const descending = query.order === "desc";
    if (query.afterSeq !== undefined) {
      where.push(`seq ${descending ? "<" : ">"} ${param(query.afterSeq)}`);
    }
    const result = await this.open().query(
      `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events
       WHERE ${where.join(" AND ")}
       ORDER BY seq ${descending ? "DESC" : "ASC"} LIMIT ${param(query.limit)}`,
      params,
    );
    return (result.rows as SessionEventRow[]).map(sessionEventOf);
  }

  async listByOrg(org: string, query: SessionEventOrgQuery): Promise<SessionEventRecord[]> {
    assertSessionEventLimit(query.limit);
    if (query.types.length === 0) {
      return [];
    }
    const params: unknown[] = [org, [...query.types]];
    const where = ["org = $1", "type = ANY($2::text[])", "processed_at <> ''"];
    if (query.after !== undefined) {
      params.push(query.after.processedAt, query.after.eventId);
      where.push("(processed_at > $3 OR (processed_at = $3 AND event_id > $4))");
    }
    params.push(query.limit);
    const result = await this.open().query(
      `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events
       WHERE ${where.join(" AND ")}
       ORDER BY processed_at ASC, event_id ASC LIMIT $${params.length}`,
      params,
    );
    return (result.rows as SessionEventRow[]).map(sessionEventOf);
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
    return this.transaction(async (client) => {
      await lockSession(client, sessionId);
      const kindName = apiResourceKindName(guard.kind);
      const guarded = await client.query(
        `SELECT data FROM resources WHERE kind = $1 AND id = $2 FOR SHARE`,
        [kindName, guard.id],
      );
      const row = guarded.rows[0] as { data: Uint8Array } | undefined;
      if (row === undefined) {
        throw new ResourceNotFoundError(`${kindName}/${guard.id}`);
      }
      guard.admit(fromBinary(guard.schema, row.data));

      const held = new Map<string, SessionEventRecord>();
      if (unique.length > 0) {
        const existing = await client.query(
          `SELECT ${SESSION_EVENT_COLUMNS} FROM session_events
           WHERE session_id = $1 AND event_id = ANY($2::text[])`,
          [sessionId, unique.map((d) => d.eventId)],
        );
        for (const stored of (existing.rows as SessionEventRow[]).map(sessionEventOf)) {
          held.set(stored.eventId, stored);
        }
      }
      const fresh: SessionEventDraft[] = [];
      for (const draft of unique) {
        const stored = held.get(draft.eventId);
        if (stored === undefined) {
          fresh.push(draft);
        } else if (!sameBytes(stored.data, draft.data)) {
          throw new SessionEventConflictError(sessionId, draft.eventId);
        }
      }
      const appended = await insertSessionEvents(client, sessionId, org, fresh, this.gates);
      const byId = new Map(appended.map((record) => [record.eventId, record]));
      return {
        records: unique.map((draft) => byId.get(draft.eventId) ?? held.get(draft.eventId)!),
        appended,
      };
    });
  }

  async deleteBySession(sessionId: string): Promise<number> {
    return this.transaction(async (client) => {
      await lockSession(client, sessionId);
      const result = await client.query(`DELETE FROM session_events WHERE session_id = $1`, [
        sessionId,
      ]);
      await client.query(`DELETE FROM session_queued_messages WHERE session_id = $1`, [sessionId]);
      await client.query(`DELETE FROM session_event_heads WHERE session_id = $1`, [sessionId]);
      return result.rowCount ?? 0;
    });
  }

  async deleteByOrg(org: string): Promise<number> {
    return this.transaction(async (client) => {
      const result = await client.query(`DELETE FROM session_events WHERE org = $1`, [org]);
      await client.query(`DELETE FROM session_queued_messages WHERE org = $1`, [org]);
      await client.query(`DELETE FROM session_event_heads WHERE org = $1`, [org]);
      return result.rowCount ?? 0;
    });
  }

}

/** A list key's value in a row's facts; "" when the row holds none. */
function keyValue(facts: ListIndexFacts, key: string): string {
  return facts.keys.find((k) => k.key === key)?.value ?? "";
}

/** Refuses a write whose row names another session than the one locked. */
function assertSameSession(kindName: string, id: string, locked: string, rows: string): void {
  if (rows !== locked) {
    throw new Error(
      `${kindName}/${id} names session '${rows}', not the session '${locked}' its write locked`,
    );
  }
}

// =============================================================================
// File blobs
// =============================================================================

const FILE_BLOB_COLUMNS = "blob_key, org, state, size_bytes, expires_at";

interface FileBlobRow {
  blob_key: string;
  org: string;
  state: string;
  size_bytes: string | number;
  expires_at: string | number;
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

/** The blob's row, locked until the caller's transaction ends: every writer of who names a blob takes it first. */
async function lockFileBlob(client: PoolClient, blobKey: string): Promise<FileBlobRecord | undefined> {
  const result = await client.query<FileBlobRow>(
    `SELECT ${FILE_BLOB_COLUMNS} FROM file_blobs WHERE blob_key = $1 FOR UPDATE`,
    [blobKey],
  );
  const row = result.rows[0];
  return row === undefined ? undefined : fileBlobOf(row);
}

/**
 * The File blob store (../file-blobs.ts). `insert` and `remove` lock the
 * blob's row before they touch a resource row, so two writers of one blob
 * meet on it and, under read committed, each statement after the lock sees
 * what the other committed. No advisory lock: the row is the lock.
 */
class PostgresFileBlobStore implements FileBlobStore {
  constructor(
    private readonly open: () => Pool,
    private readonly transaction: <T>(fn: (client: PoolClient) => Promise<T>) => Promise<T>,
    private readonly listIndexes: ListIndexRegistry,
  ) {}

  async recordBlob(blob: FileBlobRecord): Promise<void> {
    await this.open().query(
      `INSERT INTO file_blobs (${FILE_BLOB_COLUMNS}) VALUES ($1, $2, $3, $4, $5)`,
      [blob.blobKey, blob.org, blob.state, blob.sizeBytes, blob.expiresAt],
    );
  }

  async getBlob(blobKey: string): Promise<FileBlobRecord | undefined> {
    const result = await this.open().query<FileBlobRow>(
      `SELECT ${FILE_BLOB_COLUMNS} FROM file_blobs WHERE blob_key = $1`,
      [blobKey],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : fileBlobOf(row);
  }

  async claimStaged(
    blobKey: string,
    org: string,
    now: number,
    leaseUntil: number,
  ): Promise<FileBlobRecord | undefined> {
    return this.transaction(async (client) => {
      const row = await lockFileBlob(client, blobKey);
      if (row === undefined || row.org !== org || row.state !== "staged" || row.expiresAt <= now) {
        return undefined;
      }
      await client.query(
        `UPDATE file_blobs SET state = 'orphaned', expires_at = $2 WHERE blob_key = $1`,
        [blobKey, leaseUntil],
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
    const data = Buffer.from(toBinary(schema, msg));
    const kindName = apiResourceKindName(kind);
    const facts = this.listIndexes.factsOf(kind, msg);
    return this.transaction(async (client) => {
      const refusal = fileBlobRefusal(blob.blobKey, await lockFileBlob(client, blob.blobKey), blob.org, now);
      if (refusal !== undefined) {
        throw refusal;
      }
      const result = await client.query(INSERT_NEW_RESOURCE_SQL, [
        kindName,
        id,
        data,
        facts?.org ?? null,
        facts?.createdAt ?? null,
        facts?.revision ?? null,
      ]);
      if ((result.rowCount ?? 0) === 0) {
        return false;
      }
      if (facts !== undefined) {
        await replaceListKeys(client, kindName, id, facts);
      }
      await client.query(
        `INSERT INTO file_blob_refs (file_id, blob_key, org) VALUES ($1, $2, $3)`,
        [id, blob.blobKey, blob.org],
      );
      await client.query(
        `UPDATE file_blobs
         SET size_bytes = CASE WHEN state = 'stored' THEN size_bytes ELSE $2 END,
             state = 'stored',
             expires_at = 0
         WHERE blob_key = $1`,
        [blob.blobKey, blob.sizeBytes],
      );
      return true;
    });
  }

  async blobKeyOf(fileId: string): Promise<string | undefined> {
    const result = await this.open().query<{ blob_key: string }>(
      `SELECT blob_key FROM file_blob_refs WHERE file_id = $1`,
      [fileId],
    );
    return result.rows[0]?.blob_key;
  }

  async remove(kind: ApiResourceKind, id: string): Promise<FileRemoval> {
    const kindName = apiResourceKindName(kind);
    return this.transaction(async (client) => {
      // A ref's blob never changes, so reading it before the lock is safe;
      // a concurrent remove of this File shows as a ref already gone.
      const ref = await client.query<{ blob_key: string }>(
        `SELECT blob_key FROM file_blob_refs WHERE file_id = $1`,
        [id],
      );
      const blobKey = ref.rows[0]?.blob_key;
      if (blobKey !== undefined) {
        await lockFileBlob(client, blobKey);
      }
      const removed = await client.query(`DELETE FROM resources WHERE kind = $1 AND id = $2`, [kindName, id]);
      await client.query(`DELETE FROM resource_list_keys WHERE kind = $1 AND id = $2`, [kindName, id]);
      const result: FileRemoval = { removed: (removed.rowCount ?? 0) > 0, orphanedBlobKey: undefined };
      if (blobKey === undefined) {
        return result;
      }
      // A ref another remove of this File already took orphans nothing
      // here; that remove saw whether the blob is still named.
      const unref = await client.query(`DELETE FROM file_blob_refs WHERE file_id = $1`, [id]);
      const named = await client.query(`SELECT 1 FROM file_blob_refs WHERE blob_key = $1 LIMIT 1`, [blobKey]);
      if ((unref.rowCount ?? 0) === 0 || (named.rowCount ?? 0) > 0) {
        return result;
      }
      const orphaned = await client.query(
        `UPDATE file_blobs SET state = 'orphaned', expires_at = 0 WHERE blob_key = $1 AND state = 'stored'`,
        [blobKey],
      );
      return (orphaned.rowCount ?? 0) > 0 ? { ...result, orphanedBlobKey: blobKey } : result;
    });
  }

  async listSweepable(now: number, limit: number): Promise<string[]> {
    const result = await this.open().query<{ blob_key: string }>(
      `SELECT blob_key FROM file_blobs
       WHERE state IN ('staged', 'orphaned') AND expires_at <= $1
       ORDER BY expires_at, blob_key
       LIMIT $2`,
      [now, limit],
    );
    return result.rows.map((row) => row.blob_key);
  }

  async forgetBlob(blobKey: string, now: number): Promise<boolean> {
    const result = await this.open().query(
      `DELETE FROM file_blobs
       WHERE blob_key = $1 AND state IN ('staged', 'orphaned') AND expires_at <= $2
         AND NOT EXISTS (SELECT 1 FROM file_blob_refs WHERE blob_key = $1)`,
      [blobKey, now],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async listBlobKeysByOrg(org: string, after: string, limit: number): Promise<string[]> {
    const result = await this.open().query<{ blob_key: string }>(
      `SELECT blob_key FROM file_blobs WHERE org = $1 AND blob_key > $2 ORDER BY blob_key LIMIT $3`,
      [org, after, limit],
    );
    return result.rows.map((row) => row.blob_key);
  }

  async deleteByOrg(org: string): Promise<number> {
    return this.transaction(async (client) => {
      await client.query(`DELETE FROM file_blob_refs WHERE org = $1`, [org]);
      const result = await client.query(`DELETE FROM file_blobs WHERE org = $1`, [org]);
      return result.rowCount ?? 0;
    });
  }
}
