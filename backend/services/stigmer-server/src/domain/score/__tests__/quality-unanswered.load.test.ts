/**
 * What the quality report's read of the runs that ended with no answer
 * costs on Postgres, to set QUALITY_REPORT_RUN_BATCH and
 * QUALITY_REPORT_MAX_UNANSWERED_RUNS (../quality.ts). It is the load class
 * (`npm run test:load`, by hand, under TEST_DATABASE_URL): the numbers are
 * recorded in those constants' comments, not asserted.
 *
 * The seed is one agent's failed runs and nothing else, so the report's
 * time is this read's: each run row carries a file record of
 * ROW_PAYLOAD_CHARS, the hosted edition's average run row as read on
 * 2026-09-23 (about 37 KB, list-index.load.test.ts), when every message
 * rode the row. A run row carries no messages now, so this weight
 * overstates today's rows and the bound it sets errs safe. Half the runs
 * are an eval's tries, which the index leaves out unread, so the read
 * also pays for skipping them. Each count is the median of five reads
 * after one warm-up, through the report's own step; a count past the bound
 * times how soon the refusal comes, and checks it carries the reason a
 * client reads.
 */
import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { afterAll, describe, expect, it } from "vitest";
import { ConnectError } from "@connectrpc/connect";

import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { AgentQualityReport } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { ScoreQueryController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { LIST_INDEXES } from "../../../boot/list-indexes.js";
import { silentLogger } from "../../../extensions/__tests__/composed-support.js";
import { RequestContext } from "../../../pipeline/request-context.js";
import type { Store } from "../../../store/interface.js";
import { PostgresStore } from "../../../store/postgres/store.js";
import {
  createTestDatabase,
  testDatabaseAdminUrl,
  type TestDatabase,
} from "../../../store/postgres/__tests__/support.js";
import { EVAL_RUN_LABEL } from "../../eval-run/constants.js";
import {
  QUALITY_REPORT_KEY,
  QUALITY_REPORT_MAX_UNANSWERED_RUNS,
  QUALITY_REPORT_TOO_LARGE,
  newTallyAgentQualityStep,
} from "../quality.js";

const NOW = new Date("2026-10-12T15:00:00Z");
const DAY = 86_400_000;
const ROW_PAYLOAD_CHARS = 37_000;
const FILES = 40;
const SEEDED = [1_000, 2_500, 5_000];
const READS = 5;

let database: TestDatabase | undefined;

afterAll(async () => {
  await database?.drop();
});

async function seedRuns(store: Store, from: number, to: number): Promise<void> {
  const content = "x".repeat(Math.floor(ROW_PAYLOAD_CHARS / FILES));
  for (let i = from; i < to; i++) {
    for (const evalTry of [false, true]) {
      const id = `run_${evalTry ? "t" : "f"}${String(i).padStart(24, "0")}`;
      await store.saveResource(
        ApiResourceKind.run,
        id,
        RunSchema,
        create(RunSchema, {
          metadata: { id, org: "org_a", labels: evalTry ? { [EVAL_RUN_LABEL]: "evr_x" } : {} },
          spec: { target: { case: "sessionId", value: `ses_${i % 97}` } },
          status: {
            phase: RunPhase.RUN_FAILED,
            agentId: "agt_one",
            agentVersionHash: `hash-${i % 5}`,
            error: "the model provider refused the request",
            fileChanges: [
              {
                id: `${id}:0`,
                changes: Array.from({ length: FILES }, (_, m) => ({
                  id: `fc-${m}`,
                  pathAfter: `notes/${m}.txt`,
                  after: { body: { case: "inline" as const, value: content } },
                })),
              },
            ],
            audit: { specAudit: { createdAt: timestampFromMs(NOW.getTime() - (i % 29) * DAY) } },
          },
        }),
      );
    }
  }
}

async function report(store: Store): Promise<AgentQualityReport> {
  const input = ScoreQueryController.method.getAgentQualityReport.input;
  const ctx = new RequestContext(
    input,
    create(input, { org: "org_a", agentId: "agt_one", days: 30 }),
    { identityId: "acc_person", callerClass: "user", issuer: "test", rawToken: "" },
    ApiResourceKind.score,
  );
  await newTallyAgentQualityStep({ store, logger: silentLogger, listReadScope: undefined, now: () => NOW }).execute(ctx);
  return ctx.get(QUALITY_REPORT_KEY) as AgentQualityReport;
}

describe("the quality report's runs with no answer, on Postgres", () => {
  it.skipIf(testDatabaseAdminUrl() === undefined)(
    "times the read at each seeded count",
    async () => {
      database = await createTestDatabase();
      const store = await PostgresStore.open(database.databaseUrl, undefined, { listIndexes: LIST_INDEXES });
      try {
        let seeded = 0;
        for (const count of SEEDED) {
          await seedRuns(store, seeded, count);
          seeded = count;
          const refused = count > QUALITY_REPORT_MAX_UNANSWERED_RUNS;
          const read = async (): Promise<number> => {
            try {
              return (await report(store)).total?.failedRuns ?? 0;
            } catch (error) {
              const [info] = error instanceof ConnectError ? error.findDetails(ErrorInfoSchema) : [];
              expect(info?.reason).toBe(QUALITY_REPORT_TOO_LARGE);
              return -1;
            }
          };
          await read();
          const samples: number[] = [];
          let counted = 0;
          for (let sample = 0; sample < READS; sample++) {
            const started = performance.now();
            counted = await read();
            samples.push(performance.now() - started);
          }
          samples.sort((a, b) => a - b);
          const ms = Math.round(samples[Math.floor(READS / 2)] ?? 0);
          console.log(
            `[measure] postgres unanswered runs: ${count} failed runs (+${count} eval tries left out), ${refused ? "refused in" : "counted in"} ${ms} ms, ${Math.round((ms / count) * 1000)} us a run (bound ${QUALITY_REPORT_MAX_UNANSWERED_RUNS})`,
          );
          expect(counted).toBe(refused ? -1 : count);
        }
      } finally {
        await store.close();
      }
    },
    600_000,
  );
});
