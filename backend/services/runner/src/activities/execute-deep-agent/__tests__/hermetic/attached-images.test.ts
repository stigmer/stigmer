/**
 * Hermetic: an image a person attaches that its model's provider refuses, one
 * with a longer side than it takes or a GIF, through the whole
 * `ExecuteDeepAgent` activity on the durable (sqlite) checkpointer.
 *
 * Anthropic refuses the whole request for an image over 8,000 pixels a side,
 * not the image alone. A screenshot of a long page passes that at a megabyte,
 * well under the cap on bytes, and its pointer stays in the thread. So every
 * later message of the conversation failed as well, whatever it asked. In a
 * request of more than twenty images the limit is 3,000 pixels, which most
 * phone photos pass, so a conversation's twenty-first image did the same.
 * Google reads no GIF and refuses the whole request for one, with the same end.
 *
 * Pinned:
 *  - on such a provider the model is not sent the image and is told so, in
 *    the message it came with, and the run goes on;
 *  - on a provider that takes it, the model is sent it whole;
 *  - a thread that already holds one, saved on a model that takes it, goes on
 *    on a model that does not: the model reads a line in the image's place,
 *    and is sent the image again once the conversation is back on the first;
 *  - at a conversation's twenty-first image, on such a provider, the older
 *    ones leave together. Where each was, the model reads that only the newest
 *    are shown and the path of its file, and `read_file` opens it from that
 *    path as it is written. On any other provider the model is sent them all;
 *  - a Gemini model is not sent a GIF, of its own message or already in the
 *    thread, and is told why. On any other provider the model is sent it.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "@bufbuild/protobuf";
import type { BaseMessage } from "@langchain/core/messages";
import { FileMountSchema, type FileMount } from "@stigmer/apis/ai/stigmer/agentic/file/v1/run_files_pb";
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
import { pngFixture, SMALL_GIF } from "../../../../__test-utils__/png-fixture.js";
import {
  beginDeepAgentScenario,
  continueDeepAgentScenario,
  deepAgentExecutionRecord,
  runDeepAgentTurn,
  type DeepAgentScenario,
} from "../../__test-utils__/hermetic-deep-agent.js";
import type { ScriptedTurn } from "../../__test-utils__/scripted-model.js";

/** A model whose provider refuses the request for a long image, and one whose provider takes it. */
const REFUSES = "claude-haiku-4.5";
const TAKES = "gpt-5.6";
/** A model whose provider refuses the request for a GIF, as neither of the others does. */
const GEMINI = "google:gemini-3-flash";

const PAGE = pngFixture(20_000, { width: 1280, height: 9000 });
const NOT_SHOWN = "(This image is not shown: it is 1280 by 9000 pixels, over the limit of 8000 a side.";

/** The conversation's File of an image, as the server answers it. */
function fileOf(mountPath: string, image: Buffer): FileMount {
  return create(FileMountSchema, { fileId: `file_${mountPath.replace(".png", "")}`, mountPath, filename: mountPath, mimeType: "image/png", ...mintedDownload(image) });
}

/** A conversation's Files, asked for with a computer and without one. */
const holding = (files: readonly FileMount[]) => ({
  mountRunFiles: async () => [...files],
  mountRunFileSets: async () => ({ entries: [...files], outputs: [] }),
});

