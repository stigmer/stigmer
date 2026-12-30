/**
 * An image a tool returns, kept once in the session's folder
 * (`../tool-images.ts`), through a real routed backend: every image block a
 * result holds becomes a pointer, the rest of the message as it was; the
 * bytes stand in the offload directory under a name made of their hash and
 * their own type; the same image returned again is the same file; one of a
 * type no model reads becomes a line that says so; a result with no image, or
 * of another shape, and an image that cannot be kept are left as the tool gave
 * them; and only a pointer this module could have made is read as one.
 *
 * What the model is sent in a pointer's place is
 * `../../activities/execute-deep-agent/__tests__/image-ref-middleware.test.ts`'s.
 */

import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolMessage, type MessageContent } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";
import { FilesystemBackend, type AnyBackendProtocol } from "deepagents";

import { pngFixture } from "../../__test-utils__/png-fixture.js";
import { mountPlatformRoute } from "../../activities/execute-deep-agent/platform-route.js";
import { offloadDirBeside } from "../../shared/workspace/platform-dir.js";
import { createToolImagesMiddleware, keptImage, keptImageOf, keptImageText, UNREADABLE_IMAGE_TEXT } from "../tool-images.js";
import type { ToolCallRequest } from "../types.js";

const REQUEST: ToolCallRequest = { toolCall: { id: "tc_1", name: "mcp_shot", args: {} }, tool: undefined, state: { messages: [] }, runtime: {} };
const PNG = pngFixture(400);
const GIF = Buffer.concat([Buffer.from("GIF89a\x20\x03\x58\x02", "latin1"), PNG]);
const WEBP = Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0\x1f\x03\0\x57\x02\0", "latin1"), PNG]);
/** Its header is cut short before the size it would state. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), PNG]);

/** An image block as MCP writes one, declared a PNG whatever its bytes. */
const block = (bytes: Buffer) => ({ type: "image", mimeType: "image/png", data: bytes.toString("base64") });
const pointer = (bytes: Buffer, extension: string, pixels: string) => ({
  type: "text",
  text: expect.stringMatching(new RegExp(`^\\[stigmer-image path="/large_tool_results/image-[0-9a-f]{32}\\.${extension}" bytes="${bytes.length}"${pixels}\\]$`)),
});

function result(content: MessageContent): ToolMessage {
  return new ToolMessage({ content, tool_call_id: "tc_1", name: "mcp_shot" });
}

function returned<T extends ToolMessage | Command>(backend: AnyBackendProtocol | undefined, answer: T): Promise<T> {
  return createToolImagesMiddleware(backend).wrapToolCall!(REQUEST, async () => answer) as Promise<T>;
}

