/**
 * Pins the model-call half of the deep agent's image pointers
 * (../image-ref-middleware.ts), called directly: each pointer in a user
 * message becomes its File's inline block on the request handed on, the
 * request's other messages and blocks are handed on as they are (an
 * assistant's or a tool's text that quotes a pointer, a thread saved
 * before pointers with its data URL); a File the mount does not hold, or
 * whose bytes are no longer an image the cap admits, becomes the removed
 * line; an image too long for the request's own provider becomes the line
 * that says why; a hit is held for the graph's later calls and a miss is
 * not, so a File mounted later is still found. The end-to-end proof through
 * `createDeepAgent` and both checkpointers is vision-input.test.ts, and
 * through the activity hermetic/attached-images.test.ts.
 *
 * And its half for the images tools return: each pointer in a tool's message
 * becomes the image it names or the line that says why not (gone, not the
 * one named, over a limit, of no size that can be read, an older one, a model
 * that cannot see), read once for as long as it is shown; one over a limit or
 * of unknown size takes no place of another; the request's other images leave
 * them less room; and where the provider takes no image in a result, a
 * round's go in one user message after it. The end-to-end proof is
 * hermetic/tool-images.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage, type MessageContent } from "@langchain/core/messages";
import type { AnyBackendProtocol } from "deepagents";

import { pngFixture } from "../../../__test-utils__/png-fixture.js";
import { keptImage, keptImageText, type KeptImage } from "../../../middleware/tool-images.js";
import * as fileMount from "../../../shared/file-mount.js";
import { imageRefText, MAX_VISION_IMAGE_BYTES, toLangChainImageBlock } from "../../../shared/attachment-vision.js";
import { recordChatModelFacts } from "../../../shared/model-facts.js";
import * as modelRegistry from "../../../shared/model-registry.js";
import { IMAGE_REMOVED_TEXT, TOOL_IMAGE_LINE, createImageRefMiddleware, imageTooLongText } from "../image-ref-middleware.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PNG_BLOCK = { type: "image_url", image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } };
const SESSION = "ses_refs_unit";

type Request = { readonly messages: BaseMessage[]; readonly model?: object };
type WrapModelCall = (request: Request, handler: (request: Request) => Promise<Request>) => Promise<Request>;

/** The middleware's model-call wrapper, handing back the request it passed on. */
function wrapperOf(
  options: Partial<Parameters<typeof createImageRefMiddleware>[0]> = { sessionId: SESSION },
  model?: object,
): (messages: BaseMessage[]) => Promise<BaseMessage[]> {
  const wrap = (createImageRefMiddleware({ backend: keeping().backend, ...options }) as unknown as { wrapModelCall: WrapModelCall }).wrapModelCall;
  return async (messages) => (await wrap({ messages, ...(model !== undefined && { model }) }, async (request) => request)).messages;
}

const pathOf = (image: Buffer): string => keptImage(image, "image/png").path;

/** A backend that keeps `images` where `middleware/tool-images.ts` does, and what it was asked for. */
function keeping(...images: Buffer[]) {
  const files = new Map(images.map((image) => [pathOf(image), image]));
  const downloadFiles = vi.fn(async (paths: string[]) =>
    paths.map((path) => (files.has(path) ? { path, content: files.get(path)!, error: null } : { path, content: null, error: "file_not_found" })));
  return { files, downloadFiles, backend: { downloadFiles } as unknown as AnyBackendProtocol };
}

const text = (line: string) => ({ type: "text" as const, text: line });
const pointerTo = (image: Buffer, stated: Partial<KeptImage> = {}) => text(keptImageText({ ...keptImage(image, "image/png"), ...stated }));
const inline = (image: Buffer) => toLangChainImageBlock({ mimeType: "image/png", base64: image.toString("base64") });

function result(callId: string, ...content: object[]): ToolMessage {
  return new ToolMessage({ content: content as MessageContent, tool_call_id: callId, name: "mcp_shot" });
}

