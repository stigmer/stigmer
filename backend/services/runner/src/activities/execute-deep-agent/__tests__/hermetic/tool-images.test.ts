/**
 * Hermetic: an image a tool returns, through the whole `ExecuteDeepAgent`
 * activity on the durable (sqlite) checkpointer (stigmer#3102).
 *
 * Before a tool's image was a pointer in the thread
 * (`middleware/tool-images.ts`), one of 60,000 bytes or more never reached
 * the model: deepagents moved the result to a text file, measured by its
 * base64, and the model read "Tool result too large" while the person's row
 * showed the image. A smaller one, and one of any size that `read_file`
 * opened, was saved again with every step after it.
 *
 * Pinned, for an MCP server's image over real HTTP, for one `read_file`
 * opens, for a sub-agent's, and in a conversation without a computer:
 *  - every model call after the tool ran is shown the image, whole;
 *  - no save of the run holds any of its base64, not only the two saves the
 *    saver keeps;
 *  - the person's row shows it as before;
 *  - a later message of the conversation is still shown it, read back from
 *    where it was kept.
 *
 * The scripted model converts nothing: what each provider's own client makes
 * of these messages is `../tool-image-requests.test.ts`'s.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { create } from "@bufbuild/protobuf";
import { ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { FileMountSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/run_files_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";

vi.mock("../../../../shared/model-client.js", async () =>
  (await import("../../__test-utils__/scripted-model-module.js")).scriptedModelClientModule(),
);
vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { ScriptedClock, createHermeticEnvironment, type HermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { HttpMcpServer } from "../../../../__test-utils__/http-mcp-server.js";
import { mintedDownload } from "../../../../__test-utils__/minted-download.js";
import { stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import { pngFixture } from "../../../../__test-utils__/png-fixture.js";
import { SqliteCheckpointRows } from "../../../../shared/checkpointer/sqlite-saver.js";
import {
  beginDeepAgentScenario,
  continueDeepAgentScenario,
  deepAgentExecutionRecord,
  runDeepAgentTurn,
  sessionWorkspaceDir,
  type DeepAgentScenario,
} from "../../__test-utils__/hermetic-deep-agent.js";
import type { ScriptedToolCall, ScriptedTurn } from "../../__test-utils__/scripted-model.js";

/** What the model was sent, one entry a call. */
type Calls = (readonly BaseMessage[])[];

const SHOT = "call-shot";

/** Plays `calls` one a round, then answers; every transcript it is asked with goes to `seen`. */
function playing(calls: readonly ScriptedToolCall[], seen: Calls): (transcript: readonly BaseMessage[]) => ScriptedTurn {
  return (transcript) => {
    seen.push(transcript);
    const done = new Set(transcript.map((message) => (ToolMessage.isInstance(message) ? message.tool_call_id : undefined)));
    const next = calls.find((call) => !done.has(call.id));
    return next === undefined ? { text: "Done." } : { toolCalls: [next] };
  };
}

/** Whether the result of the call that took the image shows all of `image` in this transcript. */
function shows(transcript: readonly BaseMessage[], image: Buffer): boolean {
  const result = transcript.find((message) => ToolMessage.isInstance(message) && message.tool_call_id === SHOT);
  return JSON.stringify(result?.content ?? "").includes(`"url":"data:image/png;base64,${image.toString("base64")}"`);
}

