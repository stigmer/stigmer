// Wire-shape tests for the eval's SDK surface. RoutedEvalClient's push is
// the eval binding of the shared artifact routing (pinned by skill.test.ts):
// these arms pin that a large archive is staged through the eval's own
// mint, which names the push's agent, and pushed by reference with its
// envelope kept. downloadEvalArchive prefers the URL lane and reads inline
// on a server without it; a link that cannot be fetched (a fetch that
// throws, as a browser's CORS refusal does, or an HTTP error) is read
// inline too, at the digest the mint answered, so a push landing between
// the mint and the read is not what comes back, and the caller hears why;
// an inline read refused after a failed link names both failures; and
// bytes that do not match the digest are refused on either lane.
import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";
import { Code, ConnectError, createRouterTransport, type Transport } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import {
  EvalArchiveDownloadUrlSchema,
  EvalArchiveSchema,
  EvalArtifactUploadUrlSchema,
  PushEvalRequestSchema,
  type AgentEvalsRef,
  type CreateEvalArtifactUploadUrlRequest,
  type PushEvalRequest,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { RoutedEvalClient, downloadEvalArchive } from "../eval.js";
import { EvalClient } from "../gen/eval.js";
import { MAX_INLINE_ARTIFACT_BYTES } from "../skill.js";

const STAGING_URL = "http://stage.example/v1/skill-artifacts/uploads/sau_e";
const DOWNLOAD_URL = "http://stage.example/v1/skill-artifacts/evals/x.zip";

interface Captured {
  pushes: PushEvalRequest[];
  mints: CreateEvalArtifactUploadUrlRequest[];
}

function pushTransport(captured: Captured): Transport {
  return createRouterTransport(({ service }) => {
    service(EvalCommandController, {
      push: (req) => {
        captured.pushes.push(req);
        return create(EvalSchema, {});
      },
      createArtifactUploadUrl: (req) => {
        captured.mints.push(req);
        return create(EvalArtifactUploadUrlSchema, { url: STAGING_URL, artifactUploadRef: "sau_e", ttlSeconds: 900 });
      },
    });
  });
}

describe("RoutedEvalClient.push size routing", () => {
  it("keeps a small archive inline", async () => {
    const captured: Captured = { pushes: [], mints: [] };
    await new RoutedEvalClient(pushTransport(captured)).push(
      create(PushEvalRequestSchema, { agent: { org: "acme", slug: "support" }, artifact: new Uint8Array(2048) }),
    );
    expect(captured.mints).toEqual([]);
    expect(captured.pushes[0]?.artifact.length).toBe(2048);
  });

  it("stages a large archive through a mint that names the agent, and pushes by reference keeping the envelope", async () => {
    const captured: Captured = { pushes: [], mints: [] };
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 })) as unknown as typeof globalThis.fetch;
    const artifact = new Uint8Array(MAX_INLINE_ARTIFACT_BYTES + 1);
    await new RoutedEvalClient(pushTransport(captured), fetchImpl).push(
      create(PushEvalRequestSchema, {
        agent: { org: "acme", slug: "support" },
        artifact,
        tag: "stable",
        message: "big",
        replaces: "a".repeat(64),
        force: true,
      }),
    );
    expect(captured.mints.map((m) => [m.agent?.org, m.agent?.slug, m.sizeBytes])).toEqual([["acme", "support", BigInt(artifact.length)]]);
    const pushed = captured.pushes[0]!;
    expect(pushed.artifact.length).toBe(0);
    expect(pushed.artifactUploadRef).toBe("sau_e");
    expect([pushed.agent?.slug, pushed.tag, pushed.message, pushed.replaces, pushed.force]).toEqual([
      "support",
      "stable",
      "big",
      "a".repeat(64),
      true,
    ]);
  });
});

const encoder = new TextEncoder();
const ARCHIVE = encoder.encode("PK zipped cases");
const DIGEST = createHash("sha256").update(ARCHIVE).digest("hex");
const REF = { agent: { org: "acme", slug: "support" }, version: "stable" };

