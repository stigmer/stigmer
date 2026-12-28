/**
 * Hermetic: an image a person attaches whose side is longer than the provider
 * takes, through the whole `ExecuteClaude` activity on the real engine.
 *
 * The provider refuses the whole request for one, so the Stigmer harness
 * holds it back (`execute-deep-agent/__tests__/hermetic/attached-images.test.ts`).
 * This engine is given it: it makes a large image smaller itself, so the model
 * still sees it (`claude-capabilities.ts` `resizesImages`). That is the
 * engine's own doing, measured on SDK 0.3.311. If a bump of it turns this
 * test red, take the flag away, and the image is held back here as well.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { create } from "@bufbuild/protobuf";
import { FileMountSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/run_files_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ContentBlockSchema, ContentSourceSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_content_pb";

vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { ScriptedClock, createHermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { mintedDownload } from "../../../../__test-utils__/minted-download.js";
import { blackPng } from "../../../../__test-utils__/png-fixture.js";
import { imageSize, isTooLong, type AnthropicContentBlock } from "../../../../shared/attachment-vision.js";
import { anthropicText } from "../../__test-utils__/claude-wire.js";
import { claudeExecutionRecord, claudeScenarioFile } from "../../__test-utils__/hermetic-claude.js";

const env = createHermeticEnvironment();
const clock = new ScriptedClock();
const file = claudeScenarioFile(env, clock);

describe("ExecuteClaude hermetic — an image a person attaches that is too long for the provider", () => {
  beforeAll(() => file.start());
  afterAll(() => file.stop());

  it("reaches the model, made smaller by the engine itself", async () => {
    const page = blackPng(1280, 9000);
    expect(isTooLong(imageSize(page, "image/png"))).toBe(true);
    const { url, sizeBytes } = mintedDownload(page);
    const upload = create(FileMountSchema, { fileId: "file_page", mountPath: "page.png", filename: "page.png", mimeType: "image/png", sizeBytes, url });
    const record = claudeExecutionRecord({ message: "What is on this page?" });
    record.status!.messageFiles = [create(ContentBlockSchema, { type: "image", source: create(ContentSourceSchema, { type: "file", fileId: "file_page" }) })];

    await file.run(record, () => anthropicText("Nothing."), { clientOverrides: { mountRunFiles: async () => [upload] } });

    expect(record.persistedPhases.at(-1), record.lastFullStatus?.error).toBe(RunPhase.RUN_COMPLETED);
    const [call] = file.wire().conversations;
    const { messages } = call!.body as { readonly messages: readonly { readonly content: string | readonly AnthropicContentBlock[] }[] };
    const sizes = messages.flatMap(({ content }) => (typeof content === "string" ? [] : content)).flatMap((block) =>
      block.type === "image" ? [imageSize(Buffer.from(block.source.data, "base64"), block.source.media_type)] : [],
    );
    expect(sizes).toHaveLength(1);
    expect(isTooLong(sizes[0]), JSON.stringify(sizes)).toBe(false);
  });
});
