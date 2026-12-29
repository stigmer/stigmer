/**
 * Hermetic: an image a person attaches whose side is longer than its model's
 * provider takes, through the whole `ExecuteDeepAgent` activity on the
 * durable (sqlite) checkpointer.
 *
 * Anthropic refuses the whole request for an image over 8,000 pixels a side,
 * not the image alone. A screenshot of a long page passes that at a megabyte,
 * well under the cap on bytes, and its pointer stays in the thread. So every
 * later message of the conversation failed as well, whatever it asked.
 *
 * Pinned:
 *  - on such a provider the model is not sent the image and is told so, in
 *    the message it came with, and the run goes on;
 *  - on a provider that takes it, the model is sent it whole;
 *  - a thread that already holds one, saved on a model that takes it, goes on
 *    on a model that does not: the model reads a line in the image's place,
 *    and is sent the image again once the conversation is back on the first.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "@bufbuild/protobuf";
import type { BaseMessage } from "@langchain/core/messages";
import { FileMountSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/run_files_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ContentBlockSchema, ContentSourceSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_content_pb";
import { Computer } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { FileResourceSchema, SessionResourceSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/resource_pb";

vi.mock("../../../../shared/model-client.js", async () =>
  (await import("../../__test-utils__/scripted-model-module.js")).scriptedModelClientModule(),
);
vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { ScriptedClock, createHermeticEnvironment, type ExecutionRecord, type HermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { mintedDownload } from "../../../../__test-utils__/minted-download.js";
import { stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import { pngFixture } from "../../../../__test-utils__/png-fixture.js";
import {
  beginDeepAgentScenario,
  continueDeepAgentScenario,
  deepAgentExecutionRecord,
  runDeepAgentTurn,
  type DeepAgentScenario,
} from "../../__test-utils__/hermetic-deep-agent.js";

/** A model whose provider refuses the request for a long image, and one whose provider takes it. */
const REFUSES = "claude-haiku-4.5";
const TAKES = "gpt-5.6";

const PAGE = pngFixture(20_000, { width: 1280, height: 9000 });
const NOT_SHOWN = "(This image is not shown: it is 1280 by 9000 pixels, over the limit of 8000 a side.";

describe("ExecuteDeepAgent hermetic — an image a person attaches that is too long for a provider", () => {
  let env: HermeticEnvironment;
  let registry: ReturnType<typeof stubRegistryFetch>;
  const clock = new ScriptedClock();

  beforeAll(() => {
    env = createHermeticEnvironment();
    registry = stubRegistryFetch();
    clock.install();
  });

  afterAll(() => {
    clock.uninstall();
    registry.restore();
    env.dispose();
  });

  beforeEach(() => clock.reset());

  const { url, sizeBytes } = mintedDownload(PAGE);
  const upload = create(FileMountSchema, { fileId: "file_page", mountPath: "page.png", filename: "page.png", mimeType: "image/png", sizeBytes, url });
  /** The conversation's one File, asked for with a computer and without one. */
  const clientOverrides = { mountRunFiles: async () => [upload], mountRunFileSets: async () => ({ entries: [upload], outputs: [] }) };

  /** One message of the conversation, on `modelName`; the first carries the page, which is the conversation's File from then on. */
  function messageOf(number: number, modelName: string, computer = Computer.UNSPECIFIED): ExecutionRecord {
    const resources = [create(SessionResourceSchema, { resource: { case: "file", value: create(FileResourceSchema, { fileId: "file_page" }) } })];
    const record = deepAgentExecutionRecord({ message: `Message ${number}.`, modelName, computer, resources, executionId: `run_hermetic_000${number}` });
    if (number === 1) {
      record.status!.messageFiles = [create(ContentBlockSchema, { type: "image", source: create(ContentSourceSchema, { type: "file", fileId: "file_page" }) })];
    }
    return record;
  }

  /** Runs the message and answers what its one model call was sent, as text. */
  async function sentIn(open: (script: () => (transcript: readonly BaseMessage[]) => { text: string }) => DeepAgentScenario): Promise<string> {
    const calls: string[] = [];
    const scenario = open(() => (transcript) => {
      calls.push(JSON.stringify(transcript.map((message) => message.content)));
      return { text: "Seen." };
    });
    await runDeepAgentTurn(scenario);
    expect(scenario.record.persistedPhases.at(-1), scenario.record.lastFullStatus?.error).toBe(RunPhase.RUN_COMPLETED);
    expect(calls).toHaveLength(1);
    return calls[0]!;
  }

  const bytesOf = (image: Buffer): string => `data:image/png;base64,${image.toString("base64")}`;

  it.each([
    { where: "with a computer", computer: Computer.UNSPECIFIED },
    { where: "without one", computer: Computer.NONE },
  ])("tells a model whose provider refuses it, and shows it to any other, in a conversation $where", async ({ computer }) => {
    const first = (modelName: string) => sentIn((script) => beginDeepAgentScenario({ env, clock, record: messageOf(1, modelName, computer), checkpointer: "sqlite", clientOverrides, script }));

    const refused = await first(REFUSES);
    expect(refused).not.toContain(bytesOf(PAGE));
    expect(refused).toContain("NOT VIEWABLE INLINE: `.stigmer/uploads/page.png` (over 8000 pixels a side).");

    const taken = await first(TAKES);
    expect(taken).toContain(bytesOf(PAGE));
    expect(taken).toContain("Attached inline and visible to you, in order: 1. page.png");
  });

  it("goes on with a thread that already holds one, on a model of either kind", async () => {
    let previous!: DeepAgentScenario;
    const sent: string[] = [];
    for (const [at, modelName] of [TAKES, REFUSES, TAKES].entries()) {
      const record = messageOf(at + 1, modelName);
      sent.push(await sentIn((script) => {
        previous = at === 0
          ? beginDeepAgentScenario({ env, clock, record, checkpointer: "sqlite", clientOverrides, script })
          : continueDeepAgentScenario(previous, { record, clientOverrides, script });
        return previous;
      }));
    }

    expect(sent.map((call) => call.includes(bytesOf(PAGE)))).toEqual([true, false, true]);
    expect(sent.map((call) => call.includes(NOT_SHOWN))).toEqual([false, true, false]);
  });
});
