/**
 * An image a tool returns, kept once: its bytes go to the session's folder
 * and the tool's message holds a pointer to them (stigmer/stigmer#3102).
 *
 * WHY
 * ---
 * The graph's state is its checkpoint, saved on every step, so an image held
 * in a tool's message was written again with every step after it. And
 * deepagents moves any result over 80,000 characters to a text file, an
 * image counted by its base64, so an image of 60,000 bytes or more never
 * reached the model: it read "Tool result too large" while the person's row
 * showed the image. A person's own images have been pointers since #3087
 * (`shared/attachment-vision.ts`); this is the same marker for a tool's.
 *
 * WHERE THE BYTES ARE KEPT
 * ------------------------
 * Through the graph's own file backend, beside the long results
 * `tool-truncation.ts` keeps: under deepagents' offload root, which
 * `platform-route.ts` routes to the session's offload directory, and a
 * conversation without a computer to the runner's artifact storage
 * (`computerless-files.ts`). Not the artifact the person's row shows: the
 * runner makes that one after the result is in the thread, of a result's
 * first image only, and the agent host, where the model is called, cannot
 * read it. The name is the hash of the bytes ({@link keptImage}), so an
 * image returned again is the same file (in artifact storage, one for each
 * turn that returns it), a call run again writes its own file again, and a
 * reader can tell a file that is not the one named.
 *
 * WHICH IMAGES
 * ------------
 * Those of any tool, an MCP server's and `read_file`'s among them: each block
 * the person's row takes for an image (`status-offload.ts` `imageFromBlock`).
 * Whether the model is shown it is decided at the call, not here. One whose
 * bytes are no type a model reads, an SVG for one, becomes a line that says
 * so ({@link UNREADABLE_IMAGE_TEXT}): a provider refuses the request that
 * holds it, and so every later one. A backend that does not route the offload
 * root, or a failed write, leaves the image in the message as the tool gave
 * it. Only a tool's own message is read: the engine's tools that answer with
 * a `Command` instead, `task` among them, answer in text.
 *
 * PLACEMENT
 * ---------
 * Right inside the truncation, so that it and deepagents' own offload measure
 * the pointer; outside the approval gate, so a hook that runs after the tool
 * still reads what the tool returned.
 *
 * What the model is sent in a pointer's place is
 * `execute-deep-agent/image-ref-middleware.ts`'s.
 */

import { createHash } from "node:crypto";
import { ToolMessage, type MessageContent } from "@langchain/core/messages";
import type { AnyBackendProtocol } from "deepagents";

import { DEEPAGENTS_OFFLOAD_ROOT, routesOffloads, type PlatformRoutedBackend } from "../activities/execute-deep-agent/platform-route.js";
import { imageSize, sniffImageMime, type ImageSize, type VisionMimeType } from "../shared/attachment-vision.js";
import { extFromMime, imageFromBlock } from "../shared/status-offload.js";
import type { StigmerMiddleware } from "./types.js";

/** An image a tool returned, as the thread points to it. */
export interface KeptImage {
  /** Where the graph's backend keeps its bytes. */
  readonly path: string;
  readonly byteSize: number;
  /** Its size in pixels, where its header states one. */
  readonly size?: ImageSize;
}

/** What the model reads where an image of a type it cannot be shown was. */
export const UNREADABLE_IMAGE_TEXT = "(This image is not shown: it is not a PNG, JPEG, WebP or GIF. Convert it to a PNG or JPEG, or ask for one.)";

/** One block of a message's content. */
type ContentBlock = Exclude<MessageContent, string>[number];

/**
 * A pointer block's whole text, and nothing else. The path is one only
 * {@link keptImage} makes, so a tool whose own text spells a pointer can
 * name nothing but an image this session kept.
 */
const KEPT_IMAGE_TEXT = new RegExp(
  `^\\[stigmer-image path="(${DEEPAGENTS_OFFLOAD_ROOT}image-[0-9a-f]{32}\\.(?:png|jpg|gif|webp))" bytes="([0-9]+)"(?: width="([0-9]+)" height="([0-9]+)")?\\]$`,
);

/** The text of the pointer block that names `image`. */
export function keptImageText({ path, byteSize, size }: KeptImage): string {
  const pixels = size === undefined ? "" : ` width="${size.width}" height="${size.height}"`;
  return `[stigmer-image path="${path}" bytes="${byteSize}"${pixels}]`;
}

/** The image a pointer block names, or undefined for any other block. */
export function keptImageOf(block: unknown): KeptImage | undefined {
  if (typeof block !== "object" || block === null) return undefined;
  const { type, text } = block as { readonly type?: unknown; readonly text?: unknown };
  const match = type === "text" && typeof text === "string" ? KEPT_IMAGE_TEXT.exec(text) : null;
  if (match === null) return undefined;
  const [, path, bytes, width, height] = match;
  return { path: path!, byteSize: Number(bytes), ...(width !== undefined && { size: { width: Number(width), height: Number(height) } }) };
}

/** How an image is pointed to: by a path its bytes and their type make, and by its size, in bytes and in pixels. */
export function keptImage(bytes: Buffer, mimeType: VisionMimeType): KeptImage {
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 32);
  return { path: `${DEEPAGENTS_OFFLOAD_ROOT}image-${hash}.${extFromMime(mimeType)}`, byteSize: bytes.length, size: imageSize(bytes, mimeType) };
}

/** The tool's message with `content` in place of its own, every other field kept. */
export function withContent(message: ToolMessage, content: MessageContent): ToolMessage {
  return new ToolMessage({
    content,
    tool_call_id: message.tool_call_id,
    name: message.name,
    id: message.id,
    artifact: message.artifact,
    status: message.status,
    metadata: message.metadata,
    additional_kwargs: message.additional_kwargs,
    response_metadata: message.response_metadata,
  });
}

/** What the thread holds for `block`: a pointer to its image, now kept; the block itself when it holds none or it could not be kept. */
async function pointerFor(block: ContentBlock, backend: PlatformRoutedBackend): Promise<ContentBlock> {
  const image = imageFromBlock(block as Record<string, unknown>);
  if (image === null) return block;
  const bytes = Buffer.from(image.base64, "base64");
  const mimeType = sniffImageMime(bytes);
  if (mimeType === undefined) return { type: "text", text: UNREADABLE_IMAGE_TEXT };
  const kept = keptImage(bytes, mimeType);
  let refused: unknown;
  try {
    refused = (await backend.uploadFiles([[kept.path, bytes]]))[0]?.error;
  } catch (error) {
    refused = error;
  }
  if (refused === null) return { type: "text", text: keptImageText(kept) };
  console.warn(`[tool-images] could not keep ${kept.path}; the message keeps its ${kept.byteSize} bytes: ${String(refused)}`);
  return block;
}

/** The middleware (module header); it keeps nothing through a backend that does not route the offload root. */
export function createToolImagesMiddleware(backend: AnyBackendProtocol | undefined): StigmerMiddleware {
  const keeper = backend !== undefined && routesOffloads(backend) ? backend : undefined;
  return {
    name: "ToolImagesMiddleware",

    async wrapToolCall(request, handler) {
      const result = await handler(request);
      if (keeper === undefined || !ToolMessage.isInstance(result) || typeof result.content === "string") return result;
      const content = await Promise.all(result.content.map((block) => pointerFor(block, keeper)));
      return content.some((block, i) => block !== result.content[i]) ? withContent(result, content) : result;
    },
  };
}
