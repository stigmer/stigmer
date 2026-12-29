/**
 * Composed-server round trips for eval runs whose cases come from the
 * agent's own evals: a real server over a temp SQLite store with no engine
 * behind it, evals pushed as the CLI pushes them and agents created as the
 * CLI creates them.
 *
 * Pins: create stamps the agent's evals in `status.evals` (their id and
 * the digest of their current version, or of the version a tag or a
 * digest names) and plans their cases' tries, whether the agent attaches a
 * plugin or none; an eval run that names no case source runs them beside
 * the plugins it runs today; named twice at one version (a tag and its
 * digest) they are stamped once, and at two versions they are refused; the
 * agent's evals beside a plugin case source run both. Create refuses them
 * named on an agent that has none, and at a version they do not hold; and
 * an agent with no plugin and no evals still has nothing whose cases could
 * run.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Client, Transport } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { claudePlugin } from "@stigmer/plugin-package/testing";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalRunCommandController } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/command_pb";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PluginCommandController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/command_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { writeArchive } from "../../../archive/write.js";
import { loadConfig } from "../../../boot/config.js";
import { composeServer } from "../../../boot/compose.js";
import type { ComposedServer } from "../../../boot/compose.js";
import { createLogger } from "../../../boot/logger.js";
import { seedOrganizations } from "../../organization/__tests__/support.js";
import {
  EVAL_RUN_AGENT_EVALS_TWO_VERSIONS_MESSAGE,
  EVAL_RUN_NO_AGENT_EVALS_MESSAGE,
  EVAL_RUN_NO_CASE_SOURCES_MESSAGE,
  evalRunAgentEvalsVersionMessage,
} from "../constants.js";

const silentLogger = createLogger({ level: "error", pretty: false, write: () => {} });
const API_VERSION = "agentic.stigmer.ai/v1";
const ORG = "acme";
const encoder = new TextEncoder();
const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply names the 30-day window.\n";

let dir: string;
let server: ComposedServer;
let pushes: Client<typeof EvalCommandController>;
let plugins: Client<typeof PluginCommandController>;
let agents: Client<typeof AgentCommandController>;
let evalRuns: Client<typeof EvalRunCommandController>;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "eval-run-eval-source-"));
  server = await composeServer({
    config: loadConfig({
      STIGMER_MODEL_REGISTRY_REFRESH: "off",
      // No engine: 127.0.0.1:1 is deterministically closed.
      TEMPORAL_HOST_PORT: "127.0.0.1:1",
      DB_PATH: path.join(dir, "stigmer.db"),
      ARTIFACT_LOCAL_BASE_PATH: path.join(dir, "artifacts"),
      STORAGE_PATH: path.join(dir, "storage"),
    }),
    logger: silentLogger,
    portOverride: 0,
    host: "127.0.0.1",
  });
  const port = await server.start();
  const transport: Transport = createGrpcTransport({ baseUrl: `http://127.0.0.1:${port}` });
  await seedOrganizations(transport, [ORG]);
  pushes = createClient(EvalCommandController, transport);
  plugins = createClient(PluginCommandController, transport);
  agents = createClient(AgentCommandController, transport);
  evalRuns = createClient(EvalRunCommandController, transport);
});

afterAll(async () => {
  await server.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

let counter = 0;

/** An evals/ folder of `cases` cases, each with one judged check. */
function folder(cases: number): Uint8Array {
  const files: Record<string, string> = {};
  for (let index = 1; index <= cases; index++) {
    files[`case-${index}/prompt.md`] = `Can I return item ${index}?\n`;
    files[`case-${index}/graders/judge.md`] = JUDGE;
  }
  return writeArchive(Object.entries(files).map(([filePath, content]) => ({ path: filePath, bytes: encoder.encode(content) })));
}

function digestOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function agentWith(attached: ReadonlyArray<Plugin> = []): Promise<Agent> {
  counter += 1;
  return agents.create({
    apiVersion: API_VERSION,
    kind: "Agent",
    metadata: { name: `Support Desk ${counter}`, org: ORG },
    spec: {
      instructions: "You answer support tickets for the shop, politely.",
      plugins: attached.map((plugin) => ({ kind: ApiResourceKind.plugin, slug: plugin.metadata!.slug })),
    },
  });
}

function agentEvals(version = "") {
  return { source: { case: "agentEvals" as const, value: { version } } };
}

/** Pushes a folder as the agent's evals' next version, prepared against the one before. */
async function pushTo(agent: Agent, artifact: Uint8Array, replaces = "", tag = ""): Promise<string> {
  const pushed = await pushes.push({
    agent: { kind: ApiResourceKind.agent, org: ORG, id: agent.metadata!.id },
    artifact,
    replaces,
    tag,
  });
  return pushed.status?.digest ?? "";
}

function evalRunOf(agent: Agent, spec: Record<string, unknown>) {
  return {
    apiVersion: API_VERSION,
    kind: "EvalRun",
    metadata: { org: ORG },
    spec: { subject: { case: "agentId" as const, value: agent.metadata!.id }, maxCostUsd: 5, runs: 1, ...spec },
  };
}

async function refusal(promise: Promise<unknown>): Promise<ConnectError> {
  try {
    await promise;
  } catch (error) {
    return ConnectError.from(error);
  }
  throw new Error("expected a refusal");
}

