/**
 * What `AgentQueryController.listBySubagent` costs on Postgres: the read an
 * agent's page makes on every view to name the agents that hand work to it
 * (the kit's Where it runs). It scans the organization's agent list index
 * and keeps the rows whose spec names the agent, so its cost grows with the
 * organization's agents, not with the answer. It is the load class
 * (`npm run test:load`, by hand, under TEST_DATABASE_URL): the numbers are
 * recorded in the change that sets them, not asserted.
 *
 * The seed is one organization's agents, each with instructions of
 * INSTRUCTION_CHARS and three skill references, three of each seeded
 * batch listing the agent (its first, middle and last), so every page is
 * walked. The read is the kit's: pages of 100 (`LIST_PAGE_MAX`), each next
 * token followed until none, through a composed server's whole serving
 * chain. Each count is the median of five walks after one warm-up.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { create } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { afterAll, describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { loadConfig } from "../../../boot/config.js";
import { composeServer, type ComposedServer } from "../../../boot/compose.js";
import { createLogger } from "../../../boot/logger.js";
import {
  createTestDatabase,
  testDatabaseAdminUrl,
  type TestDatabase,
} from "../../../store/postgres/__tests__/support.js";
import { organizationId, seedOrganizations } from "../../organization/__tests__/support.js";

const INSTRUCTION_CHARS = 4_000;
const SEEDED = [1_000, 5_000];
const PAGE_SIZE = 100;
const READS = 5;
const TARGET = "agt_target0000000000000000000";

const silentLogger = createLogger({ level: "error", pretty: false, write: () => {} });

let database: TestDatabase | undefined;
let server: ComposedServer | undefined;
let dir: string | undefined;

afterAll(async () => {
  await server?.shutdown();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  await database?.drop();
});

describe("listBySubagent on Postgres", () => {
  it.skipIf(testDatabaseAdminUrl() === undefined)(
    "times the kit's walk of every page at each seeded count",
    async () => {
      database = await createTestDatabase();
      dir = mkdtempSync(path.join(tmpdir(), "list-by-subagent-load-"));
      server = await composeServer({
        config: loadConfig({
          STIGMER_MODEL_REGISTRY_REFRESH: "off",
          TEMPORAL_HOST_PORT: "127.0.0.1:1",
          DATABASE_URL: database.databaseUrl,
          STORAGE_PATH: path.join(dir, "storage"),
          ARTIFACT_LOCAL_BASE_PATH: path.join(dir, "artifacts"),
        }),
        logger: silentLogger,
        portOverride: 0,
        host: "127.0.0.1",
      });
      const port = await server.start();
      const transport = createGrpcTransport({ baseUrl: `http://127.0.0.1:${port}` });
      const org = organizationId(await seedOrganizations(transport, ["acme"]), "acme");
      const query = createClient(AgentQueryController, transport);
      const store = server.store;
      const instructions = "Check each ledger line against its invoice. ".repeat(Math.ceil(INSTRUCTION_CHARS / 45)).slice(0, INSTRUCTION_CHARS);

      const seed = async (from: number, to: number, listers: ReadonlySet<number>) => {
        for (let i = from; i < to; i++) {
          const id = `agt_${String(i).padStart(26, "0")}`;
          await store.saveResource(
            ApiResourceKind.agent,
            id,
            AgentSchema,
            create(AgentSchema, {
              apiVersion: "agentic.stigmer.ai/v1",
              kind: "Agent",
              metadata: { id, org, name: `Agent ${i}`, slug: `agent-${i}` },
              spec: {
                description: `Agent ${i} of the load seed.`,
                instructions,
                skillRefs: ["chart-of-accounts", "month-end-close", "vendor-lookup"].map((slug) => ({ org, kind: ApiResourceKind.skill, slug })),
                subagents: listers.has(i) ? [{ org, kind: ApiResourceKind.agent, id: TARGET, slug: "ledger-reviewer", version: "a".repeat(64) }] : [],
              },
            }),
          );
        }
      };

      const walk = async (): Promise<number> => {
        let found = 0;
        let pageToken = "";
        do {
          const page = await query.listBySubagent({ agentId: TARGET, org, pageSize: PAGE_SIZE, pageToken });
          found += page.entries.length;
          pageToken = page.nextPageToken;
        } while (pageToken !== "");
        return found;
      };

      let seeded = 0;
      let listing = 0;
      for (const count of SEEDED) {
        const listers = [seeded, Math.floor((seeded + count) / 2), count - 1];
        await seed(seeded, count, new Set(listers));
        seeded = count;
        listing += listers.length;
        await walk();
        const samples: number[] = [];
        let found = 0;
        for (let sample = 0; sample < READS; sample++) {
          const started = performance.now();
          found = await walk();
          samples.push(performance.now() - started);
        }
        samples.sort((a, b) => a - b);
        const ms = Math.round(samples[Math.floor(READS / 2)] ?? 0);
        console.log(`[measure] postgres listBySubagent: ${count} agents, every page walked in ${ms} ms, ${found} listers found`);
        expect(found).toBe(listing);
      }
    },
    600_000,
  );
});
