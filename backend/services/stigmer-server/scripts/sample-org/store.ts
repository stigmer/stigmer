// The seeder's store phase: what only the store can write, through the
// server's own store code. It refuses unless the database's schema is
// exactly this source's chain head, and touches only the sample
// organizations (the four slugs, each made with the sample label). Then it
// (1) re-dates rows the API made, which keeps their ids and so every
// permission record the cloud wrote for them, (2) sets an AI judge's
// stored month, and (3) writes the history that is only counted: past
// runs' grades and thumbs, and runs that ended with no answer, each with
// no session, so no permission-checked list offers it and the quality
// report counts it (domain/score/quality.ts header).
// Domain: development tool (the sample organization).
import {
  create,
  fromBinary,
  toBinary,
  type DescMessage,
  type MessageInitShape,
  type MessageShape,
} from "@bufbuild/protobuf";
import { timestampFromMs, type Timestamp } from "@bufbuild/protobuf/wkt";
import pg from "pg";

import {
  OrganizationSchema,
  type Organization,
} from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import {
  ScoreSchema,
  type Score,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import type { ScoreSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/spec_pb";
import {
  CriterionResult,
  ScoreSource,
  ScoreState,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { ScoringRuleSchema } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import { ScoringRuleStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/status_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { JUDGE_EVALUATOR_VERSION, RUBRICS } from "@stigmer/eval-runtime/judge";

import { LIST_INDEXES } from "../../src/boot/list-indexes.js";
import { RUN_HEALTH_EVALUATOR_VERSION } from "../../src/domain/score/checks/checks.js";
import {
  FEEDBACK_METRIC,
  JUDGE_METRIC,
  JUDGE_NO_KEY_REASON,
  RUN_HEALTH_METRIC,
} from "../../src/domain/score/constants.js";
import { DatabaseUnavailableError } from "../../src/store/interface.js";
import { CURRENT_SCHEMA_VERSION } from "../../src/store/postgres/migrations.js";
import { newBoundedPool } from "../../src/store/postgres/pool.js";
import { currentSchemaVersion } from "../../src/store/postgres/schema-chain.js";
import { PostgresStore } from "../../src/store/postgres/store.js";
import { apiResourceKindName } from "../../src/store/proto-fields.js";
import { CHECKS, type CheckMark, type RecordRun } from "./record/quality.js";

/** The label every sample organization is made with; the store phase touches no other organization. */
export const SAMPLE_LABEL = "sample-org";

/** The four sample organizations, by slug. */
export const SAMPLE_ORG_SLUGS = [
  "acme",
  "acme-lab",
  "globex",
  "acme-new",
] as const;

/** The schema the open-source store's chain keeps its ledger in. */
const PUBLIC_SCHEMA = "public";

/** A refusal: the store phase stops, having written nothing. */
export class SampleStoreRefusal extends Error {}

/** The database went away partway through the store phase: the message says where, and what to do. */
export class SampleStoreInterrupted extends Error {}

/**
 * `error` as the seeder tells it: a lost connection names what the store
 * phase was `doing`, and any other error is returned as it is.
 */
export function interruptedAt(error: unknown, doing: string): unknown {
  if (!isLostConnection(error)) return error;
  return new SampleStoreInterrupted(
    `the database connection was lost while ${doing} (${error.message}): run the same command again to finish, it keeps what is already there`,
    { cause: error },
  );
}

/**
 * True when no connection could be had, when Postgres said it is ending
 * this one (SQLSTATE classes 08 and 57P), or when the socket or pg failed
 * under a query: both of those raise a bare Error, where a mistake in this
 * code or an answer from the store has a class of its own.
 */
function isLostConnection(error: unknown): error is Error {
  if (error instanceof DatabaseUnavailableError) return true;
  if (error instanceof pg.DatabaseError)
    return /^(?:08|57P)/.test(error.code ?? "");
  return error instanceof Error && error.constructor === Error;
}

/** The store and its pool, open only after the schema check passed. */
export interface SampleStore {
  readonly store: PostgresStore;
  readonly pool: pg.Pool;
  close(): Promise<void>;
}

/**
 * Opens the store for the seeder, refusing a database whose schema
 * version is not this source's chain head: behind it, opening would
 * migrate a database the running server did not; ahead of it, this code
 * would write rows a newer server reads differently.
 */
export async function openSampleStore(
  databaseUrl: string,
): Promise<SampleStore> {
  const pool = newBoundedPool({
    connectionString: databaseUrl,
    max: 8,
    // The next query opens a new connection, or fails and says so.
    onIdleError: () => {},
  });
  try {
    const client = await pool.connect();
    try {
      const version = await currentSchemaVersion(client, PUBLIC_SCHEMA);
      if (version !== CURRENT_SCHEMA_VERSION) {
        throw new SampleStoreRefusal(
          `the database's schema is version ${version}, and this seeder's source writes version ${CURRENT_SCHEMA_VERSION}: run the seeder from the commit the server was built from`,
        );
      }
    } finally {
      client.release();
    }
    const store = await PostgresStore.open(databaseUrl, undefined, {
      listIndexes: LIST_INDEXES,
    });
    return {
      store,
      pool,
      close: async () => {
        await store.close();
        await pool.end();
      },
    };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

/**
 * Refuses unless the organization is one of the four sample slugs and was
 * made with the sample label: the store phase writes nothing elsewhere.
 */
export async function requireSampleOrg(
  store: PostgresStore,
  orgId: string,
): Promise<Organization> {
  const org = await store.getResource(
    ApiResourceKind.organization,
    orgId,
    OrganizationSchema,
  );
  const slug = org.metadata?.slug ?? "";
  if (!(SAMPLE_ORG_SLUGS as readonly string[]).includes(slug)) {
    throw new SampleStoreRefusal(
      `organization ${orgId} (${slug}) is not one of the sample organizations (${SAMPLE_ORG_SLUGS.join(", ")})`,
    );
  }
  if (org.metadata?.labels[SAMPLE_LABEL] !== "true") {
    throw new SampleStoreRefusal(
      `organization ${slug} was not made for the sample: it has no ${SAMPLE_LABEL} label`,
    );
  }
  return org;
}

const ts = (d: Date): Timestamp => timestampFromMs(d.getTime());

interface Audited {
  metadata?: { org: string };
  status?: {
    audit?: {
      specAudit?: { createdAt?: Timestamp; updatedAt?: Timestamp };
      statusAudit?: { createdAt?: Timestamp; updatedAt?: Timestamp };
    };
  };
}

/**
 * Re-dates one row the API made: its audit's made and changed instants.
 * The id is kept, so its permission records stay true, and every list key
 * derives again from the new stamp (store/list-index.ts).
 */
export async function redateResource<Desc extends DescMessage>(
  store: PostgresStore,
  sampleOrgs: ReadonlySet<string>,
  kind: ApiResourceKind,
  id: string,
  schema: Desc,
  created: Date,
  updated: Date = created,
): Promise<void> {
  const row = await store.getResource(kind, id, schema);
  const audited = row as unknown as Audited;
  const org = audited.metadata?.org ?? "";
  if (kind !== ApiResourceKind.organization && !sampleOrgs.has(org)) {
    throw new SampleStoreRefusal(
      `${apiResourceKindName(kind)} ${id} belongs to ${org || "no organization"}, not a sample organization`,
    );
  }
  const audit = audited.status?.audit;
  if (audit?.specAudit !== undefined) {
    audit.specAudit.createdAt = ts(created);
    audit.specAudit.updatedAt = ts(updated);
  }
  if (audit?.statusAudit !== undefined) {
    audit.statusAudit.createdAt = ts(created);
    audit.statusAudit.updatedAt = ts(updated);
  }
  await store.saveResource(kind, id, schema, row as MessageShape<Desc>);
}

/**
 * Re-dates a versioned row's archive: the n-th archived version, in the
 * order the server numbers them ((archived_at, id), version-history.ts),
 * takes `dates[n]` as its archive instant and its snapshot's changed
 * instant, and `dates[0]` as its made instant. Dates must rise, so the
 * order, and every version's number, stays as it was.
 */
export async function redateArchive<Desc extends DescMessage>(
  pool: pg.Pool,
  kind: ApiResourceKind,
  resourceId: string,
  schema: Desc,
  dates: readonly Date[],
): Promise<number> {
  const kindName = apiResourceKindName(kind);
  const rows = await pool.query<{ id: string; data: Buffer }>(
    `SELECT id, data FROM resource_audit WHERE kind = $1 AND resource_id = $2 ORDER BY archived_at, id`,
    [kindName, resourceId],
  );
  if (rows.rows.length > dates.length) {
    throw new SampleStoreRefusal(
      `${kindName} ${resourceId} has ${rows.rows.length} archived versions and the record dates ${dates.length}`,
    );
  }
  for (let i = 1; i < dates.length; i++) {
    if ((dates[i]?.getTime() ?? 0) < (dates[i - 1]?.getTime() ?? 0))
      throw new SampleStoreRefusal(
        `the dates of ${resourceId}'s versions go back at version ${i + 1}`,
      );
  }
  const first = dates[0];
  for (const [i, row] of rows.rows.entries()) {
    const date = dates[i];
    if (date === undefined || first === undefined) continue;
    const snapshot = fromBinary(schema, row.data) as unknown as Audited;
    const spec = snapshot.status?.audit?.specAudit;
    if (spec !== undefined) {
      spec.createdAt = ts(first);
      spec.updatedAt = ts(date);
    }
    await pool.query(
      `UPDATE resource_audit SET data = $1, archived_at = $2 WHERE id = $3::bigint AND kind = $4 AND resource_id = $5`,
      [
        Buffer.from(
          toBinary(schema, snapshot as unknown as MessageShape<Desc>),
        ),
        date.toISOString(),
        row.id,
        kindName,
        resourceId,
      ],
    );
  }
  return rows.rows.length;
}

/**
 * Re-dates a sample session's log: each event a second after the one
 * before, from `start`, and the session's head to the last of them.
 */
export async function redateSessionEvents(
  pool: pg.Pool,
  sessionId: string,
  start: Date,
): Promise<void> {
  await pool.query(
    `UPDATE session_events SET processed_at = to_char(($2::timestamptz + seq * interval '1 second') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
     WHERE session_id = $1 AND processed_at <> ''`,
    [sessionId, start.toISOString()],
  );
  await pool.query(
    `UPDATE session_event_heads SET last_processed_at = to_char(($2::timestamptz + last_seq * interval '1 second') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
     WHERE session_id = $1`,
    [sessionId, start.toISOString()],
  );
}

/** One counted-only run: the record's run, the version hash it ran, and when. */
export interface CountedRun {
  readonly run: RecordRun;
  readonly versionHash: string;
  readonly at: Date;
}

/** Where a set of counted-only rows goes: the organization, the agent, and the id prefix that makes a re-seed overwrite rather than add. */
export interface CountedTarget {
  readonly org: string;
  readonly agentId: string;
  readonly prefix: string;
}

const CRITERION: Readonly<Record<CheckMark, CriterionResult>> = {
  p: CriterionResult.passed,
  f: CriterionResult.failed,
  n: CriterionResult.not_applicable,
};

function scoreOf(
  target: CountedTarget,
  runId: string,
  versionHash: string,
  at: Date,
  spec: Omit<MessageInitShape<typeof ScoreSpecSchema>, "runId" | "$typeName">,
  state: ScoreState,
  reason = "",
): Score {
  const stamp = ts(at);
  return create(ScoreSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Score",
    metadata: { org: target.org },
    spec: { runId, ...spec },
    status: {
      state,
      notGradedReason: reason,
      agentId: target.agentId,
      agentVersionHash: versionHash,
      audit: {
        specAudit: { createdAt: stamp, updatedAt: stamp },
        statusAudit: { createdAt: stamp, updatedAt: stamp },
      },
    },
  });
}

/** The reasons the server's judge writes on a grade it could not make (domain/score/constants.ts). */
export {
  JUDGE_LIMIT_REACHED_REASON,
  JUDGE_NO_KEY_REASON,
} from "../../src/domain/score/constants.js";

/**
 * The grades one record run earns, as the server's own grading writes
 * them: the run-health check, the judge's four criteria when it sampled
 * the run (not graded, or waiting, as the record says), and each thumb.
 */
export function gradesOf(
  target: CountedTarget,
  runId: string,
  counted: CountedRun,
  judgeNotGradedReason: string = JUDGE_NO_KEY_REASON,
): Array<{ readonly id: string; readonly score: Score }> {
  const { run, versionHash, at } = counted;
  const out: Array<{ id: string; score: Score }> = [];
  const passed = run.rep !== "f" && run.last !== "f" && run.shape !== "f";
  out.push({
    id: `${runId}-check`,
    score: scoreOf(
      target,
      runId,
      versionHash,
      at,
      {
        metric: RUN_HEALTH_METRIC,
        source: ScoreSource.check,
        evaluatorVersion: RUN_HEALTH_EVALUATOR_VERSION,
        value: { case: "passed", value: passed },
        criteria: CHECKS.map(([key, name]) => ({
          name,
          result: CRITERION[run[key]],
          reason: "",
        })),
      },
      ScoreState.graded,
    ),
  });
  if (run.j !== null) {
    const base = {
      metric: JUDGE_METRIC,
      source: ScoreSource.judge,
      evaluatorVersion: JUDGE_EVALUATOR_VERSION,
    };
    if (run.j === "x") {
      out.push({
        id: `${runId}-judge`,
        score: scoreOf(
          target,
          runId,
          versionHash,
          at,
          base,
          ScoreState.not_graded,
          judgeNotGradedReason,
        ),
      });
    } else if (run.j === "w") {
      out.push({
        id: `${runId}-judge`,
        score: scoreOf(
          target,
          runId,
          versionHash,
          at,
          base,
          ScoreState.pending,
        ),
      });
    } else {
      const letters = run.j.split("") as CheckMark[];
      out.push({
        id: `${runId}-judge`,
        score: scoreOf(
          target,
          runId,
          versionHash,
          at,
          {
            ...base,
            value: { case: "passed", value: !letters.includes("f") },
            criteria: RUBRICS.map((rubric, i) => ({
              name: rubric.name,
              result: CRITERION[letters[i] ?? "n"],
              reason: "",
            })),
          },
          ScoreState.graded,
        ),
      });
    }
  }
  for (let i = 0; i < run.up; i++) {
    out.push({
      id: `${runId}-up${i}`,
      score: scoreOf(
        target,
        runId,
        versionHash,
        at,
        {
          metric: FEEDBACK_METRIC,
          source: ScoreSource.human,
          value: { case: "passed", value: true },
        },
        ScoreState.graded,
      ),
    });
  }
  for (let i = 0; i < run.down; i++) {
    out.push({
      id: `${runId}-down${i}`,
      score: scoreOf(
        target,
        runId,
        versionHash,
        at,
        {
          metric: FEEDBACK_METRIC,
          source: ScoreSource.human,
          value: { case: "passed", value: false },
        },
        ScoreState.graded,
      ),
    });
  }
  return out;
}

/** Rows one statement writes, so a database across a slow link is asked hundreds of times, not tens of thousands. */
const ROWS_PER_WRITE = 500;

/** Writes a list in statements of many rows, a few at a time, telling `wrote` how many each one added. */
async function inBatches<T>(
  items: readonly T[],
  write: (batch: readonly T[]) => Promise<void>,
  wrote: (rows: number) => void,
  width = 8,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < items.length) {
        const batch = items.slice(next, (next += ROWS_PER_WRITE));
        await write(batch);
        wrote(batch.length);
      }
    }),
  );
}

/**
 * Writes the counted-only history of one agent: each record run's grades,
 * keyed by `<prefix>-run-<n>`, and `failed` runs that ended with no answer,
 * each with no session. Ids are fixed by the prefix and the run's place,
 * so a second seed overwrites what the first wrote. `progress` hears the
 * rows written so far, out of all of them.
 */
export async function writeCountedHistory(
  store: PostgresStore,
  target: CountedTarget,
  runs: readonly CountedRun[],
  failed: ReadonlyArray<{ readonly versionHash: string; readonly at: Date }>,
  judgeNotGradedReason?: string,
  progress: (written: number, total: number) => void = () => {},
): Promise<{ readonly scores: number; readonly failedRuns: number }> {
  const scores = runs.flatMap((counted, n) =>
    gradesOf(
      target,
      `${target.prefix}-run-${n}`,
      counted,
      judgeNotGradedReason,
    ),
  );
  const total = scores.length + failed.length;
  let written = 0;
  const wrote = (rows: number): void => progress((written += rows), total);
  progress(0, total);
  await inBatches(
    scores.map(({ id, score }) => ({ id, msg: score })),
    (rows) => store.saveResources(ApiResourceKind.score, ScoreSchema, rows),
    wrote,
  );
  await inBatches(
    failed.map(({ versionHash, at }, n) => {
      const id = `${target.prefix}-failed-${n}`;
      const stamp = ts(at);
      const msg = create(RunSchema, {
        apiVersion: "agentic.stigmer.ai/v1",
        kind: "Run",
        metadata: { id, name: id, slug: id, org: target.org },
        status: {
          phase: RunPhase.RUN_FAILED,
          agentId: target.agentId,
          agentVersionHash: versionHash,
          audit: {
            specAudit: { createdAt: stamp, updatedAt: stamp },
            statusAudit: { createdAt: stamp, updatedAt: stamp },
          },
        },
      });
      return { id, msg };
    }),
    (rows) => store.saveResources(ApiResourceKind.run, RunSchema, rows),
    wrote,
  );
  return { scores: scores.length, failedRuns: failed.length };
}

/** An AI judge's stored month, as the judge keeps it (domain/scoring-rule/budget.ts). */
export interface JudgeMonth {
  readonly period: string;
  readonly spentUsd: number;
  readonly graded: number;
  readonly notGraded: number;
  readonly lastNotGradedReason: string;
}

/** Sets an AI judge's stored month on the scoring rule the API made. */
export async function setJudgeMonth(
  store: PostgresStore,
  sampleOrgs: ReadonlySet<string>,
  scoringRuleId: string,
  month: JudgeMonth,
): Promise<void> {
  const rule = await store.getResource(
    ApiResourceKind.scoring_rule,
    scoringRuleId,
    ScoringRuleSchema,
  );
  if (!sampleOrgs.has(rule.metadata?.org ?? ""))
    throw new SampleStoreRefusal(
      `scoring rule ${scoringRuleId} is not in a sample organization`,
    );
  const status = rule.status ?? create(ScoringRuleStatusSchema);
  status.period = month.period;
  status.spentUsd = month.spentUsd;
  status.reservedUsd = 0;
  status.graded = month.graded;
  status.notGraded = month.notGraded;
  status.lastNotGradedReason = month.lastNotGradedReason;
  rule.status = status;
  await store.saveResource(
    ApiResourceKind.scoring_rule,
    scoringRuleId,
    ScoringRuleSchema,
    rule,
  );
}
