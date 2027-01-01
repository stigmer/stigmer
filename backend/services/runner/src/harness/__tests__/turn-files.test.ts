/**
 * The turn's File phase (`turn-context.ts` `mountTurnFiles`): the
 * conversation's Files mounted under `uploads/`, split into this message's
 * and the rest, and the message's images offered to the vision budget.
 *
 * Pinned:
 *  - the mount door is asked only when the session holds a File or the
 *    message carries one; with neither, `uploads/` is still emptied;
 *  - this message's Files come first in the message's order, the rest of
 *    the conversation's after; a document is listed and never shown;
 *  - each message image goes through the vision budget, its bytes read from
 *    where the mount placed them and labelled with that mount path, not the
 *    File's filename, and a degraded one is disclosed by path;
 *  - the budget asks the registry about the model the turn's resolved
 *    settings name, or the registry's default when they name none, never
 *    the model the request asked for, and asks nothing when the message
 *    carries no image;
 *  - an image too long for that model's provider is held back, and for no
 *    other provider's, nor on an engine that makes it smaller itself;
 *  - so is an image of a type that provider does not read.
 *
 * The registry module is doubled at its boundary: this test is about WHICH
 * model is asked and what the phase does with the answer; the budget's
 * decisions over real images are `shared/__tests__/attachment-vision.test.ts`'s,
 * the mount's own rules `shared/__tests__/file-mount.test.ts`'s.
 */

