import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import type { Transport } from "@connectrpc/connect";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import {
  CreateEvalArtifactUploadUrlRequestSchema,
  PushEvalRequestSchema,
  type AgentEvalsRefSchema,
  type PushEvalRequest,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { pushRoutedArtifact } from "./artifact-routing.js";
import type { ArtifactRoute } from "./artifact-routing.js";
import { StigmerError } from "./gen/errors.js";
import { EvalClient } from "./gen/eval.js";

/**
 * Eval client with transport-aware push routing: the eval binding of
 * `artifact-routing.ts`. An evals/ folder's archive travels inline when it
 * fits the gRPC message cap and is staged over HTTP via
 * `createArtifactUploadUrl` when it does not. The mint names the agent the
 * push names, because the server asks the same question of both: edit on
 * the agent whose evals these are. Every other method is the generated
 * client's, inherited unchanged.
 */
export class RoutedEvalClient extends EvalClient {
  private readonly fetchImpl: typeof globalThis.fetch | undefined;
  private readonly route: ArtifactRoute<PushEvalRequest, Eval>;

  /**
   * @param fetchImpl - Custom `fetch` for the staging PUT. Must be the same
   *   implementation the transport uses where the global one is restricted
   *   (the Tauri CSP/CORS case the `Stigmer.fetch` property documents).
   */
  constructor(transport: Transport, fetchImpl?: typeof globalThis.fetch) {
    super(transport);
    this.fetchImpl = fetchImpl;
    this.route = {
      noun: "eval",
      artifactOf: (request) => request.artifact,
      uploadRefOf: (request) => request.artifactUploadRef,
      withUploadRef: (request, artifactUploadRef) =>
        create(PushEvalRequestSchema, {
          ...request,
          artifact: new Uint8Array(0),
          artifactUploadRef,
        }),
      mintUploadUrl: (request, sizeBytes) =>
        super.createArtifactUploadUrl(
          create(CreateEvalArtifactUploadUrlRequestSchema, {
            agent: request.agent,
            sizeBytes,
          }),
        ),
      push: (request) => super.push(request),
    };
  }

  /** Push an evals/ folder's archive, routing it by size (see the class comment). */
  override push(input: PushEvalRequest): Promise<Eval> {
    return pushRoutedArtifact(this.route, input, this.fetchImpl);
  }
}

/** One version of an agent's evals as it was pushed: the archive and its digest. */
export interface DownloadedEvalArchive {
  readonly bytes: Uint8Array;
  /** SHA-256 of `bytes`, lowercase hex: the version's digest, checked. */
  readonly digest: string;
}

/** The two downloads `downloadEvalArchive` reads through. */
export type EvalArchiveReader = Pick<EvalClient, "download" | "getDownloadUrl">;

/** An agent's evals at a version: the agent by id or by organization and slug, and a tag or digest (none is the current version). */
export type AgentEvalsReference = MessageInitShape<typeof AgentEvalsRefSchema>;

/** What a caller may hear of a download that left its link for the inline read. */
export interface DownloadEvalArchiveOptions {
  /**
   * Called when the download link was minted but could not be fetched (the
   * browser refused it, as a cross-origin store without CORS does, or the
   * store answered an error) and the archive is read inline instead, with
   * why the link failed. The helper prints nothing; a console warns, a CLI
   * may say nothing.
   */
  readonly onLinkFailed?: (reason: string) => void;
}

/**
 * Download one version of an agent's evals: the reference's version picks
 * it (none is the current version, a tag or a digest an older one). The
 * link lane comes first, since an archive may be above the gRPC message
 * cap:
 *
 * 1. The mint. A server without the lane (UNIMPLEMENTED, or
 *    FAILED_PRECONDITION when it is not configured) is read inline, at the
 *    version the reference names. Any other refusal is the answer.
 * 2. The fetch. A link that cannot be fetched (a thrown fetch, as a
 *    browser's CORS refusal is, or an HTTP error) is read inline too, at
 *    the digest the mint answered, never at "current": a push landing in
 *    between would otherwise hand back another version than the link
 *    stood for. `onLinkFailed` hears why. When the inline read is refused
 *    as well (an archive past the message cap), the error names both.
 *
 * The bytes are checked against the digest the server names on either
 * lane, so a truncated or substituted download is refused rather than
 * written.
 */
export async function downloadEvalArchive(
  client: EvalArchiveReader,
  ref: AgentEvalsReference,
  fetchImpl?: typeof globalThis.fetch,
  options: DownloadEvalArchiveOptions = {},
): Promise<DownloadedEvalArchive> {
  const { bytes, digest } = await readArchive(client, ref, fetchImpl, options);
  const actual = await sha256Hex(bytes);
  if (actual !== digest) {
    throw new StigmerError(
      "unknown",
      `eval archive download does not match its digest: expected ${digest}, got ${actual} over ${bytes.length} bytes`,
      Code.DataLoss,
    );
  }
  return { bytes, digest };
}

/** The archive's bytes and the digest they must match, through the link or inline (downloadEvalArchive's steps). */
async function readArchive(
  client: EvalArchiveReader,
  ref: AgentEvalsReference,
  fetchImpl: typeof globalThis.fetch | undefined,
  options: DownloadEvalArchiveOptions,
): Promise<{ readonly bytes: Uint8Array; readonly digest: string }> {
  let minted: { readonly url: string; readonly digest: string };
  try {
    minted = await client.getDownloadUrl(ref);
  } catch (err) {
    if (!laneAbsent(err)) {
      throw err;
    }
    const inline = await client.download(ref);
    return { bytes: inline.artifact, digest: inline.digest };
  }
  let linkFailure: unknown;
  try {
    return { bytes: await fetchArchive(minted.url, fetchImpl), digest: minted.digest };
  } catch (err) {
    linkFailure = err;
  }
  const linkReason = reasonOf(linkFailure);
  options.onLinkFailed?.(linkReason);
  try {
    const inline = await client.download({ ...ref, version: minted.digest });
    return { bytes: inline.artifact, digest: inline.digest };
  } catch (err) {
    const inlineCode = err instanceof StigmerError ? err.code : "unknown";
    const inlineConnectCode = err instanceof StigmerError ? err.connectCode : Code.Unknown;
    throw new StigmerError(
      inlineCode,
      `eval archive download failed: its link could not be fetched (${linkReason}), and reading it inline was refused too: ${reasonOf(err)}`,
      inlineConnectCode,
      { cause: err },
    );
  }
}

/** A failure's message, for a sentence that names it. */
function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Whether a getDownloadUrl failure means "this server has no URL lane", so the inline read applies. */
function laneAbsent(err: unknown): boolean {
  return (
    err instanceof StigmerError &&
    (err.connectCode === Code.Unimplemented || err.connectCode === Code.FailedPrecondition)
  );
}

/** GET the archive from its URL; the URL is the credential, so no auth header. */
async function fetchArchive(url: string, fetchImpl: typeof globalThis.fetch | undefined): Promise<Uint8Array> {
  const doFetch = fetchImpl ?? globalThis.fetch;
  const resp = await doFetch(url);
  if (!resp.ok) {
    const detail = (await resp.text().catch(() => "")).slice(0, 512).trim();
    throw new StigmerError(
      "unknown",
      `eval archive download failed with HTTP ${resp.status}${detail === "" ? "" : `: ${detail}`}`,
      Code.Unknown,
    );
  }
  return new Uint8Array(await resp.arrayBuffer());
}

/** Lowercase hex SHA-256, through WebCrypto so the helper runs in Node and browsers alike. */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
