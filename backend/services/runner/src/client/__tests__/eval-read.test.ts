import { describe, it, expect, vi } from "vitest";

/**
 * Pins the client's Eval reads, what a try reads an Eval's case from: the
 * run's own door (RunEvalCaseController), its link
 * (`getRunEvalCaseArchiveDownloadUrl`, getArchiveDownloadUrl) and its
 * inline twin for a server with no transfer lane
 * (`getRunEvalCaseArchive`, getArchive). Each names only the run and
 * presents the scoped credential it is given, and each answer comes back
 * unchanged. The transport and the generated clients are replaced at their
 * module seams.
 */

const getArchive = vi.fn();
const getArchiveDownloadUrl = vi.fn();

vi.mock("@connectrpc/connect-node", () => ({
  createGrpcTransport: () => ({}),
}));

vi.mock("@connectrpc/connect", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@connectrpc/connect")>();
  return {
    ...actual,
    createClient: (service: { typeName: string }) =>
      service.typeName === "ai.stigmer.agentic.eval.v1.RunEvalCaseController" ? { getArchive, getArchiveDownloadUrl } : {},
  };
});

import { StigmerClient } from "../stigmer-client.js";

describe("StigmerClient Eval reads", () => {
  const client = new StigmerClient({ endpoint: "localhost:7234", token: null });

  it("asks the run's door for a link by the run alone, under the scoped credential it is given", async () => {
    const link = { url: "http://x/evals/a.zip", sizeBytes: 1n, digest: "a".repeat(64) };
    getArchiveDownloadUrl.mockResolvedValue(link);

    expect(await client.getRunEvalCaseArchiveDownloadUrl("run_1", "scoped")).toEqual(link);
    expect(getArchiveDownloadUrl).toHaveBeenCalledWith(expect.objectContaining({ runId: "run_1" }), {
      headers: { authorization: "Bearer scoped" },
    });
  });

  it("asks the same door for the archive inline, by the run alone, under the scoped credential it is given", async () => {
    getArchive.mockResolvedValue({ artifact: new Uint8Array([1]), digest: "a".repeat(64) });

    expect(await client.getRunEvalCaseArchive("run_1", "scoped")).toEqual({ artifact: new Uint8Array([1]), digest: "a".repeat(64) });
    expect(getArchive).toHaveBeenCalledWith(expect.objectContaining({ runId: "run_1" }), {
      headers: { authorization: "Bearer scoped" },
    });
  });

  it("sends no header of its own without a scoped credential", async () => {
    getArchive.mockResolvedValue({ artifact: new Uint8Array([1]), digest: "a".repeat(64) });

    await client.getRunEvalCaseArchive("run_2");
    expect(getArchive).toHaveBeenLastCalledWith(expect.objectContaining({ runId: "run_2" }), undefined);
  });
});