/** One round: the model calls a tool, and the tool's result holds `content`. */
function round(callId: string, ...content: object[]): BaseMessage[] {
  return [new AIMessage({ content: "", tool_calls: [{ id: callId, name: "mcp_shot", args: {} }] }), result(callId, ...content)];
}

/** A model the runner built, as far as the middleware reads one. */
function builtModel(provider: "anthropic" | "openai"): object {
  const model = {};
  recordChatModelFacts(model, { provider, providerName: provider, requestModel: "a-model", responseModel: "a-model" });
  return model;
}

function pointerMessage(fileId: string, text = "what is this?"): HumanMessage {
  return new HumanMessage({
    id: "h1",
    content: [
      { type: "text", text: "Image 1: shot.png" },
      { type: "text", text: imageRefText(fileId) },
      { type: "text", text },
    ],
  });
}

let root: string;
let originalHome: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "image-refs-"));
  originalHome = process.env.HOME;
  process.env.HOME = root;
});

afterEach(() => {
  process.env.HOME = originalHome;
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("createImageRefMiddleware", () => {
  it("sends each pointer as its File's inline block, keeping the message's id, label and text", async () => {
    vi.spyOn(fileMount, "readMountedFile").mockResolvedValue(PNG);
    const [sent] = await wrapperOf()([pointerMessage("file_shot")]);
    expect(HumanMessage.isInstance(sent!)).toBe(true);
    expect(sent!.id).toBe("h1");
    expect(sent!.content).toEqual([{ type: "text", text: "Image 1: shot.png" }, PNG_BLOCK, { type: "text", text: "what is this?" }]);
  });

  it("hands on every other message and block as it is", async () => {
    const read = vi.spyOn(fileMount, "readMountedFile").mockResolvedValue(PNG);
    const legacy = new HumanMessage({ content: [{ type: "text", text: "Image 1: old.png" }, PNG_BLOCK, { type: "text", text: "old" }] });
    const quoting = [
      new AIMessage({ content: imageRefText("file_shot") }),
      new ToolMessage({ content: [{ type: "text", text: imageRefText("file_shot") }], tool_call_id: "call_1" }),
      new HumanMessage({ content: `see ${imageRefText("file_shot")}` }),
      legacy,
    ];
    const sent = await wrapperOf()(quoting);
    sent.forEach((message, i) => expect(message).toBe(quoting[i]));
    expect(read).not.toHaveBeenCalled();
  });

  it("shows the removed line for a File the mount does not hold, or whose bytes the cap or the sniff refuse", async () => {
    vi.spyOn(fileMount, "readMountedFile").mockImplementation(async (_session, fileId) => {
      if (fileId === "file_text") return Buffer.from("not an image");
      if (fileId === "file_huge") return Buffer.concat([PNG, Buffer.alloc(MAX_VISION_IMAGE_BYTES)]);
      return undefined;
    });
    for (const fileId of ["file_gone", "file_text", "file_huge"]) {
      const [sent] = await wrapperOf()([pointerMessage(fileId)]);
      expect(sent!.content, fileId).toEqual([
        { type: "text", text: "Image 1: shot.png" },
        { type: "text", text: IMAGE_REMOVED_TEXT },
        { type: "text", text: "what is this?" },
      ]);
    }
  });

  it("holds a File it found for the graph's later calls, and asks again for one it did not", async () => {
    const read = vi.spyOn(fileMount, "readMountedFile").mockResolvedValueOnce(undefined).mockResolvedValue(PNG);
    const call = wrapperOf();
    const [missed] = await call([pointerMessage("file_late")]);
    expect((missed!.content as unknown[])[1]).toEqual({ type: "text", text: IMAGE_REMOVED_TEXT });
    for (let i = 0; i < 3; i += 1) {
      const [sent] = await call([pointerMessage("file_late")]);
      expect((sent!.content as unknown[])[1]).toEqual(PNG_BLOCK);
    }
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledWith(SESSION, "file_late");
  });

  it("says why in place of an image too long for the request's provider, and sends it to any other", async () => {
    const files = {
      page: pngFixture(200, { width: 1280, height: 8001 }),
      wide: pngFixture(200, { width: 8001, height: 720 }),
      fits: pngFixture(200, { width: 8000, height: 8000 }),
      cutShort: pngFixture(20),
    };
    vi.spyOn(fileMount, "readMountedFile").mockImplementation(async (_session, fileId) => files[fileId as keyof typeof files]);
    const sentTo = async (model?: object): Promise<unknown[]> => {
      const sent = await wrapperOf(undefined, model)(Object.keys(files).map((fileId) => pointerMessage(fileId)));
      return sent.map((message) => (message.content as unknown[])[1]);
    };

    expect(await sentTo(builtModel("anthropic"))).toEqual([
      text(imageTooLongText({ width: 1280, height: 8001 })),
      text(imageTooLongText({ width: 8001, height: 720 })),
      inline(files.fits),
      text(imageTooLongText(undefined)),
    ]);
    for (const model of [builtModel("openai"), undefined]) {
      expect(await sentTo(model)).toEqual(Object.values(files).map(inline));
    }
    expect(imageTooLongText({ width: 1280, height: 8001 })).toContain("it is 1280 by 8001 pixels, over the limit of 8000 a side");
    expect(imageTooLongText(undefined)).toContain("its size in pixels could not be read");
  });
});

describe("createImageRefMiddleware, for the images tools return", () => {
  const SHOT = pngFixture(2_000);
  /** What the pointer to an image over the per-image cap states. */
  const OVER_THE_CAP = { byteSize: MAX_VISION_IMAGE_BYTES + 1 };

  it("sends each pointer as the image it names, where it stands, on a sub-agent's graph as well", async () => {
    const message = new ToolMessage({ content: [text("The screen."), pointerTo(SHOT)], tool_call_id: "c1", name: "mcp_shot", id: "m1", status: "error", artifact: { a: 1 } });
    for (const sessionId of [SESSION, undefined]) {
      const [sent] = await wrapperOf({ backend: keeping(SHOT).backend, ...(sessionId !== undefined && { sessionId }) })([message]);
      expect(sent!.content).toEqual([text("The screen."), inline(SHOT)]);
      expect({ ...sent!.toDict().data, content: undefined }).toEqual({ ...message.toDict().data, content: undefined });
    }
    expect(message.content, "the thread's own message is not touched").toEqual([text("The screen."), pointerTo(SHOT)]);
  });

  it("reads an image once for as long as it is shown", async () => {
    const shots = Array.from({ length: 11 }, (_, i) => pngFixture(1_000, { seed: `${i}` }));
    const { backend, downloadFiles } = keeping(...shots);
    const send = wrapperOf({ backend });
    const thread = shots.flatMap((shot, i) => round(`c${i}`, pointerTo(shot)));
    await send(thread.slice(0, 20));
    await send(thread.slice(0, 20));
    expect(downloadFiles).toHaveBeenCalledTimes(10);

    // The eleventh takes the thread over ten: five stay, and are not read again.
    const sent = (await send(thread)).filter((message) => ToolMessage.isInstance(message)).map((message) => message.content);
    expect(downloadFiles).toHaveBeenCalledTimes(11);
    expect(sent).toEqual(shots.map((shot, i) => (i < 6 ? [text(TOOL_IMAGE_LINE.older(pathOf(shot)))] : [inline(shot)])));
    expect(TOOL_IMAGE_LINE.older("/kept.png")).toContain("read_file /kept.png");

    const reopened = await send([...thread, ...round("again", pointerTo(shots[0]!))]);
    expect(reopened.at(-1)!.content).toEqual([inline(shots[0]!)]);
    expect(downloadFiles, "one that left was let go of").toHaveBeenCalledTimes(12);
  });

  it("counts the results of parallel calls as one round, whose images all come before an older one", async () => {
    const shots = Array.from({ length: 11 }, (_, i) => pngFixture(1_000, { seed: `${i}` }));
    const parallel = shots.slice(5).map((shot, i) => result(`p${i}`, pointerTo(shot)));
    const sent = await wrapperOf({ backend: keeping(...shots).backend })([...shots.slice(0, 5).flatMap((shot, i) => round(`c${i}`, pointerTo(shot))), new AIMessage("All six."), ...parallel]);
    expect(sent.filter((message) => ToolMessage.isInstance(message)).map((message) => message.content)).toEqual(
      shots.map((shot, i) => [i < 5 ? text(TOOL_IMAGE_LINE.older(pathOf(shot))) : inline(shot)]),
    );
  });

  it("says why where an image cannot be shown: gone, not the one named, or past a limit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const [gone, swapped, broken, large] = ["gone", "swapped", "broken", "large"].map((seed) => pngFixture(1_000, { seed })) as [Buffer, Buffer, Buffer, Buffer];
    const [tall, wide, longest] = [[1_280, 8_001], [8_001, 720], [8_000, 8_000]].map(([width, height]) => pngFixture(1_000, { width, height })) as [Buffer, Buffer, Buffer];
    const { files, backend, downloadFiles } = keeping(swapped, broken, longest);
    files.set(pathOf(swapped), SHOT);
    files.set(pathOf(broken), Buffer.from("no image"));

    const [sent] = await wrapperOf({ backend })([
      result("c1", pointerTo(gone), pointerTo(swapped), pointerTo(broken), pointerTo(large, OVER_THE_CAP), pointerTo(tall), pointerTo(wide), pointerTo(longest)),
    ]);

    expect(sent!.content).toEqual([
      text(TOOL_IMAGE_LINE.unread),
      text(TOOL_IMAGE_LINE.unread),
      text(TOOL_IMAGE_LINE.unread),
      text(TOOL_IMAGE_LINE.tooLarge(OVER_THE_CAP.byteSize)),
      text(TOOL_IMAGE_LINE.tooLong({ width: 1_280, height: 8_001 }, 8_000)),
      text(TOOL_IMAGE_LINE.tooLong({ width: 8_001, height: 720 }, 8_000)),
      inline(longest),
    ]);
    expect(downloadFiles.mock.calls.flat(2), "one over a limit is not read").toEqual([gone, swapped, broken, longest].map(pathOf));
  });

  it("gives an image over a limit no place among those shown, so it takes none from one the model can see", async () => {
    const tall = pngFixture(1_000, { height: 8_001 });
    const over = Array.from({ length: 10 }, (_, i) => round(`c${i}`, pointerTo(tall), pointerTo(SHOT, OVER_THE_CAP)));
    const sent = await wrapperOf({ backend: keeping(SHOT).backend })([...round("first", pointerTo(SHOT)), ...over.flat()]);
    expect(sent[1]!.content).toEqual([inline(SHOT)]);
  });

  it("shows none whose size cannot be read, for it could be over the limit, and gives it no place either", async () => {
    const { backend, downloadFiles } = keeping(SHOT, PNG);
    const cutShort = Array.from({ length: 10 }, (_, i) => round(`c${i}`, pointerTo(PNG)));
    const sent = await wrapperOf({ backend })([...round("first", pointerTo(SHOT)), ...cutShort.flat()]);
    expect(sent.filter((message) => ToolMessage.isInstance(message)).map((message) => message.content)).toEqual([
      [inline(SHOT)],
      ...cutShort.map(() => [text(TOOL_IMAGE_LINE.noSize)]),
    ]);
    expect(downloadFiles.mock.calls.flat(2)).toEqual([pathOf(SHOT)]);
  });

  it("sends no image for a pointer that states another size, though the image is held", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const send = wrapperOf({ backend: keeping(SHOT).backend });
    for (const call of ["read", "held"]) {
      const [sent] = await send([result("c1", pointerTo(SHOT), pointerTo(SHOT, { byteSize: 1 }), pointerTo(SHOT, { size: { width: 1, height: 1 } }), pointerTo(SHOT, { size: undefined }))]);
      expect(sent!.content, call).toEqual([inline(SHOT), text(TOOL_IMAGE_LINE.unread), text(TOOL_IMAGE_LINE.unread), text(TOOL_IMAGE_LINE.noSize)]);
    }
  });

  it("never takes a request past twenty images, and holds each to a shorter side in one already there", async () => {
    const shots = Array.from({ length: 6 }, (_, i) => pngFixture(1_000, { seed: `${i}`, height: 5_000 }));
    const send = wrapperOf({ backend: keeping(...shots).backend });
    /** What the results are sent as beside `others` images of the person's. */
    const beside = async (others: number): Promise<unknown[]> =>
      (await send([new HumanMessage({ content: Array.from({ length: others }, () => PNG_BLOCK) }), ...shots.flatMap((shot, i) => round(`c${i}`, pointerTo(shot)))]))
        .filter((message) => ToolMessage.isInstance(message)).flatMap((message) => message.content as unknown[]);

    expect(await beside(14)).toEqual(shots.map(inline));
    expect(await beside(17), "room for three").toEqual(shots.map((shot, i) => (i < 3 ? text(TOOL_IMAGE_LINE.older(pathOf(shot))) : inline(shot))));
    expect(await beside(20), "room for none").toEqual(shots.map(() => text(TOOL_IMAGE_LINE.noRoom)));
    expect(await beside(21)).toEqual(shots.map(() => text(TOOL_IMAGE_LINE.tooLong({ width: 1_280, height: 5_000 }, 3_000))));
  });

  it("shows none to a model the registry says cannot see, and all to one it does not know", async () => {
    const sees = vi.spyOn(modelRegistry, "getModelVisionCapability").mockResolvedValueOnce(false).mockResolvedValueOnce(undefined);
    const { backend, downloadFiles } = keeping(SHOT);
    const send = wrapperOf({ backend }, builtModel("anthropic"));
    expect((await send([result("c1", pointerTo(SHOT))]))[0]!.content).toEqual([text(TOOL_IMAGE_LINE.blindModel)]);
    expect(downloadFiles).not.toHaveBeenCalled();
    expect((await send([result("c1", pointerTo(SHOT))]))[0]!.content).toEqual([inline(SHOT)]);
    expect(sees).toHaveBeenCalledWith("a-model");
  });

  it("puts a round's images in one user message after its results, where the provider takes none in a result", async () => {
    vi.spyOn(modelRegistry, "getModelVisionCapability").mockResolvedValue(true);
    const old = pngFixture(1_000, { seed: "saved before pointers" });
    const parallel = new AIMessage({ content: "", tool_calls: ["c1", "c2", "c3"].map((id) => ({ id, name: "mcp_shot", args: {} })) });
    const unreadable = result("c2", { type: "image", mimeType: "image/svg+xml", data: Buffer.from("<svg/>").toString("base64") });
    const thread = [
      new HumanMessage({ content: [PNG_BLOCK] }),
      parallel,
      result("c1", text("One."), pointerTo(SHOT)),
      unreadable,
      result("c3", { type: "image", mimeType: "image/jpeg", data: old.toString("base64") }, pointerTo(SHOT)),
      new AIMessage({ content: "Next." }),
      ...round("c4", pointerTo(old)),
    ];
    const model = builtModel("openai");

    const sent = await wrapperOf({ backend: keeping(SHOT).backend }, model)(thread);

    expect(sent.map((message) => message.getType())).toEqual(["human", "ai", "tool", "tool", "tool", "human", "ai", "ai", "tool"]);
    const after = text(TOOL_IMAGE_LINE.after);
    expect([sent[2]!.content, sent[4]!.content]).toEqual([[text("One."), after], [after, after]]);
    expect(sent[5]!.content).toEqual([
      text(TOOL_IMAGE_LINE.lead),
      text("From mcp_shot (c1):"), inline(SHOT),
      text("From mcp_shot (c3):"), inline(old),
      text("From mcp_shot (c3):"), inline(SHOT),
    ]);
    expect(sent[8]!.content, "a line that is not shown stays in the result").toEqual([text(TOOL_IMAGE_LINE.unread)]);
    for (const i of [0, 1, 3]) expect(sent[i]).toBe(thread[i]);

    expect((await wrapperOf({ backend: keeping(SHOT).backend }, builtModel("anthropic"))(thread)).map((message) => message.getType())).toEqual(thread.map((message) => message.getType()));
  });
});
