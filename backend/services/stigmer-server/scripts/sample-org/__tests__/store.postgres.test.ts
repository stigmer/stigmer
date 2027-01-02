// The seeder's store phase on Postgres, on a database of its own: it
// refuses a database whose schema is not this source's head and any
// organization not made for the sample; re-dating moves a row's list keys
// and an archive's dates without changing its order or numbers; the
// counted-only history writes the grades the record says and a second
// write adds nothing, its many-row writes leave what one save per row
// leaves, and a connection lost partway stops it with one line and a second
// run finishes it; a judge's month lands on its scoring rule. Skipped
// without TEST_DATABASE_URL.
// Domain: development tool (the sample organization).
import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { SessionEventSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import { ScoreSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { ScoreState } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { ScoringRuleSchema } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { OrganizationSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";

import { LIST_INDEXES } from "../../../src/boot/list-indexes.js";
import { draftOf } from "../../../src/domain/session/events/codec.js";
import { CURRENT_SCHEMA_VERSION } from "../../../src/store/postgres/migrations.js";
import { PostgresStore } from "../../../src/store/postgres/store.js";
import {
  createTestDatabase,
  testDatabaseAdminUrl,
  type TestDatabase,
} from "../../../src/store/postgres/__tests__/support.js";
import { sampleClock } from "../clock.js";
import { seedStore } from "../history.js";
import { runsOf, world } from "../record/quality.js";
import {
  JUDGE_LIMIT_REACHED_REASON,
  SampleStoreInterrupted,
  SampleStoreRefusal,
  gradesOf,
  openSampleStore,
  redateArchive,
  redateResource,
  redateSessionEvents,
  requireSampleOrg,
  setJudgeMonth,
  writeCountedHistory,
  type SampleStore,
} from "../store.js";

const DAY = 864e5;
const NOW = Date.UTC(2026, 11, 26, 11);

describe.skipIf(testDatabaseAdminUrl() === undefined)(
  "the store phase, on Postgres",
  () => {
    let database: TestDatabase;
    let sample: SampleStore;
    const orgs = new Set(["org_acme"]);

    async function saveOrg(
      id: string,
      slug: string,
      labelled: boolean,
    ): Promise<void> {
      await sample.store.saveResource(
        ApiResourceKind.organization,
        id,
        OrganizationSchema,
        create(OrganizationSchema, {
          apiVersion: "tenancy.stigmer.ai/v1",
          kind: "Organization",
          metadata: {
            id,
            slug,
            name: slug,
            labels: labelled ? { "sample-org": "true" } : {},
          },
        }),
      );
    }

    beforeAll(async () => {
      database = await createTestDatabase();
    });
    afterAll(async () => {
      await sample?.close();
      await database?.drop();
    });

    it("refuses a database whose schema is not this source's head, and writes nothing", async () => {
      const refusal = await openSampleStore(database.databaseUrl).catch(
        (error: unknown) => error,
      );
      expect(refusal).toBeInstanceOf(SampleStoreRefusal);
      expect(String(refusal)).toContain(
        `version 0, and this seeder's source writes version ${CURRENT_SCHEMA_VERSION}`,
      );
      const pool = new pg.Pool({ connectionString: database.databaseUrl });
      const tables = await pool.query(
        `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`,
      );
      await pool.end();
      expect(tables.rows[0]).toEqual({ n: 0 });
    });

    it("opens a database at the head, as the server left it", async () => {
      const server = await PostgresStore.open(database.databaseUrl, undefined, {
        listIndexes: LIST_INDEXES,
      });
      await server.close();
      sample = await openSampleStore(database.databaseUrl);
      await saveOrg("org_acme", "acme", true);
      await saveOrg("org_unlabelled", "acme-lab", false);
      await saveOrg("org_other", "initech", true);
    });

    it("touches only the four sample slugs, each made with the sample label", async () => {
      await expect(
        requireSampleOrg(sample.store, "org_acme"),
      ).resolves.toBeDefined();
      await expect(
        requireSampleOrg(sample.store, "org_unlabelled"),
      ).rejects.toThrow("was not made for the sample");
      await expect(requireSampleOrg(sample.store, "org_other")).rejects.toThrow(
        "is not one of the sample organizations",
      );
    });

    it("re-dates a row the API made, its list keys with it, and refuses a row outside the sample", async () => {
      const made = timestampFromMs(NOW);
      const agent = create(AgentSchema, {
        apiVersion: "agentic.stigmer.ai/v1",
        kind: "Agent",
        metadata: {
          id: "agt_1",
          slug: "ledger-reviewer",
          name: "Ledger reviewer",
          org: "org_acme",
        },
        spec: { instructions: "Review the ledger." },
        status: { audit: { specAudit: { createdAt: made, updatedAt: made } } },
      });
      await sample.store.saveResource(
        ApiResourceKind.agent,
        "agt_1",
        AgentSchema,
        agent,
      );
      const then = new Date(NOW - 30 * DAY);
      await redateResource(
        sample.store,
        orgs,
        ApiResourceKind.agent,
        "agt_1",
        AgentSchema,
        then,
        new Date(NOW - 3 * DAY),
      );
      const read = await sample.store.getResource(
        ApiResourceKind.agent,
        "agt_1",
        AgentSchema,
      );
      expect(
        Number(read.status?.audit?.specAudit?.createdAt?.seconds) * 1000,
      ).toBe(then.getTime());
      const listed = await sample.pool.query<{ list_created_at: Date }>(
        `SELECT list_created_at FROM resources WHERE kind = 'agent' AND id = 'agt_1'`,
      );
      expect(new Date(listed.rows[0]?.list_created_at ?? 0).getTime()).toBe(
        then.getTime(),
      );

      await sample.store.saveResource(
        ApiResourceKind.agent,
        "agt_2",
        AgentSchema,
        create(AgentSchema, { metadata: { id: "agt_2", org: "org_other" } }),
      );
      await expect(
        redateResource(
          sample.store,
          orgs,
          ApiResourceKind.agent,
          "agt_2",
          AgentSchema,
          then,
        ),
      ).rejects.toThrow("not a sample organization");
    });

    it("re-dates an archive in its own order, so each version keeps its number", async () => {
      for (const [i, hash] of ["h1", "h2", "h3"].entries()) {
        const snapshot = create(AgentSchema, {
          metadata: { id: "agt_1", org: "org_acme" },
          spec: { instructions: `version ${i + 1}` },
          status: {
            versionHash: hash,
            audit: {
              specAudit: {
                createdAt: timestampFromMs(NOW),
                updatedAt: timestampFromMs(NOW),
              },
            },
          },
        });
        await sample.store.saveAudit(
          ApiResourceKind.agent,
          "agt_1",
          AgentSchema,
          snapshot,
          hash,
          "",
        );
      }
      const dates = [
        new Date(NOW - 90 * DAY),
        new Date(NOW - 40 * DAY),
        new Date(NOW - 4 * DAY),
      ];
      await expect(
        redateArchive(
          sample.pool,
          ApiResourceKind.agent,
          "agt_1",
          AgentSchema,
          [...dates].reverse(),
        ),
      ).rejects.toThrow("go back");
      expect(
        await redateArchive(
          sample.pool,
          ApiResourceKind.agent,
          "agt_1",
          AgentSchema,
          dates,
        ),
      ).toBe(3);
      const archived = await sample.pool.query<{
        version_hash: string;
        archived_at: Date;
      }>(
        `SELECT version_hash, archived_at FROM resource_audit WHERE resource_id = 'agt_1' ORDER BY archived_at, id`,
      );
      expect(archived.rows.map((r) => r.version_hash)).toEqual([
        "h1",
        "h2",
        "h3",
      ]);
      expect(
        archived.rows.map((r) => new Date(r.archived_at).getTime()),
      ).toEqual(dates.map((d) => d.getTime()));
      const third = await sample.store.getAuditByHash(
        ApiResourceKind.agent,
        "agt_1",
        "h3",
        AgentSchema,
      );
      expect(
        Number(third.status?.audit?.specAudit?.updatedAt?.seconds) * 1000,
      ).toBe(dates[2]?.getTime());
      expect(
        Number(third.status?.audit?.specAudit?.createdAt?.seconds) * 1000,
      ).toBe(dates[0]?.getTime());
    });

    it("re-dates a conversation's events a second apart from its start, and its log's head with them", async () => {
      const sessionId = "ses_sample_redate";
      const runId = "run_sample_redate";
      await sample.store.saveResource(
        ApiResourceKind.run,
        runId,
        RunSchema,
        create(RunSchema, {
          metadata: { id: runId, org: "org_acme" },
          spec: { target: { case: "sessionId", value: sessionId } },
        }),
      );
      const message = (id: string) =>
        draftOf(
          create(SessionEventSchema, {
            runId,
            event: { case: "agentMessage", value: { id } },
          }),
        );
      await sample.store.sessionEvents.append(
        sessionId,
        "org_acme",
        [message("m1"), message("m2"), message("m3")],
        {
          kind: ApiResourceKind.run,
          id: runId,
          schema: RunSchema,
          admit: () => undefined,
        },
      );
      const start = new Date(NOW - 3 * DAY);
      await redateSessionEvents(sample.pool, sessionId, start);

      // Read back through the store: the driver still parses what the raw SQL wrote.
      const events = await sample.store.sessionEvents.list(sessionId, {
        order: "asc",
        limit: 10,
      });
      expect(events.map((e) => e.processedAt)).toEqual(
        events.map((e) =>
          new Date(start.getTime() + e.seq * 1000).toISOString(),
        ),
      );
      expect(events).toHaveLength(3);
      const head = await sample.pool.query<{
        last_seq: string;
        last_processed_at: string;
      }>(
        "SELECT last_seq, last_processed_at FROM session_event_heads WHERE session_id = $1",
        [sessionId],
      );
      const last = Number(head.rows[0]?.last_seq);
      expect(head.rows[0]?.last_processed_at).toBe(
        new Date(start.getTime() + last * 1000).toISOString(),
      );
      expect(last).toBe(events[events.length - 1]?.seq);
    });

    it("writes each record run's grades as the server's grading would, and a second write adds nothing", async () => {
      const runs = runsOf(7, [["2026-07-17", 4]], {
        rep: [1],
        up: [2],
        down: [3],
        j: { 0: "pfnp", 2: "x", 3: "w" },
      });
      const target = {
        org: "org_acme",
        agentId: "agt_1",
        prefix: "sample-test",
      };
      const counted = runs.map((run, i) => ({
        run,
        versionHash: "h3",
        at: new Date(NOW - DAY + i * 60_000),
      }));
      const expected = counted.flatMap((c, n) =>
        gradesOf(target, `sample-test-run-${n}`, c),
      ).length;
      expect(expected).toBe(4 + 3 + 1 + 1);
      const failed = [{ versionHash: "h3", at: new Date(NOW - DAY) }];
      for (let pass = 0; pass < 2; pass++) {
        expect(
          await writeCountedHistory(
            sample.store,
            target,
            counted,
            failed,
            JUDGE_LIMIT_REACHED_REASON,
          ),
        ).toEqual({ scores: expected, failedRuns: 1 });
      }
      const keyed = await sample.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM resource_list_keys WHERE kind = 'score' AND key = 'agent' AND value = 'agt_1'`,
      );
      expect(keyed.rows[0]?.n).toBe(expected);
      const judge0 = await sample.store.getResource(
        ApiResourceKind.score,
        "sample-test-run-0-judge",
        ScoreSchema,
      );
      expect(judge0.spec?.criteria.map((c) => c.result)).toEqual([1, 2, 3, 1]);
      const judge2 = await sample.store.getResource(
        ApiResourceKind.score,
        "sample-test-run-2-judge",
        ScoreSchema,
      );
      expect([judge2.status?.state, judge2.status?.notGradedReason]).toEqual([
        ScoreState.not_graded,
        JUDGE_LIMIT_REACHED_REASON,
      ]);
      const unanswered = await sample.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM resource_list_keys WHERE kind = 'run' AND key = 'ended_unanswered' AND value = 'agt_1'`,
      );
      expect(unanswered.rows[0]?.n).toBe(1);
    });

    it("writes many rows at once as one save per row would, over rows already there", async () => {
      const target = {
        org: "org_acme",
        agentId: "agt_many",
        prefix: "sample-many",
      };
      const counted = (versionHash: string) =>
        runsOf(7, [["2026-07-17", 600]], { j: { 0: "pfnp", 599: "x" } }).map(
          (run, i) => ({
            run,
            versionHash,
            at: new Date(NOW - DAY + i * 1000),
          }),
        );
      const rowsOf = async () => ({
        rows: (
          await sample.pool.query(
            `SELECT id, data, list_org, list_created_at, list_index_revision, list_indexed_at = updated_at AS proven
             FROM resources WHERE id LIKE 'sample-many-%' ORDER BY id`,
          )
        ).rows,
        keys: (
          await sample.pool.query(
            `SELECT kind, id, key, value, created_at FROM resource_list_keys WHERE id LIKE 'sample-many-%' ORDER BY id, key`,
          )
        ).rows,
      });

      await writeCountedHistory(
        sample.store,
        { ...target, agentId: "agt_before" },
        counted("h1"),
        [],
      );
      const progress: number[] = [];
      await writeCountedHistory(
        sample.store,
        target,
        counted("h2"),
        [],
        undefined,
        (written, total) => {
          expect(total).toBe(602);
          progress.push(written);
        },
      );
      expect(progress).toEqual([0, expect.any(Number), 602]);
      const many = await rowsOf();
      expect(many.rows).toHaveLength(602);
      expect(many.keys.some((k) => k.value === "agt_before")).toBe(false);

      for (const [n, one] of counted("h2").entries())
        for (const { id, score } of gradesOf(
          target,
          `sample-many-run-${n}`,
          one,
        ))
          await sample.store.saveResource(
            ApiResourceKind.score,
            id,
            ScoreSchema,
            score,
          );
      expect(await rowsOf()).toEqual(many);
    });

    it("stops with one line when the connection is lost partway, and a second run finishes", async () => {
      const seed = () =>
        seedStore(
          sample,
          sampleClock(new Date(NOW)),
          {
            orgs: { acme: "org_acme" },
            hashes: { "acme/lost": ["h1", "h2", "h3", "h4", "h5", "h6", "h7"] },
            agents: { "acme/lost": "agt_lost" },
            judges: {},
            applied: [],
            places: [],
            skills: [],
          } as unknown as Parameters<typeof seedStore>[2],
          [
            {
              key: "acme/lost",
              world: { ...world("none"), runs: [] },
              liveLooks: false,
              bulk: runsOf(6, [["2026-07-10", 6_000]]),
            },
          ],
          [],
          [],
          () => {},
        );
      // Postgres ends the writer's own connection while it writes one row of the last batch.
      await sample.pool.query(`
        CREATE FUNCTION lose_connection() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN PERFORM pg_terminate_backend(pg_backend_pid()); RETURN NEW; END $$`);
      await sample.pool.query(`
        CREATE TRIGGER lose_connection BEFORE INSERT ON resources FOR EACH ROW
          WHEN (NEW.id = 'sample-acme-lost-bulk-run-5999-check') EXECUTE FUNCTION lose_connection()`);
      const stopped = await seed().catch((error: unknown) => error);
      await sample.pool.query("DROP TRIGGER lose_connection ON resources");

      expect(stopped).toBeInstanceOf(SampleStoreInterrupted);
      expect((stopped as Error).message).toMatch(
        /^the database connection was lost while writing acme\/lost's counted history, \d+ of 6000 rows done \(.+\): run the same command again to finish/,
      );
      const written = async () =>
        (
          await sample.pool.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM resources WHERE id LIKE 'sample-acme-lost-bulk-%'`,
          )
        ).rows[0]?.n;
      expect(await written()).toBeLessThan(6_000);
      await seed();
      expect(await written()).toBe(6_000);
    });

    it("sets a judge's stored month on its scoring rule", async () => {
      await sample.store.saveResource(
        ApiResourceKind.scoring_rule,
        "sr_1",
        ScoringRuleSchema,
        create(ScoringRuleSchema, {
          metadata: { id: "sr_1", org: "org_acme" },
          spec: {
            agentId: "agt_1",
            enabled: true,
            sampleRate: 0.25,
            monthlyLimitUsd: 3.5,
          },
        }),
      );
      await setJudgeMonth(sample.store, orgs, "sr_1", {
        period: "2026-12",
        spentUsd: 3.5,
        graded: 14,
        notGraded: 1,
        lastNotGradedReason: JUDGE_LIMIT_REACHED_REASON,
      });
      const rule = await sample.store.getResource(
        ApiResourceKind.scoring_rule,
        "sr_1",
        ScoringRuleSchema,
      );
      expect(rule.status).toMatchObject({
        period: "2026-12",
        spentUsd: 3.5,
        graded: 14,
        notGraded: 1,
        lastNotGradedReason: JUDGE_LIMIT_REACHED_REASON,
      });
    });
  },
);