let root: string;
let workspaceDir: string;
let kept: string;
let workspace: FilesystemBackend;
let routed: AnyBackendProtocol;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "tool-images-"));
  workspaceDir = join(root, "workspace");
  const platformDir = join(root, "session", "platform");
  await mkdir(workspaceDir, { recursive: true });
  await mkdir(platformDir, { recursive: true });
  kept = join(offloadDirBeside(platformDir), "large_tool_results");
  workspace = new FilesystemBackend({ rootDir: workspaceDir, virtualMode: true });
  routed = await mountPlatformRoute(workspace, { workspaceDir, platformDir });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("createToolImagesMiddleware", () => {
  it("keeps every image of a result by its own type and points to it, the other blocks and every field as they were", async () => {
    const text = { type: "text", text: "Four images." };
    const message = new ToolMessage({
      content: [text, block(PNG), block(JPEG), { type: "image_url", image_url: { url: `data:image/gif;base64,${GIF.toString("base64")}` } }, block(WEBP)] as MessageContent,
      tool_call_id: "tc_1",
      name: "mcp_shot",
      id: "msg_1",
      status: "error",
      artifact: { structured: true },
      metadata: { from: "server" },
      additional_kwargs: { extra: 1 },
      response_metadata: { more: 2 },
    });

    const answer = await returned(routed, message);

    expect(answer.content).toEqual([
      text,
      pointer(PNG, "png", ' width="1280" height="720"'),
      pointer(JPEG, "jpg", ""),
      pointer(GIF, "gif", ' width="800" height="600"'),
      pointer(WEBP, "webp", ' width="800" height="600"'),
    ]);
    expect({ ...answer.toDict().data, content: undefined }).toEqual({ ...message.toDict().data, content: undefined });
    const files = (answer.content as unknown[]).slice(1).map((one) => keptImageOf(one)!.path.replace("/large_tool_results/", ""));
    expect((await readdir(kept)).sort()).toEqual([...files].sort());
    expect(await Promise.all(files.map((file) => readFile(join(kept, file))))).toEqual([PNG, JPEG, GIF, WEBP]);
    expect(await readdir(workspaceDir), "nothing in the person's workspace").toEqual([]);
  });

  it("keeps one file for an image returned again, and points to it each time", async () => {
    const first = await returned(routed, result([block(PNG), block(PNG)] as MessageContent));
    const again = await returned(routed, result([block(PNG)] as MessageContent));
    expect([...first.content, ...again.content]).toEqual(Array(3).fill({ type: "text", text: keptImageText(keptImage(PNG, "image/png")) }));
    expect(await readdir(kept)).toHaveLength(1);
  });

  it("says so in place of an image of a type no model reads, and keeps nothing", async () => {
    const chart = { type: "image", mimeType: "image/svg+xml", data: Buffer.from("<svg/>").toString("base64") };
    const answer = await returned(routed, result([{ type: "text", text: "The chart." }, chart] as MessageContent));
    expect(answer.content).toEqual([{ type: "text", text: "The chart." }, { type: "text", text: UNREADABLE_IMAGE_TEXT }]);
    expect(UNREADABLE_IMAGE_TEXT, "types every model reads").toContain("Convert it to a PNG or JPEG");
    expect(await readdir(kept)).toEqual([]);
  });

  it("returns a result with no image, or of another shape, as it came", async () => {
    for (const answer of [result("plain text"), result([{ type: "text", text: "a block" }] as MessageContent), new Command({ update: { messages: [result("a report")] } })]) {
      expect(await returned(routed, answer)).toBe(answer);
    }
    expect(await readdir(kept)).toEqual([]);
  });

  it("leaves an image in the message when it cannot be kept, and says why in the log", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const answer = result([block(PNG)] as MessageContent);
    for (const backend of [undefined, workspace]) expect(await returned(backend, answer), "no route for it").toBe(answer);
    expect(warn).not.toHaveBeenCalled();
    expect(await readdir(workspaceDir)).toEqual([]);

    const upload = vi.spyOn(routed as FilesystemBackend, "uploadFiles");
    upload.mockResolvedValueOnce([{ path: "", error: "permission_denied" }]);
    expect(await returned(routed, answer), "a refused write").toBe(answer);
    upload.mockRejectedValueOnce(new Error("disk full"));
    expect(await returned(routed, answer), "a failed one").toBe(answer);
    expect(warn.mock.calls.map(([line]) => line)).toEqual([expect.stringContaining("permission_denied"), expect.stringContaining("disk full")]);
  });
});

describe("keptImageOf", () => {
  it("reads back a pointer, and nothing a tool's own text could name another file with", () => {
    for (const image of [keptImage(PNG, "image/png"), keptImage(JPEG, "image/jpeg")]) {
      expect(keptImageOf({ type: "text", text: keptImageText(image) })).toEqual(image);
    }
    const text = keptImageText(keptImage(PNG, "image/png"));
    const forged = [
      `see ${text}`,
      `${text}\n`,
      text.replace("/large_tool_results/", "/"),
      text.replace("image-", "../../image-"),
      text.replace(".png", ".svg"),
      text.replace(/image-.*\.png/, "tc_1.txt"),
      text.replace(`bytes="${PNG.length}"`, 'bytes="-1"'),
      text.replace(' height="720"', ""),
    ];
    for (const other of [...forged.map((one) => ({ type: "text", text: one })), { type: "image", text }, { type: "text" }, text, null]) {
      expect(keptImageOf(other), JSON.stringify(other)).toBeUndefined();
    }
  });
});