function queryClient(handlers: {
  getDownloadUrl?: (req: AgentEvalsRef) => unknown;
  download?: (req: AgentEvalsRef) => unknown;
}): EvalClient {
  return new EvalClient(
    createRouterTransport(({ service }) => {
      service(EvalQueryController, {
        getDownloadUrl: (req) => {
          if (handlers.getDownloadUrl === undefined) throw new ConnectError("no lane", Code.Unimplemented);
          return handlers.getDownloadUrl(req) as never;
        },
        download: (req) => {
          if (handlers.download === undefined) throw new ConnectError("no inline read", Code.Unimplemented);
          return handlers.download(req) as never;
        },
      });
    }),
  );
}

describe("downloadEvalArchive", () => {
  it("fetches the URL the server mints for the agent's evals and returns the bytes with their digest", async () => {
    const fetchImpl = vi.fn(async (url: unknown) => {
      expect(String(url)).toBe(DOWNLOAD_URL);
      return new Response(ARCHIVE, { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const asked: AgentEvalsRef[] = [];
    const client = queryClient({
      getDownloadUrl: (req) => {
        asked.push(req);
        return create(EvalArchiveDownloadUrlSchema, { url: DOWNLOAD_URL, digest: DIGEST, sizeBytes: BigInt(ARCHIVE.length) });
      },
    });
    const got = await downloadEvalArchive(client, REF, fetchImpl);
    expect(asked.map((req) => [req.agent?.org, req.agent?.slug, req.version])).toEqual([["acme", "support", "stable"]]);
    expect(got.digest).toBe(DIGEST);
    expect(got.bytes).toEqual(ARCHIVE);
  });

  it.each([
    ["Expired link", "eval archive download failed with HTTP 403: Expired link"],
    ["", "eval archive download failed with HTTP 403"],
  ])("reads inline at the minted digest when the URL answers an HTTP error, saying why (body %j)", async (body, reason) => {
    const fetchImpl = vi.fn(async () => new Response(body, { status: 403 })) as unknown as typeof globalThis.fetch;
    const inline: AgentEvalsRef[] = [];
    const client = queryClient({
      getDownloadUrl: () => create(EvalArchiveDownloadUrlSchema, { url: DOWNLOAD_URL, digest: DIGEST, sizeBytes: BigInt(ARCHIVE.length) }),
      download: (req) => {
        inline.push(req);
        return create(EvalArchiveSchema, { artifact: ARCHIVE, digest: DIGEST });
      },
    });
    const heard: string[] = [];
    const got = await downloadEvalArchive(client, REF, fetchImpl, { onLinkFailed: (why) => heard.push(why) });
    expect(got).toEqual({ bytes: ARCHIVE, digest: DIGEST });
    expect(heard).toEqual([reason]);
    expect(inline.map((req) => [req.agent?.org, req.agent?.slug, req.version])).toEqual([["acme", "support", DIGEST]]);
  });

  it("reads inline when the fetch itself throws, as a browser's CORS refusal does", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof globalThis.fetch;
    const client = queryClient({
      getDownloadUrl: () => create(EvalArchiveDownloadUrlSchema, { url: DOWNLOAD_URL, digest: DIGEST, sizeBytes: BigInt(ARCHIVE.length) }),
      download: () => create(EvalArchiveSchema, { artifact: ARCHIVE, digest: DIGEST }),
    });
    const heard: string[] = [];
    const got = await downloadEvalArchive(client, REF, fetchImpl, { onLinkFailed: (why) => heard.push(why) });
    expect(got.bytes).toEqual(ARCHIVE);
    expect(heard).toEqual(["Failed to fetch"]);
  });

  it("never hands back a version pushed between the mint and the inline read", async () => {
    // The server's current version moved on after the mint: an inline read
    // at "current" would answer the newer bytes, which match their own
    // digest. The read names the minted digest, so it is the old version
    // or nothing.
    const newer = encoder.encode("a newer version");
    const fetchImpl = vi.fn(async () => new Response("", { status: 403 })) as unknown as typeof globalThis.fetch;
    const client = queryClient({
      getDownloadUrl: () => create(EvalArchiveDownloadUrlSchema, { url: DOWNLOAD_URL, digest: DIGEST, sizeBytes: BigInt(ARCHIVE.length) }),
      download: (req) =>
        req.version === DIGEST
          ? create(EvalArchiveSchema, { artifact: ARCHIVE, digest: DIGEST })
          : create(EvalArchiveSchema, { artifact: newer, digest: createHash("sha256").update(newer).digest("hex") }),
    });
    const got = await downloadEvalArchive(client, { agent: REF.agent, version: "" }, fetchImpl);
    expect(got).toEqual({ bytes: ARCHIVE, digest: DIGEST });
  });

  it("names both failures when the inline read is refused after the link failed", async () => {
    const fetchImpl = vi.fn(async () => new Response("Expired link", { status: 403 })) as unknown as typeof globalThis.fetch;
    const client = queryClient({
      getDownloadUrl: () => create(EvalArchiveDownloadUrlSchema, { url: DOWNLOAD_URL, digest: DIGEST, sizeBytes: BigInt(ARCHIVE.length) }),
      download: () => {
        throw new ConnectError("message larger than the 10 MiB limit", Code.ResourceExhausted);
      },
    });
    const refused = downloadEvalArchive(client, REF, fetchImpl);
    await expect(refused).rejects.toThrow(
      /its link could not be fetched \(eval archive download failed with HTTP 403: Expired link\), and reading it inline was refused too: .*message larger than the 10 MiB limit/,
    );
    await expect(refused).rejects.toMatchObject({ connectCode: Code.ResourceExhausted });
  });

  it("refuses a URL whose error body cannot be read, with the status alone, once the inline read fails too", async () => {
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("connection reset"));
      },
    });
    const fetchImpl = vi.fn(async () => new Response(broken, { status: 502 })) as unknown as typeof globalThis.fetch;
    const client = queryClient({
      getDownloadUrl: () => create(EvalArchiveDownloadUrlSchema, { url: DOWNLOAD_URL, digest: DIGEST, sizeBytes: BigInt(ARCHIVE.length) }),
    });
    await expect(downloadEvalArchive(client, REF, fetchImpl)).rejects.toThrow(/link could not be fetched \(eval archive download failed with HTTP 502\), and/);
  });

  it("refuses bytes that do not match the minted digest on the inline read after a failed link", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 403 })) as unknown as typeof globalThis.fetch;
    const client = queryClient({
      getDownloadUrl: () => create(EvalArchiveDownloadUrlSchema, { url: DOWNLOAD_URL, digest: DIGEST, sizeBytes: BigInt(ARCHIVE.length) }),
      download: () => create(EvalArchiveSchema, { artifact: encoder.encode("tampered"), digest: DIGEST }),
    });
    await expect(downloadEvalArchive(client, REF, fetchImpl)).rejects.toThrow(/does not match its digest/);
  });

  it("reads inline from a server without the URL lane", async () => {
    const client = queryClient({ download: () => create(EvalArchiveSchema, { artifact: ARCHIVE, digest: DIGEST }) });
    const got = await downloadEvalArchive(client, REF);
    expect(got.bytes).toEqual(ARCHIVE);
  });

  it("refuses bytes that do not match the digest", async () => {
    const client = queryClient({ download: () => create(EvalArchiveSchema, { artifact: encoder.encode("tampered"), digest: DIGEST }) });
    await expect(downloadEvalArchive(client, REF)).rejects.toThrow(/does not match its digest/);
  });

  it("passes a refusal other than a missing lane through", async () => {
    const client = queryClient({
      getDownloadUrl: () => {
        throw new ConnectError("unauthorized to get eval", Code.PermissionDenied);
      },
      download: () => create(EvalArchiveSchema, { artifact: ARCHIVE, digest: DIGEST }),
    });
    await expect(downloadEvalArchive(client, REF)).rejects.toThrow(/unauthorized to get eval/);
  });
});