import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { RunSchema, RunStatusSchema, type Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/spec_pb";
import { RunConfigSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/invocation_pb";
import { SessionSchema, type Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { SessionSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/spec_pb";
import { FileResourceSchema, SessionResourceSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/resource_pb";
import { ContentBlockSchema, ContentSourceSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_content_pb";
import { FileMountSchema, type FileMount } from "@stigmer/apis/ai/stigmer/agentic/file/v1/run_files_pb";

vi.mock("../../shared/model-registry.js", async (importOriginal) => ({
  registrySectionOf: (await importOriginal<typeof import("../../shared/model-registry.js")>()).registrySectionOf,
  getDefaultModel: vi.fn(async () => "registry-default-model"),
  getModelVisionCapability: vi.fn(async () => true),
}));

import { getDefaultModel, getModelVisionCapability } from "../../shared/model-registry.js";
import { DEEP_AGENT_VISION_PROFILE, type VisionProfile } from "../../shared/attachment-vision.js";
import { TimingRecorder } from "../../shared/cold-start-timing.js";
import { inputFileLines, visionPromptInfoOf } from "../../shared/prompt-sections.js";
import { getPlatformDir } from "../../shared/workspace/platform-dir.js";
import { newTurnInputs } from "../../shared/inputs-reader.js";
import type { StigmerClient } from "../../client/stigmer-client.js";
import { mockStigmerClient } from "../../__test-utils__/mock-client.js";
import { testConfig } from "../../__test-utils__/config-fixture.js";
import { pngFixture, SMALL_GIF } from "../../__test-utils__/png-fixture.js";
import { TranscriptBuilder } from "../transcript/builder.js";
import { mountMessageFiles, mountTurnFiles, readTurnFiles, type ResolutionDeps } from "../turn-context.js";
import type { TurnInput } from "../types.js";
import { TurnRowsSchema } from "../../gen/turn/ai/stigmer/runner/turn/v1/rows_pb.js";

const PNG = pngFixture(64);
const SESSION_ID = "ses_turn_files";

const served = new Map<string, Buffer>();
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    const body = served.get(new URL(req.url ?? "/", "http://x").pathname);
    res.statusCode = body === undefined ? 404 : 200;
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

let root: string;
let workspace: string;
let originalHome: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "turn-files-"));
  originalHome = process.env.HOME;
  process.env.HOME = join(root, "home");
  workspace = join(root, "ws");
  mkdirSync(workspace, { recursive: true });
  served.clear();
  vi.mocked(getDefaultModel).mockClear();
  vi.mocked(getModelVisionCapability).mockClear();
  vi.mocked(getModelVisionCapability).mockResolvedValue(true);
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  process.env.HOME = originalHome;
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function deps(client: StigmerClient): ResolutionDeps {
  const status = create(RunStatusSchema, {});
  const rows = create(TurnRowsSchema);
  return {
    input: { executionId: "run_1", threadId: "", turnSeq: 0 },
    client,
    config: testConfig(),
    status,
    rows,
    transcript: new TranscriptBuilder("run_1", rows, status),
    artifactStorage: undefined,
    timing: new TimingRecorder(),
    signal: new AbortController().signal,
    heartbeat: () => {},
    enterPhase: () => {},
    reportProgress: async () => {},
    identifyRun: () => {},
    recordReconciled: async () => {},
  };
}

function file(fileId: string, mountPath: string, bytes: Buffer, mimeType: string, filename = mountPath): FileMount {
  served.set(`/${fileId}`, bytes);
  return create(FileMountSchema, {
    fileId,
    mountPath,
    filename,
    mimeType,
    sizeBytes: BigInt(bytes.length),
    url: `${base}/${fileId}?sig=1`,
  });
}

function sessionHolding(fileIds: readonly string[]): Session {
  return create(SessionSchema, {
    spec: create(SessionSpecSchema, {
      resources: fileIds.map((fileId) =>
        create(SessionResourceSchema, { resource: { case: "file", value: create(FileResourceSchema, { fileId }) } }),
      ),
    }),
  });
}

function execution(opts: { readonly messageFiles?: readonly [string, string][]; readonly model?: string; readonly requested?: string } = {}): Run {
  return create(RunSchema, {
    spec: create(RunSpecSchema, opts.requested === undefined ? {} : { runConfig: { modelName: opts.requested } }),
    status: create(RunStatusSchema, {
      ...(opts.model === undefined ? {} : { runConfig: create(RunConfigSchema, { modelName: opts.model }) }),
      messageFiles: (opts.messageFiles ?? []).map(([type, fileId]) =>
        create(ContentBlockSchema, { type, source: create(ContentSourceSchema, { type: "file", fileId }) }),
      ),
    }),
  });
}

async function run(
  client: StigmerClient,
  session: Session,
  exec: Run,
  harness: Exclude<Harness, Harness.UNSPECIFIED> = Harness.STIGMER,
  visionProfile: VisionProfile = DEEP_AGENT_VISION_PROFILE,
) {
  return mountTurnFiles(deps(client), {
    execution: exec,
    session,
    sessionId: SESSION_ID,
    primaryDir: workspace,
    capabilities: { harness, visionProfile },
  });
}

describe("mountTurnFiles", () => {
  it("asks no door when the conversation holds no File, and still empties uploads/", async () => {
    const leftover = join(getPlatformDir(SESSION_ID), "uploads", "dropped.txt");
    mkdirSync(join(leftover, ".."), { recursive: true });
    writeFileSync(leftover, "from an earlier turn");
    const client = mockStigmerClient();

    const files = await run(client, sessionHolding([]), execution());

    expect(client.mountRunFiles).not.toHaveBeenCalled();
    expect(files).toEqual({ message: [], conversation: [], references: [], visionImages: [], visionNotViewable: [] });
    expect(existsSync(leftover)).toBe(false);
    expect(getModelVisionCapability).not.toHaveBeenCalled();
  });

  it("lists this message's Files first, shows its image, and lists a document without showing it", async () => {
    const entries = [
      file("file_old", "old.csv", Buffer.from("a,b"), "text/csv"),
      file("file_doc", "spec.pdf", Buffer.from("%PDF"), "application/pdf"),
      file("file_img", "shot.png", PNG, "image/png"),
    ];
    const client = mockStigmerClient({
      acquireScopedRunnerToken: vi.fn().mockResolvedValue("scoped"),
      mountRunFiles: vi.fn().mockResolvedValue(entries),
    });

    const files = await run(
      client,
      sessionHolding(["file_old", "file_doc", "file_img"]),
      execution({ model: "claude-haiku-4.5", messageFiles: [["image", "file_img"], ["document", "file_doc"]] }),
    );

    expect(client.mountRunFiles).toHaveBeenCalledWith("run_1", "scoped");
    expect(files.message.map((f) => [f.relativePath, f.kind])).toEqual([
      [".stigmer/uploads/shot.png", "image"],
      [".stigmer/uploads/spec.pdf", "document"],
    ]);
    expect(files.conversation.map((f) => f.relativePath)).toEqual([".stigmer/uploads/old.csv"]);
    expect(files.visionImages.map((v) => v.filename)).toEqual(["shot.png"]);
    expect(files.visionNotViewable).toEqual([]);
    expect(getModelVisionCapability).toHaveBeenCalledWith("claude-haiku-4.5");
    expect(getDefaultModel).not.toHaveBeenCalled();
  });

  it("labels a message image with its mount path when the File's filename was taken", async () => {
    const entries = [
      file("file_first", "image.png", PNG, "image/png"),
      file("file_second", "image-2.png", PNG, "image/png", "image.png"),
    ];
    const client = mockStigmerClient({ mountRunFiles: vi.fn().mockResolvedValue(entries) });

    const files = await run(client, sessionHolding(["file_first", "file_second"]), execution({ messageFiles: [["image", "file_second"]] }));

    expect(files.message.map((f) => [f.filename, f.relativePath])).toEqual([["image.png", ".stigmer/uploads/image-2.png"]]);
    expect(files.visionImages.map((v) => v.filename)).toEqual(["image-2.png"]);
  });

  it("discloses a message image the model cannot see by its path", async () => {
    vi.mocked(getModelVisionCapability).mockResolvedValue(false);
    const client = mockStigmerClient({ mountRunFiles: vi.fn().mockResolvedValue([file("file_img", "shot.png", PNG, "image/png")]) });

    const files = await run(client, sessionHolding([]), execution({ model: "blind-model", messageFiles: [["image", "file_img"]] }));

    expect(files.visionImages).toEqual([]);
    expect(files.visionNotViewable).toEqual([{ path: ".stigmer/uploads/shot.png", reason: "model_no_vision" }]);
  });

  it("neither shows nor discloses a message 'image' whose bytes and type are no image", async () => {
    const client = mockStigmerClient({
      mountRunFiles: vi.fn().mockResolvedValue([file("file_txt", "notes.txt", Buffer.from("plain"), "text/plain")]),
    });

    const files = await run(client, sessionHolding([]), execution({ messageFiles: [["image", "file_txt"]] }));

    expect(files.visionImages).toEqual([]);
    expect(files.visionNotViewable).toEqual([]);
  });

  it("asks about the registry's default when the resolved settings name no model, never the requested one", async () => {
    const client = mockStigmerClient({ mountRunFiles: vi.fn().mockResolvedValue([file("file_img", "shot.png", PNG, "image/png")]) });

    await run(client, sessionHolding(["file_img"]), execution({ requested: "requested-model", messageFiles: [["image", "file_img"]] }));

    expect(getDefaultModel).toHaveBeenCalledTimes(1);
    expect(getDefaultModel).toHaveBeenCalledWith("stigmer");
    expect(getModelVisionCapability).toHaveBeenCalledWith("registry-default-model");
    expect(getModelVisionCapability).not.toHaveBeenCalledWith("requested-model");
  });

  it("asks about the turn's own engine's default: Claude's on Claude, the Stigmer harness's on Stigmer", async () => {
    const client = mockStigmerClient({ mountRunFiles: vi.fn().mockResolvedValue([file("file_img", "shot.png", PNG, "image/png")]) });

    await run(client, sessionHolding(["file_img"]), execution({ messageFiles: [["image", "file_img"]] }), Harness.CLAUDE);
    expect(getDefaultModel).toHaveBeenLastCalledWith("claude");
    await run(client, sessionHolding(["file_img"]), execution({ messageFiles: [["image", "file_img"]] }), Harness.STIGMER);
    expect(getDefaultModel).toHaveBeenLastCalledWith("stigmer");
  });

  it("holds back an image too long for the provider of the model the turn runs on, and for no other", async () => {
    const page = file("file_img", "page.png", pngFixture(64, { height: 9000 }), "image/png");
    const client = mockStigmerClient({ mountRunFiles: vi.fn().mockResolvedValue([page]) });
    /** Why the page is not shown on `model`, or `undefined` where it is. */
    const heldBackOn = async (model: string | undefined, visionProfile?: VisionProfile): Promise<string | undefined> => {
      const files = await run(client, sessionHolding([]), execution({ model, messageFiles: [["image", "file_img"]] }), Harness.STIGMER, visionProfile);
      expect(files.visionImages).toHaveLength(files.visionNotViewable.length === 0 ? 1 : 0);
      return files.visionNotViewable[0]?.reason;
    };

    expect(await heldBackOn("claude-haiku-4.5")).toBe("too_long");
    expect(await heldBackOn("anthropic:our-own-name")).toBe("too_long");
    vi.mocked(getDefaultModel).mockResolvedValueOnce("claude-sonnet-4-6");
    expect(await heldBackOn(undefined), "the registry's default").toBe("too_long");
    for (const model of ["gpt-5.6", "gemini-4-carbon", "a-model-of-no-known-provider"]) {
      expect(await heldBackOn(model), model).toBeUndefined();
    }
    expect(await heldBackOn("claude-haiku-4.5", { ...DEEP_AGENT_VISION_PROFILE, resizesImages: true }), "an engine that makes it smaller").toBeUndefined();
  });

  it("holds back a GIF where the provider of that model reads none, and no other type", async () => {
    const images = [
      file("file_gif", "party.gif", SMALL_GIF, "image/gif"),
      file("file_png", "shot.png", PNG, "image/png"),
      file("file_jpeg", "shot.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 2, 0, 3]), "image/jpeg"),
      file("file_webp", "shot.webp", Buffer.from("RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0\x1f\x03\0\x57\x02\0", "latin1"), "image/webp"),
    ];
    const client = mockStigmerClient({ mountRunFiles: vi.fn().mockResolvedValue(images) });
    const on = (model: string) => run(client, sessionHolding([]), execution({ model, messageFiles: images.map(({ fileId }) => ["image", fileId]) }));
    const others = ["image/png", "image/jpeg", "image/webp"];

    for (const model of ["gemini-4-carbon", "google:our-own-name"]) {
      const files = await on(model);
      expect(files.visionImages.map((v) => v.mimeType), model).toEqual(others);
      expect(files.visionNotViewable, model).toEqual([{ path: ".stigmer/uploads/party.gif", reason: "unsupported_format" }]);
      expect(inputFileLines(files, visionPromptInfoOf(files)).vision.join("\n"), model).toContain("resend it as a PNG, JPEG or WebP.");
    }
    for (const model of ["claude-haiku-4.5", "gpt-5.6", "a-model-of-no-known-provider"]) {
      const files = await on(model);
      expect(files.visionImages.map((v) => v.mimeType), model).toEqual(["image/gif", ...others]);
    }
  });

  it("asks nothing of the registry when the message carries no image", async () => {
    const client = mockStigmerClient({ mountRunFiles: vi.fn().mockResolvedValue([file("file_doc", "a.pdf", Buffer.from("%PDF"), "application/pdf")]) });

    const files = await run(client, sessionHolding(["file_doc"]), execution({ messageFiles: [["document", "file_doc"]] }));

    expect(files.message).toHaveLength(1);
    expect(getModelVisionCapability).not.toHaveBeenCalled();
  });
});

describe("mountMessageFiles", () => {
  it("mounts the conversation's Files again and shows a message sent mid-turn its own, as the turn's own are shown", async () => {
    const entries = [
      file("file_old", "old.csv", Buffer.from("a,b"), "text/csv"),
      file("file_img", "late.png", PNG, "image/png"),
    ];
    const client = mockStigmerClient({
      acquireScopedRunnerToken: vi.fn().mockResolvedValue("scoped"),
      mountRunFiles: vi.fn().mockResolvedValue(entries),
    });
    const blocks = [create(ContentBlockSchema, { type: "image", source: create(ContentSourceSchema, { type: "file", fileId: "file_img" }) })];

    const shown = await mountMessageFiles(
      client,
      { executionId: "run_1", execution: execution({ model: "claude-haiku-4.5" }), sessionId: SESSION_ID, workspace: { computer: true, primaryDir: workspace } as TurnInput["workspace"] },
      { harness: Harness.STIGMER, visionProfile: DEEP_AGENT_VISION_PROFILE },
      blocks,
      undefined,
    );

    expect(client.mountRunFiles).toHaveBeenCalledWith("run_1", "scoped");
    expect(shown.message.map((f) => [f.relativePath, f.kind])).toEqual([[".stigmer/uploads/late.png", "image"]]);
    expect(shown.visionImages.map((v) => v.filename)).toEqual(["late.png"]);
    expect(existsSync(join(getPlatformDir(SESSION_ID), "uploads", "old.csv")), "the conversation's other Files stay mounted").toBe(true);
  });

  it("without a computer, extends the turn's reader instead of a disk, and shows the message's image read from the store", async () => {
    const sessionId = "ses_turn_files_nocomputer";
    const old = file("file_old", "old.csv", Buffer.from("a,b"), "text/csv");
    const late = file("file_img", "late.png", PNG, "image/png");
    const client = mockStigmerClient({
      acquireScopedRunnerToken: vi.fn().mockResolvedValue("scoped"),
      mountRunFileSets: vi.fn().mockResolvedValue({ entries: [old, late], outputs: [] }),
    });
    const inputs = newTurnInputs({ org: "org_1", sets: { entries: [old], outputs: [] }, refetch: async () => ({ entries: [old], outputs: [] }) });
    const blocks = [create(ContentBlockSchema, { type: "image", source: create(ContentSourceSchema, { type: "file", fileId: "file_img" }) })];

    const shown = await mountMessageFiles(
      client,
      { executionId: "run_2", execution: execution({ model: "claude-haiku-4.5" }), sessionId, workspace: { computer: false } as TurnInput["workspace"] },
      { harness: Harness.STIGMER, visionProfile: DEEP_AGENT_VISION_PROFILE },
      blocks,
      inputs,
    );

    expect(client.mountRunFileSets).toHaveBeenCalledWith("run_2", "scoped");
    expect(client.mountRunFiles).not.toHaveBeenCalled();
    expect((await inputs.list()).map((input) => input.path).sort(), "the reader holds the message's File").toEqual(["uploads/late.png", "uploads/old.csv"]);
    expect(shown.message.map((f) => [f.relativePath, f.kind])).toEqual([[".stigmer/uploads/late.png", "image"]]);
    expect(shown.visionImages.map((v) => v.filename), "the image is read from the store").toEqual(["late.png"]);
    expect(existsSync(getPlatformDir(sessionId)), "nothing is written for the conversation").toBe(false);
  });
});

describe("readTurnFiles", () => {
  it("lists the conversation's Files without writing them, and shows the message's image read from the store", async () => {
    const doc = file("file_doc", "brief.txt", Buffer.from("brief"), "text/plain");
    const image = file("file_img", "photo.png", PNG, "image/png");
    const client = mockStigmerClient({
      acquireScopedRunnerToken: vi.fn().mockResolvedValue("scoped"),
      mountRunFileSets: vi.fn().mockResolvedValue({ entries: [doc, image], outputs: [] }),
    });
    const sessionId = "ses_read_turn_files";

    const read = await readTurnFiles(deps(client), {
      execution: execution({ model: "claude-haiku-4.5", messageFiles: [["image", "file_img"]] }),
      sessionId,
      capabilities: { harness: Harness.STIGMER, visionProfile: DEEP_AGENT_VISION_PROFILE },
      referenceFiles: undefined,
    });

    expect(read.files.conversation.map((f) => f.relativePath)).toEqual([".stigmer/uploads/brief.txt"]);
    expect(read.files.visionImages.map((v) => v.filename)).toEqual(["photo.png"]);
    expect((await read.inputs.list()).map((input) => input.path).sort()).toEqual(["uploads/brief.txt", "uploads/photo.png"]);
    expect(client.mountRunFiles).not.toHaveBeenCalled();
    expect(existsSync(getPlatformDir(sessionId))).toBe(false);
  });
});