describe("eval run with the agent's own evals: create", () => {
  it("marks file checks on push and plans tries only for the reply case on an agent without a computer", async () => {
    const agent = await agentWith();
    const artifact = writeArchive([
      { path: "reply/prompt.md", bytes: encoder.encode("Explain the refund policy.") },
      { path: "reply/graders/judge.md", bytes: encoder.encode(JUDGE) },
      { path: "report/prompt.md", bytes: encoder.encode("Explain the policy and write a report.") },
      { path: "report/graders/judge.md", bytes: encoder.encode(JUDGE) },
      { path: "report/graders/output.md", bytes: encoder.encode("---\ntype: file_exists\npath: report.md\n---\n") },
    ]);
    const pushed = await pushes.push({ agent: { kind: ApiResourceKind.agent, id: agent.metadata!.id }, artifact });
    expect(pushed.status?.cases.map((c) => [c.caseName, c.checksFiles])).toEqual([
      ["reply", false],
      ["report", true],
    ]);
    const created = await evalRuns.create(evalRunOf(agent, { runs: 3 }));
    expect(created.status?.triesTotal).toBe(3);
  });

  it("stamps the evals' current version and plans their cases on an agent with no plugin, by default or named", async () => {
    const agent = await agentWith();
    const v1 = folder(2);
    await pushTo(agent, v1);
    const byDefault = await evalRuns.create(evalRunOf(agent, {}));
    const named = await evalRuns.create(evalRunOf(agent, { cases: [agentEvals(), agentEvals()] }));

    for (const created of [byDefault, named]) {
      expect(created.status?.plugins).toEqual([]);
      expect(created.status?.evals.map((block) => [block.evalDigest, block.notRunReason])).toEqual([[digestOf(v1), ""]]);
      expect(created.status?.evals[0]?.evalId).toMatch(/^evs_/);
      expect(created.status?.triesTotal).toBe(2);
    }
  });

  it("stamps the version a tag or a digest names", async () => {
    const agent = await agentWith();
    const stable = folder(1);
    const first = await pushTo(agent, stable, "", "stable");
    const next = folder(3);
    await pushTo(agent, next, first);

    const byTag = await evalRuns.create(evalRunOf(agent, { cases: [agentEvals("stable")] }));
    expect(byTag.status?.evals.map((block) => block.evalDigest)).toEqual([digestOf(stable)]);
    expect(byTag.status?.triesTotal).toBe(1);
    const byDigest = await evalRuns.create(evalRunOf(agent, { cases: [agentEvals(digestOf(next))] }));
    expect(byDigest.status?.evals.map((block) => block.evalDigest)).toEqual([digestOf(next)]);
    expect(byDigest.status?.triesTotal).toBe(3);
  });

  it("stamps the evals named at one version twice once, and refuses them named at two versions", async () => {
    const agent = await agentWith();
    const stable = folder(1);
    const first = await pushTo(agent, stable, "", "stable");
    await pushTo(agent, folder(2), first);

    const once = await evalRuns.create(evalRunOf(agent, { cases: [agentEvals("stable"), agentEvals(digestOf(stable))] }));
    expect(once.status?.evals.map((block) => block.evalDigest)).toEqual([digestOf(stable)]);
    expect(once.status?.triesTotal).toBe(1);

    const twice = await refusal(evalRuns.create(evalRunOf(agent, { cases: [agentEvals("stable"), agentEvals()] })));
    expect(twice.code).toBe(Code.InvalidArgument);
    expect(twice.rawMessage).toBe(EVAL_RUN_AGENT_EVALS_TWO_VERSIONS_MESSAGE);
  });

  it("runs the agent's evals beside a plugin, named or by default, and only the plugin when named alone", async () => {
    counter += 1;
    const plugin = await plugins.push({
      org: ORG,
      artifact: writeArchive(
        [...claudePlugin({ name: `desk-${counter}`, version: "1.0.0", files: { "evals/answers/prompt.md": "Hi.\n", "evals/answers/graders/judge.md": JUDGE } }).entries()].map(
          ([filePath, content]) => ({ path: filePath, bytes: typeof content === "string" ? encoder.encode(content) : content }),
        ),
      ),
    });
    const agent = await agentWith([plugin]);
    await pushTo(agent, folder(1));
    const pluginSource = { source: { case: "plugin" as const, value: { kind: ApiResourceKind.plugin, slug: plugin.metadata!.slug } } };

    const named = await evalRuns.create(evalRunOf(agent, { cases: [pluginSource, agentEvals()] }));
    const byDefault = await evalRuns.create(evalRunOf(agent, {}));
    for (const created of [named, byDefault]) {
      expect(created.status?.plugins.map((block) => block.notRunReason)).toEqual([""]);
      expect(created.status?.evals.map((block) => block.notRunReason)).toEqual([""]);
      expect(created.status?.triesTotal).toBe(2);
    }

    const pluginOnly = await evalRuns.create(evalRunOf(agent, { cases: [pluginSource] }));
    expect(pluginOnly.status?.evals).toEqual([]);
    expect(pluginOnly.status?.triesTotal).toBe(1);
  });

  it("refuses the evals named on an agent that has none, and at a version they do not hold", async () => {
    const agent = await agentWith();
    const none = await refusal(evalRuns.create(evalRunOf(agent, { cases: [agentEvals()] })));
    expect(none.code).toBe(Code.InvalidArgument);
    expect(none.rawMessage).toBe(EVAL_RUN_NO_AGENT_EVALS_MESSAGE);

    await pushTo(agent, folder(1));
    const noVersion = await refusal(evalRuns.create(evalRunOf(agent, { cases: [agentEvals("beta")] })));
    expect(noVersion.code).toBe(Code.InvalidArgument);
    expect(noVersion.rawMessage).toBe(evalRunAgentEvalsVersionMessage("beta"));
  });

  it("still refuses an agent with no plugin and no evals", async () => {
    const agent = await agentWith();
    const error = await refusal(evalRuns.create(evalRunOf(agent, {})));
    expect(error.code).toBe(Code.FailedPrecondition);
    expect(error.rawMessage).toBe(EVAL_RUN_NO_CASE_SOURCES_MESSAGE);
  });
});
