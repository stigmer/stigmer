/**
 * Pins the model-call half of the deep agent's image pointers
 * (../image-ref-middleware.ts), called directly: each pointer in a user
 * message becomes its File's inline block on the request handed on, the
 * request's other messages and blocks are handed on as they are (an
 * assistant's or a tool's text that quotes a pointer, a thread saved
 * before pointers with its data URL); a File the mount does not hold, or
 * whose bytes are no longer an image the cap admits, becomes the removed
 * line; an image too long for the request's own provider, or of a type it
 * does not read, becomes the line that says why; a hit is held for the
 * graph's later calls and a miss is not, so a File mounted later is still
 * found. The end-to-end proof through `createDeepAgent` and both
 * checkpointers is vision-input.test.ts, and through the activity
 * hermetic/attached-images.test.ts.
 *
 * And its half for the images tools return: each pointer in a tool's message
 * becomes the image it names or the line that says why not (gone, not the
 * one named, over a limit, of no size that can be read, of a type the
 * provider does not read, an older one, a model that cannot see), read once
 * for as long as it is shown; one over a limit, of unknown size or of such a
 * type takes no place of another; the request's other images leave them less
 * room; and where the provider takes no image in a result, a round's go in
 * one user message after it. The end-to-end proof is
 * hermetic/tool-images.test.ts.
 *
 * And what holds for both kinds where the provider refuses a long image among
 * more than twenty: a request carries the newest of them, never more than
 * twenty, in place of each older one is a line that says so and where the
 * agent opens it, and the ten images after that only add to the request. The
 * images of the newest message stay, and the tools' since have the room beside
 * them. A File held back is not read, and one that is gone or a tool's image
 * over a limit takes no place. Any other provider is sent all of a person's.
 * The end-to-end proof is hermetic/attached-images.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage, type MessageContent } from "@langchain/core/messages";
import type { AnyBackendProtocol } from "deepagents";

import { pngFixture, SMALL_GIF } from "../../../__test-utils__/png-fixture.js";
import { keptImage, keptImageText, type KeptImage } from "../../../middleware/tool-images.js";
import * as fileMount from "../../../shared/file-mount.js";
import { imageRefText, MAX_VISION_IMAGE_BYTES, toLangChainImageBlock } from "../../../shared/attachment-vision.js";
import type { TurnInputFiles } from "../../../shared/inputs-reader.js";
import { LLM_PROVIDERS, type LlmProvider } from "../../../shared/llm-proxy.js";
import { recordChatModelFacts } from "../../../shared/model-facts.js";
import * as modelRegistry from "../../../shared/model-registry.js";
import { IMAGE_REMOVED_TEXT, TOOL_IMAGE_LINE, createImageRefMiddleware, imageTooLongText, olderImageText } from "../image-ref-middleware.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PNG_BLOCK = { type: "image_url", image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } };
const GIF_BLOCK = { type: "image_url", image_url: { url: `data:image/gif;base64,${SMALL_GIF.toString("base64")}` } };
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
function builtModel(provider: LlmProvider): object {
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

    const { imageTypes } = LLM_PROVIDERS.anthropic;
    expect(await sentTo(builtModel("anthropic"))).toEqual([
      text(imageTooLongText({ width: 1280, height: 8001 }, imageTypes)),
      text(imageTooLongText({ width: 8001, height: 720 }, imageTypes)),
      inline(files.fits),
      text(imageTooLongText(undefined, imageTypes)),
    ]);
    for (const model of [builtModel("openai"), undefined]) {
      expect(await sentTo(model)).toEqual(Object.values(files).map(inline));
    }
    expect(imageTooLongText({ width: 1280, height: 8001 }, imageTypes)).toContain("it is 1280 by 8001 pixels, over the limit of 8000 a side");
    expect(imageTooLongText(undefined, imageTypes)).toContain("its size in pixels could not be read");
    expect(imageTooLongText(undefined, imageTypes)).toContain("ask the user for a smaller PNG, JPEG, WebP or GIF of it");
    expect(imageTooLongText(undefined, LLM_PROVIDERS.google.imageTypes)).toContain("ask the user for a smaller PNG, JPEG or WebP of it");
  });

  it("says why in place of a GIF where the request's provider reads none, inline or not, and sends it to any other", async () => {
    const shot = pngFixture(200);
    vi.spyOn(fileMount, "readMountedFile").mockImplementation(async (_session, fileId) => (fileId === "file_gif" ? SMALL_GIF : shot));
    const savedBeforePointers = new HumanMessage({ content: [text("Image 1: old.gif"), GIF_BLOCK] as MessageContent });
    const thread = [pointerMessage("file_gif"), savedBeforePointers, pointerMessage("file_shot")];
    const sentTo = async (model?: object): Promise<unknown[]> => (await wrapperOf(undefined, model)(thread)).map((message) => (message.content as unknown[])[1]);

    const line = text("(This image is not shown: it is a GIF, which this model cannot read. If you need it, ask the user for a PNG or JPEG of it.)");
    expect(await sentTo(builtModel("google"))).toEqual([line, line, inline(shot)]);
    for (const model of [builtModel("anthropic"), builtModel("openai"), undefined]) {
      expect(await sentTo(model)).toEqual([GIF_BLOCK, GIF_BLOCK, inline(shot)]);
    }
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

  it("shows no GIF where the provider reads none, inline or not, and gives it no place, and shows it to any other", async () => {
    vi.spyOn(modelRegistry, "getModelVisionCapability").mockResolvedValue(true);
    const kept = keptImage(SMALL_GIF, "image/gif");
    const { files, backend, downloadFiles } = keeping(SHOT);
    files.set(kept.path, SMALL_GIF);
    const gifs = Array.from({ length: 10 }, (_, i) => round(`c${i}`, text(keptImageText(kept))));
    const notKept = round("c10", { type: "image", mimeType: "image/gif", data: SMALL_GIF.toString("base64") });

    const sent = await wrapperOf({ backend }, builtModel("google"))([...round("first", pointerTo(SHOT)), ...gifs.flat(), ...notKept]);
    const line = text("(This image is not shown: it is a GIF, which this model cannot read. Convert it to a PNG or JPEG, or ask for one.)");
    expect(sent.filter((message) => ToolMessage.isInstance(message)).map((message) => message.content)).toEqual([[text(TOOL_IMAGE_LINE.after)], ...[...gifs, notKept].map(() => [line])]);
    expect(sent.filter((message) => HumanMessage.isInstance(message)).map((message) => message.content)).toEqual([[text(TOOL_IMAGE_LINE.lead), text("From mcp_shot (first):"), inline(SHOT)]]);
    expect(downloadFiles.mock.calls.flat(2), "a GIF is not even read").toEqual([pathOf(SHOT)]);

    const [, shown] = await wrapperOf({ backend }, builtModel("anthropic"))(gifs[0]!);
    expect(shown!.content).toEqual([GIF_BLOCK]);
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

describe("createImageRefMiddleware, for a provider that refuses a long image among more than twenty", () => {
  const photo = (n: number): Buffer => pngFixture(200, { seed: `photo ${n}` });
  const shot = (n: number): Buffer => pngFixture(200, { seed: `shot ${n}` });
  const numbers = (first: number, last: number): number[] => Array.from({ length: last - first + 1 }, (_, i) => first + i);

  /** The person's message with the photos `ns`, `inPlace` of each what the thread holds or a request sends. */
  const photos = (ns: readonly number[], inPlace: (n: number) => object = (n) => text(imageRefText(`file_${n}`))): HumanMessage =>
    new HumanMessage({ content: [...ns.flatMap((n, i) => [text(`Image ${i + 1}: photo-${n}.png`), inPlace(n)]), text("Look.")] as MessageContent });
  const shown = (n: number): object => inline(photo(n));
  const heldBack = (n: number): object => text(olderImageText(`.stigmer/uploads/photo-${n}.png`));
  const removed = (): object => text(IMAGE_REMOVED_TEXT);
  /** One message with each of the photos from `first` to `last`. */
  const each = (first: number, last: number): HumanMessage[] => numbers(first, last).map((n) => photos([n]));
  /** What a request sends for them, where only those from `newest` on are shown. */
  const eachSent = (first: number, last: number, newest = first): unknown[] => numbers(first, last).map((n) => photos([n], n < newest ? heldBack : shown).content);

  const contentsOf = (messages: readonly BaseMessage[]): unknown[] => messages.map((message) => message.content);
  const resultsOf = (messages: readonly BaseMessage[]): unknown[] => contentsOf(messages.filter((message) => ToolMessage.isInstance(message)));

  /** The conversation's photos from `first` to `last` on its mount. */
  function mounted(last: number, first = 1) {
    const files = new Map(numbers(first, last).map((n) => [`file_${n}`, n]));
    const read = vi.spyOn(fileMount, "readMountedFile").mockImplementation(async (_session, fileId) => (files.has(fileId) ? photo(files.get(fileId)!) : undefined));
    const paths = vi.spyOn(fileMount, "mountedFilePaths").mockResolvedValue(new Map([...files].map(([fileId, n]) => [fileId, `.stigmer/uploads/photo-${n}.png`])));
    return { read, paths };
  }

  /** Sends a thread to such a provider, from a graph whose tools returned `images`. */
  const sendTo = (...images: Buffer[]) => wrapperOf({ sessionId: SESSION, backend: keeping(...images).backend }, builtModel("anthropic"));

  beforeEach(() => {
    vi.spyOn(modelRegistry, "getModelVisionCapability").mockResolvedValue(true);
  });

  it("sends the newest ten at the twenty-first and says where each other one is, and sends any other provider all", async () => {
    const { read, paths } = mounted(21);
    expect(contentsOf(await sendTo()(each(1, 21)))).toEqual(eachSent(1, 21, 12));
    expect(read.mock.calls.map(([, fileId]) => fileId), "one held back is not read").toEqual(numbers(12, 21).map((n) => `file_${n}`));
    expect(olderImageText("the/path.png")).toBe("(This image is no longer shown: only the newest are. To see it again, read_file the/path.png.)");

    paths.mockClear();
    expect(contentsOf(await sendTo()(each(1, 20)))).toEqual(eachSent(1, 20));
    for (const model of [builtModel("openai"), undefined]) {
      expect(contentsOf(await wrapperOf(undefined, model)(each(1, 21)))).toEqual(eachSent(1, 21));
    }
    expect(paths, "looked up only where one is held back").not.toHaveBeenCalled();
  });

  it("only adds to the request for the ten after it, so the provider reads its prompt cache", async () => {
    mounted(32);
    const send = sendTo();
    let before = contentsOf(await send(each(1, 21)));
    for (const last of numbers(22, 31)) {
      const sent = contentsOf(await send(each(1, last)));
      expect(sent).toEqual([...before, ...eachSent(last, last)]);
      before = sent;
    }
    expect(contentsOf(await send(each(1, 32)))).toEqual(eachSent(1, 32, 23));
  });

  it("counts the tools' images with the person's, those of parallel calls as one round", async () => {
    mounted(16);
    const shots = numbers(1, 8).map(shot);
    const send = sendTo(...shots);

    const shotsFirst = await send([...shots.flatMap((image, i) => round(`c${i}`, pointerTo(image))), ...each(1, 13)]);
    expect(resultsOf(shotsFirst)).toEqual(shots.map((image) => [text(TOOL_IMAGE_LINE.older(pathOf(image)))]));
    expect(contentsOf(shotsFirst.slice(16))).toEqual(eachSent(1, 13, 4));

    const parallel = shots.slice(0, 6);
    const photosFirst = await send([...each(1, 16), new AIMessage("All six."), ...parallel.map((image, i) => result(`p${i}`, pointerTo(image)))]);
    expect(contentsOf(photosFirst.slice(0, 16))).toEqual(eachSent(1, 16, 13));
    expect(resultsOf(photosFirst)).toEqual(parallel.map((image) => [inline(image)]));
  });

  it("keeps the photos of the message the agent works on while its screenshots come in", async () => {
    mounted(15);
    const shots = numbers(1, 9).map(shot);
    const send = sendTo(...shots);
    /** The rounds that returned the first `count` screenshots. */
    const taken = (count: number): BaseMessage[] => shots.slice(0, count).flatMap((image, i) => round(`c${i}`, pointerTo(image)));

    const older = await send([photos(numbers(1, 5)), photos(numbers(6, 15)), ...taken(6)]);
    expect(contentsOf(older.slice(0, 2))).toEqual([photos(numbers(1, 5), heldBack).content, photos(numbers(6, 15), shown).content]);
    expect(resultsOf(older)).toEqual(shots.slice(0, 6).map((image) => [inline(image)]));

    const twelve = await send([photos(numbers(1, 12)), ...taken(9)]);
    expect(twelve[0]!.content).toEqual(photos(numbers(1, 12), shown).content);
    expect(resultsOf(twelve), "the ninth passes the room beside them").toEqual(
      shots.map((image, i) => [i < 5 ? text(TOOL_IMAGE_LINE.older(pathOf(image))) : inline(image)]),
    );
  });

  it("says there is no room while the newest message's photos fill the request, as `read_file` could show no other", async () => {
    mounted(23);
    const [before, since] = [shot(1), shot(2)];
    const send = sendTo(before, since);
    const noRoom = (): object => text(TOOL_IMAGE_LINE.noRoom);
    /** A photo and a screenshot, a message with `count` photos, one with none, and a screenshot. */
    const thread = (count: number): BaseMessage[] =>
      [photos([22]), ...round("before", pointerTo(before)), photos(numbers(1, count)), new HumanMessage("And now?"), ...round("since", pointerTo(since))];

    const filled = await send(thread(20));
    expect(contentsOf([filled[0]!, filled[3]!])).toEqual([photos([22], noRoom).content, photos(numbers(1, 20), shown).content]);
    expect(resultsOf(filled)).toEqual([[noRoom()], [noRoom()]]);

    const next = await send([...thread(20), photos([23])]);
    expect(resultsOf(next), "a newer message leaves room").toEqual([before, since].map((image) => [text(TOOL_IMAGE_LINE.older(pathOf(image)))]));
    const past = await send(thread(21));
    expect(past[0]!.content, "so does one that passes the limit by itself").toEqual(photos([22], heldBack).content);
    expect(resultsOf(past)).toEqual([[text(TOOL_IMAGE_LINE.older(pathOf(before)))], [inline(since)]]);
  });

  it("counts an image still inline in the thread as well, and has no path to say for it", async () => {
    const notKept = numbers(1, 6).flatMap((n) => round(`c${n}`, { type: "image", mimeType: "image/png", data: shot(n).toString("base64") }));
    const made = new AIMessage({ content: [shown(0)] as MessageContent });
    const thread = [made, ...numbers(1, 15).map((n) => photos([n], shown)), ...notKept];
    for (const sessionId of [SESSION, undefined]) {
      const sent = await wrapperOf({ ...(sessionId !== undefined && { sessionId }) }, builtModel("anthropic"))(thread);
      expect(sent[0], "the model's own message is not touched").toBe(made);
      expect(contentsOf(sent.slice(1, 12))).toEqual(numbers(1, 11).map((n) => photos([n], () => text(olderImageText())).content));
      expect(sent.slice(12), "the newest ten stand as they are").toEqual(thread.slice(12));
    }
    expect(olderImageText()).toBe("(This image is no longer shown: only the newest are.)");
  });

  it("names no path that does not end as an image's, which `read_file` would open as text", () => {
    for (const path of ["uploads/shot.PNG", "uploads/a.b/photo.jpeg"]) expect(olderImageText(path)).toContain(`read_file ${path}.)`);
    for (const path of ["uploads/shot", "uploads/photo.jfif", "uploads/a.png/photo"]) expect(olderImageText(path)).toBe(olderImageText());
  });

  it("gives no place to a File the conversation dropped or a tool's image over a limit, so neither takes one from an image the model can see", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mounted(10);
    expect(contentsOf(await sendTo()(each(1, 21)))).toEqual([...eachSent(1, 10), ...numbers(11, 21).map((n) => photos([n], removed).content)]);

    const tall = pngFixture(200, { height: 8_001 });
    const over = numbers(1, 11).flatMap((n) => round(`c${n}`, pointerTo([tall, PNG][n % 2]!)));
    const sent = await sendTo()([...each(1, 10), ...over]);
    expect(contentsOf(sent.slice(0, 10))).toEqual(eachSent(1, 10));
    expect(resultsOf(sent)).toEqual(numbers(1, 11).map((n) => [text([TOOL_IMAGE_LINE.tooLong({ width: 1_280, height: 8_001 }, 8_000), TOOL_IMAGE_LINE.noSize][n % 2]!)]));
  });

  it("sends no File the conversation dropped while the turn worked, though an earlier call showed it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mounted(10);
    const send = sendTo();
    expect(contentsOf(await send(each(1, 10)))).toEqual(eachSent(1, 10));

    mounted(26, 11);
    expect(contentsOf(await send(each(1, 26)))).toEqual([...numbers(1, 10).map((n) => photos([n], removed).content), ...eachSent(11, 26)]);
  });

  it("says where the turn's own inputs hold an older one, in a conversation without a computer", async () => {
    const { paths } = mounted(0);
    const inputs: TurnInputFiles = {
      list: async () => numbers(1, 21).map((n) => ({ path: `uploads/photo-${n}.png`, size: 200, fileId: `file_${n}`, mimeType: "image/png" })),
      read: async (path) => photo(Number(/\d+/.exec(path)![0])),
    };
    const sent = await wrapperOf({ sessionId: SESSION, inputs }, builtModel("anthropic"))(each(1, 21));
    expect(contentsOf(sent)).toEqual(eachSent(1, 21, 12));
    expect(paths).not.toHaveBeenCalled();
  });
});