const WITH_AND_WITHOUT_A_COMPUTER = [
  { where: "with a computer", computer: Computer.UNSPECIFIED },
  { where: "without one", computer: Computer.NONE },
];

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

  const page = fileOf("page.png", PAGE);
  const clientOverrides = holding([page]);

  /** One message, on `modelName`, of a conversation whose Files are then `files`; it carries `own` of them, and the page's conversation carries it in the first. */
  function messageOf(number: number, modelName: string, computer = Computer.UNSPECIFIED, files = [page], own = number === 1 ? files : []): ExecutionRecord {
    const resources = files.map(({ fileId }) => create(SessionResourceSchema, { resource: { case: "file", value: create(FileResourceSchema, { fileId }) } }));
    const record = deepAgentExecutionRecord({ message: `Message ${number}.`, modelName, computer, resources, executionId: `run_hermetic_000${number}` });
    record.status!.messageFiles = own.map(({ fileId }) => create(ContentBlockSchema, { type: "image", source: create(ContentSourceSchema, { type: "file", fileId }) }));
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

  /** What the model of each message of one conversation was sent, message by message; the first carries `files`. */
  async function sentOn(models: readonly string[], files: FileMount[], computer?: Computer): Promise<string[]> {
    let scenario: DeepAgentScenario | undefined;
    const sent: string[] = [];
    for (const [at, modelName] of models.entries()) {
      sent.push(await sentIn((script) => {
        const options = { record: messageOf(at + 1, modelName, computer, files), clientOverrides: holding(files), script };
        scenario = scenario === undefined ? beginDeepAgentScenario({ env, clock, checkpointer: "sqlite", ...options }) : continueDeepAgentScenario(scenario, options);
        return scenario;
      }));
    }
    return sent;
  }

  const bytesOf = (image: Buffer): string => `data:image/png;base64,${image.toString("base64")}`;

  it.each(WITH_AND_WITHOUT_A_COMPUTER)("tells a model whose provider refuses it, and shows it to any other, in a conversation $where", async ({ computer }) => {
    const first = (modelName: string) => sentIn((script) => beginDeepAgentScenario({ env, clock, record: messageOf(1, modelName, computer), checkpointer: "sqlite", clientOverrides, script }));

    const refused = await first(REFUSES);
    expect(refused).not.toContain(bytesOf(PAGE));
    expect(refused).toContain("NOT VIEWABLE INLINE: `.stigmer/uploads/page.png` (over 8000 pixels a side).");

    const taken = await first(TAKES);
    expect(taken).toContain(bytesOf(PAGE));
    expect(taken).toContain("Attached inline and visible to you, in order: 1. page.png");
  });

  it("goes on with a thread that already holds one, on a model of either kind", async () => {
    const sent = await sentOn([TAKES, REFUSES, TAKES], [page]);

    expect(sent.map((call) => call.includes(bytesOf(PAGE)))).toEqual([true, false, true]);
    expect(sent.map((call) => call.includes(NOT_SHOWN))).toEqual([false, true, false]);
  });

  it.each(WITH_AND_WITHOUT_A_COMPUTER)("holds a GIF back from a Gemini model, its own message's or the thread's, and shows it to any other, in a conversation $where", async ({ computer }) => {
    const party = create(FileMountSchema, { fileId: "file_party", mountPath: "party.gif", filename: "party.gif", mimeType: "image/gif", ...mintedDownload(SMALL_GIF) });
    const gif = `data:image/gif;base64,${SMALL_GIF.toString("base64")}`;

    const [own] = await sentOn([GEMINI], [party], computer);
    expect(own).not.toContain(gif);
    expect(own).toContain("NOT VIEWABLE INLINE: `.stigmer/uploads/party.gif` (unsupported format).");
    const askedFor = /ask the user to resend it as a ([^.]+)\./.exec(own!)?.[1];
    expect(askedFor).toContain("PNG");
    expect(askedFor, "a type this model reads").not.toContain("GIF");

    const sent = await sentOn([TAKES, GEMINI, TAKES], [party], computer);
    expect(sent.map((call) => call.includes(gif))).toEqual([true, false, true]);
    expect(sent.map((call) => call.includes("(This image is not shown: it is a GIF, which this model cannot read."))).toEqual([false, true, false]);
  });

  it.each(WITH_AND_WITHOUT_A_COMPUTER)("shows only the newest of twenty-one to a model whose provider refuses so many, and all to any other, in a conversation $where", async ({ computer }) => {
    const photos = Array.from({ length: 21 }, (_, i) => pngFixture(2_000, { width: 4032, height: 3024, seed: `photo ${i + 1}` }));
    const files = photos.map((photo, i) => fileOf(`photo-${i + 1}.png`, photo));

    /** What each call for the third message was sent, as text: the first two carry ten of the photos each. The model opens the first file a line names. */
    async function sentForTheLast(modelName: string): Promise<string[]> {
      let scenario: DeepAgentScenario | undefined;
      let calls: string[] = [];
      for (const [at, held] of [10, 20, 21].entries()) {
        calls = [];
        const script = () => (transcript: readonly BaseMessage[]): ScriptedTurn => {
          calls.push(JSON.stringify(transcript.map((message) => message.content)));
          const older = /read_file (\S+)\.\)/.exec(calls[0]!);
          return older === null || calls.length > 1 ? { text: "Seen." } : { toolCalls: [{ id: "call-open", name: "read_file", args: { file_path: older[1] } }] };
        };
        const record = messageOf(at + 1, modelName, computer, files.slice(0, held), files.slice(at * 10, held));
        const options = { record, clientOverrides: holding(files.slice(0, held)), script };
        scenario = scenario === undefined ? beginDeepAgentScenario({ env, clock, checkpointer: "sqlite", ...options }) : continueDeepAgentScenario(scenario, options);
        await runDeepAgentTurn(scenario);
        expect(scenario.record.persistedPhases.at(-1), scenario.record.lastFullStatus?.error).toBe(RunPhase.RUN_COMPLETED);
      }
      return calls;
    }
    /** The numbers of the photos a call was sent. */
    const shownIn = (call: string): number[] => photos.flatMap((photo, i) => (call.includes(bytesOf(photo)) ? [i + 1] : []));
    const all = photos.map((_, i) => i + 1);

    const [limited, opened] = await sentForTheLast(REFUSES);
    expect(shownIn(limited!)).toEqual(all.slice(11));
    expect(all.filter((n) => limited!.includes(`(This image is no longer shown: only the newest are. To see it again, read_file .stigmer/uploads/photo-${n}.png.)`))).toEqual(all.slice(0, 11));
    expect(shownIn(opened!), "the first one, opened again").toEqual([1, ...all.slice(11)]);

    const unlimited = await sentForTheLast(TAKES);
    expect(unlimited.map(shownIn)).toEqual([all]);
    expect(unlimited[0]).not.toContain("no longer shown");
  });
});