describe("ExecuteDeepAgent hermetic — an image a tool returns", () => {
  let env: HermeticEnvironment;
  let registry: ReturnType<typeof stubRegistryFetch>;
  let checkpoints: MockInstance<SqliteCheckpointRows["putRow"]>;
  let writes: MockInstance<SqliteCheckpointRows["putWriteRows"]>;
  let screen = pngFixture(1_000);
  const clock = new ScriptedClock();
  const camera = new HttpMcpServer([{ name: "screenshot", description: "Shows the screen.", inputSchema: { type: "object", properties: {} } }], async () => [
    { type: "text", text: "The screen now." },
    { type: "image", data: screen.toString("base64"), mimeType: "image/png" },
  ]);

  beforeAll(async () => {
    await camera.start();
    env = createHermeticEnvironment();
    registry = stubRegistryFetch({ localOrigins: [camera.url] });
    clock.install();
  });

  afterAll(async () => {
    clock.uninstall();
    registry.restore();
    env.dispose();
    await camera.stop();
  });

  beforeEach(() => {
    clock.reset();
    checkpoints = vi.spyOn(SqliteCheckpointRows.prototype, "putRow");
    writes = vi.spyOn(SqliteCheckpointRows.prototype, "putWriteRows");
  });

  afterEach(() => vi.restoreAllMocks());

  /** How many of the saves made so far hold a part of `image`; there must have been some. */
  function savesHolding(image: Buffer): number {
    const part = image.toString("base64").slice(400, 500);
    const saved = [...checkpoints.mock.calls.map(([row]) => row.checkpoint), ...writes.mock.calls.flatMap(([, rows]) => rows.map((row) => row.value))];
    expect(saved.length).toBeGreaterThan(0);
    return saved.filter((bytes) => Buffer.from(bytes).includes(part)).length;
  }

  async function completes(scenario: DeepAgentScenario): Promise<void> {
    await runDeepAgentTurn(scenario);
    expect(scenario.record.persistedPhases.at(-1), scenario.record.lastFullStatus?.error).toBe(RunPhase.RUN_COMPLETED);
  }

  const cameraServer = () => ({ name: "camera", url: `${camera.url}/mcp` });
  const takeShot: ScriptedToolCall = { id: SHOT, name: "mcp__camera__screenshot", args: {} };
  const ls = (id: string): ScriptedToolCall => ({ id, name: "ls", args: { path: "/" } });

  it.each([20_000, 100_000])("shows the model an MCP tool's image of %i bytes on every later call, as the person's row does, and saves none of it", async (byteSize) => {
    screen = pngFixture(byteSize);
    const seen: Calls = [];
    const record = deepAgentExecutionRecord({ message: "Look at the screen.", mcpServers: [cameraServer()] });
    const scenario = beginDeepAgentScenario({ env, clock, record, checkpointer: "sqlite", script: () => playing([takeShot, ls("ls-1"), ls("ls-2")], seen) });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });

    await completes(scenario);

    expect(seen.map((transcript) => shows(transcript, screen))).toEqual([false, true, true, true]);
    expect(JSON.stringify(seen[1]), "the tool's own text stands beside it").toContain("The screen now.");
    expect(record.toolCalls()[0]!.outputRef).toMatchObject({ isImage: true, mimeType: "image/png" });
    expect(savesHolding(screen)).toBe(0);
  });

  it("shows a sub-agent's model the image its own tool returned, and saves none of it", async () => {
    screen = pngFixture(100_000);
    const seen: Calls = [];
    const record = deepAgentExecutionRecord({ message: "Have the screen checked.", mcpServers: [cameraServer()] });
    const task: ScriptedToolCall = { id: "call-task", name: "task", args: { description: "Check the screen.", subagent_type: "general-purpose" } };
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      checkpointer: "sqlite",
      // Only the root is offered `task`.
      script: (tools) => (tools.includes("task") ? playing([task], []) : playing([takeShot, ls("ls-1")], seen)),
    });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });

    await completes(scenario);

    expect(seen.map((transcript) => shows(transcript, screen))).toEqual([false, true, true]);
    expect(savesHolding(screen)).toBe(0);
  });

  it.each([
    { where: "with a computer", computer: Computer.UNSPECIFIED, path: "/shot.png" },
    { where: "without one", computer: Computer.NONE, path: "/.stigmer/uploads/shot.png" },
  ])("shows a megabyte `read_file` opened in a conversation $where, again for a later message, and saves none of it", async ({ computer, path }) => {
    const image = pngFixture(1_000_000);
    const { url, sizeBytes } = mintedDownload(image);
    const upload = create(FileMountSchema, { fileId: "file_shot", mountPath: "shot.png", filename: "shot.png", mimeType: "image/png", sizeBytes, url });
    const clientOverrides = { mountRunFileSets: async () => ({ entries: [upload], outputs: [] }) };
    const open: ScriptedToolCall = { id: SHOT, name: "read_file", args: { file_path: path } };
    const seen: Calls = [];
    const first = beginDeepAgentScenario({
      env,
      clock,
      record: deepAgentExecutionRecord({ message: "Look at the image.", computer }),
      checkpointer: "sqlite",
      clientOverrides,
      script: () => playing([open, ls("ls-1")], seen),
    });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });
    writeFileSync(join(sessionWorkspaceDir(env), "shot.png"), image);

    await completes(first);
    await completes(continueDeepAgentScenario(first, {
      record: deepAgentExecutionRecord({ message: "What was on it?", computer, executionId: "run_hermetic_0002" }),
      clientOverrides,
      script: () => playing([open, ls("ls-1"), ls("ls-2")], seen),
    }));

    expect(seen.map((transcript) => shows(transcript, image)), "three calls for the first message, two for the second").toEqual([false, true, true, true, true]);
    expect(savesHolding(image)).toBe(0);
  });
});
