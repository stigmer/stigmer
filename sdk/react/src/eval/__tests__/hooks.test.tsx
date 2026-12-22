/**
 * Pins the hooks over an agent's evals, each against a partial client:
 *
 *   - useAgentEvals reads them through `eval.getByAgent`, at the version
 *     asked for, with their case count; an agent with no evals (NotFound
 *     with the reason AGENT_HAS_NO_EVALS) reads as `null`, not as an error,
 *     while an agent that is gone (NotFound without it) and any other
 *     refusal are the error; an empty agent id asks nothing;
 *   - useAgentEvalVersions pages `eval.listVersions` into timeline entries
 *     beside the raw ones, an agent with no evals is an empty history, and
 *     any other refusal is its error;
 *   - useDownloadAgentEvals saves the version's bytes through the link,
 *     named for its digest or as the caller names it, reads inline at the
 *     minted digest when the link cannot be fetched (said on the console),
 *     and keeps bytes that do not match their digest as its error, saving
 *     nothing, until clearError;
 *   - useDownloadEvalCase saves one case's folder at the zip's root,
 *     without the evals' shared files, and refuses a case the version does
 *     not hold, keeping that as its error until clearError;
 *   - useUploadAgentEvals previews a folder against the agent's evals (the
 *     cases it removes and adds, its findings), refuses to push a removal
 *     the person did not confirm, pushes the previewed archive naming the
 *     version it read, makes the evals of an agent with none, turns a push
 *     refused because the evals changed into a new preview against them
 *     without pushing again, and refuses a plugin folder, a folder where no
 *     case loads, a folder over the archive cap, a file that is not a zip
 *     and a drop of neither; a dropped folder or zip previews as a picked
 *     one does; a head read refused, a push refused for another reason and
 *     a failed re-read are kept as they came; a push with no preview is
 *     refused; reset goes back to idle;
 *   - useRemoveEvalCase removes through `eval.removeCase` and keeps a
 *     refusal as its error until clearError;
 *   - useWriteEvalCase writes through `eval.addCase` under the name
 *     suggested from the question, tries "-2" when that name is taken,
 *     refuses a typed name that is taken without renaming it, keeping that as
 *     its error until clearError, and suggests "written-case" for a
 *     question of no letters or digits.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { unzipSync, zipSync } from "fflate";
import { Code, ConnectError } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { StigmerError } from "@stigmer/client";
import { inMemoryPluginFiles } from "@stigmer/plugin-package";
import { archivePlugin, digestArchive } from "@stigmer/plugin-package/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { downloadBinaryFile } from "../../internal/download.js";
import { useAgentEvals } from "../useAgentEvals";
import { useAgentEvalVersions } from "../useAgentEvalVersions";
import { useDownloadAgentEvals } from "../useDownloadAgentEvals";
import { useDownloadEvalCase } from "../useDownloadEvalCase";
import { useRemoveEvalCase } from "../useRemoveEvalCase";
import { EvalUploadRefusal, MAX_EVAL_UPLOAD_BYTES, useUploadAgentEvals } from "../useUploadAgentEvals";
import { useWriteEvalCase } from "../useWriteEvalCase";
import { LocalPluginError } from "../../plugin/sources/local.js";
import { droppedFiles, droppedFolder } from "../../plugin/__tests__/fixtures/dropped-folder.js";

vi.mock("../../internal/download.js", () => ({ downloadBinaryFile: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

function wrap(mock: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={mock as never}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

/** A refusal as the SDK throws it: a StigmerError over the ConnectError, carrying `reason` when given. */
function refusal(code: Code, message: string, reason?: string): StigmerError {
  const details = reason === undefined ? [] : [{ desc: ErrorInfoSchema, value: { reason, domain: "stigmer.ai" } }];
  const cause = new ConnectError(message, code, undefined, details);
  const kind = code === Code.NotFound ? "not-found" : code === Code.AlreadyExists ? "already-exists" : code === Code.FailedPrecondition ? "failed-precondition" : "unknown";
  return new StigmerError(kind, message, code, { cause });
}

const NO_EVALS = () => refusal(Code.NotFound, "agent 'desk' has no evals yet", "AGENT_HAS_NO_EVALS");

const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply follows the refund policy.\n";

/** An evals/ folder as the archive the server stores, with its digest. */
async function evalsArchive(files: Readonly<Record<string, string>>): Promise<{ bytes: Uint8Array; digest: string }> {
  const bytes = archivePlugin(inMemoryPluginFiles(new Map(Object.entries(files))));
  return { bytes, digest: await digestArchive(bytes) };
}

const TWO_CASES = {
  "refund-within-policy/prompt.md": "Can I return shoes I bought last week?",
  "refund-within-policy/graders/judge.md": JUDGE,
  "escalates-angry-customer/prompt.md": "This is the third time I've asked!",
  "escalates-angry-customer/graders/judge.md": JUDGE,
  "mocks/billing/refund.md": "Refunded.",
};

/** A `File` as an `<input webkitdirectory>` yields it: named under the picked folder. */
function inputFile(relativePath: string, content: string): File {
  const file = new File([new TextEncoder().encode(content)], relativePath.split("/").pop() ?? relativePath);
  Object.defineProperty(file, "webkitRelativePath", { value: relativePath });
  return file;
}

function folderInput(root: string, files: Readonly<Record<string, string>>): File[] {
  return Object.entries(files).map(([path, content]) => inputFile(`${root}/${path}`, content));
}

describe("useAgentEvals", () => {
  it("reads an agent's evals through eval.getByAgent with their case count, and asks nothing for an empty id", async () => {
    const getByAgent = vi.fn(async () => ({ metadata: { id: "evs_1" }, status: { caseCount: 4 } }));
    const { result } = renderHook(() => useAgentEvals("agt_1"), {
      wrapper: wrap({ eval: { getByAgent } }),
    });
    await waitFor(() => expect(result.current.evals?.metadata?.id).toBe("evs_1"));
    expect(result.current.caseCount).toBe(4);
    expect(result.current.error).toBeNull();
    expect(getByAgent).toHaveBeenCalledWith(
      expect.objectContaining({ agent: expect.objectContaining({ id: "agt_1" }) }),
    );
    getByAgent.mockClear();
    renderHook(() => useAgentEvals(""), { wrapper: wrap({ eval: { getByAgent } }) });
    expect(getByAgent).not.toHaveBeenCalled();
  });

  it("reads an agent with no evals yet (NotFound) as none, not as an error", async () => {
    const getByAgent = vi.fn(async () => {
      throw NO_EVALS();
    });
    const { result } = renderHook(() => useAgentEvals("agt_1"), {
      wrapper: wrap({ eval: { getByAgent } }),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.evals).toBeNull();
    expect(result.current.caseCount).toBe(0);
    expect(result.current.error).toBeNull();
  });

  it("keeps any other refusal as its error", async () => {
    const getByAgent = vi.fn(async () => {
      throw new StigmerError("permission-denied", "denied", Code.PermissionDenied);
    });
    const { result } = renderHook(() => useAgentEvals("agt_1"), {
      wrapper: wrap({ eval: { getByAgent } }),
    });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.evals).toBeNull();
  });

  it("reads the version asked for, and keeps an agent that is gone (NotFound without the reason) as its error", async () => {
    const getByAgent = vi.fn(async () => ({ metadata: { id: "evs_1" }, status: { caseCount: 2 } }));
    const { result } = renderHook(() => useAgentEvals("agt_1", { version: "stable" }), {
      wrapper: wrap({ eval: { getByAgent } }),
    });
    await waitFor(() => expect(result.current.caseCount).toBe(2));
    expect(getByAgent).toHaveBeenCalledWith(expect.objectContaining({ version: "stable" }));

    const gone = vi.fn(async () => {
      throw refusal(Code.NotFound, "agent not found");
    });
    const after = renderHook(() => useAgentEvals("agt_gone"), { wrapper: wrap({ eval: { getByAgent: gone } }) });
    await waitFor(() => expect(after.result.current.error?.message).toContain("agent not found"));
    expect(after.result.current.evals).toBeNull();
  });
});

describe("useAgentEvalVersions", () => {
  it("lists the versions newest first as timeline entries beside the raw ones", async () => {
    const listVersions = vi.fn(async () => ({
      entries: [
        { digest: "b".repeat(64), message: "case refund written", isCurrent: true, tag: "stable" },
        { digest: "a".repeat(64), message: "", isCurrent: false, tag: "" },
      ],
      nextPageToken: "",
    }));
    const { result } = renderHook(() => useAgentEvalVersions("agt_1"), {
      wrapper: wrap({ eval: { listVersions } }),
    });
    await waitFor(() => expect(result.current.versions).toHaveLength(2));
    expect(result.current.versions.map((v) => [v.id, v.label, v.sublabel, v.isCurrent, v.tag])).toEqual([
      ["b".repeat(64), "b".repeat(12), "case refund written", true, "stable"],
      ["a".repeat(64), "a".repeat(12), undefined, false, undefined],
    ]);
    expect(result.current.entries.map((e) => e.digest)).toEqual(["b".repeat(64), "a".repeat(64)]);
    expect(listVersions).toHaveBeenCalledWith(expect.objectContaining({ agent: expect.objectContaining({ id: "agt_1" }) }));
  });

  it("reads an agent with no evals as an empty history, and asks nothing for an empty id", async () => {
    const listVersions = vi.fn(async () => {
      throw NO_EVALS();
    });
    const { result } = renderHook(() => useAgentEvalVersions("agt_1"), {
      wrapper: wrap({ eval: { listVersions } }),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isEmpty).toBe(true);
    expect(result.current.error).toBeNull();
    listVersions.mockClear();
    renderHook(() => useAgentEvalVersions(""), { wrapper: wrap({ eval: { listVersions } }) });
    expect(listVersions).not.toHaveBeenCalled();
  });

  it("keeps any other refusal as its error, an agent that is gone included", async () => {
    const listVersions = vi.fn(async () => {
      throw refusal(Code.NotFound, "agent 'desk' not found");
    });
    const { result } = renderHook(() => useAgentEvalVersions("agt_1"), {
      wrapper: wrap({ eval: { listVersions } }),
    });
    await waitFor(() => expect(result.current.error?.message).toMatch(/agent 'desk' not found/));
    expect(result.current.versions).toEqual([]);
  });
});

describe("useDownloadAgentEvals", () => {
  it("saves the version's bytes from its link, named for its digest or as the caller names it", async () => {
    const archive = await evalsArchive(TWO_CASES);
    const getDownloadUrl = vi.fn(async () => ({ url: "http://store.example/x.zip", digest: archive.digest }));
    const fetchImpl = vi.fn(async () => new Response(archive.bytes.slice(), { status: 200 }));
    const { result } = renderHook(() => useDownloadAgentEvals("agt_1"), {
      wrapper: wrap({ eval: { getDownloadUrl }, fetch: fetchImpl }),
    });
    await act(async () => {
      await result.current.download();
    });
    expect(downloadBinaryFile).toHaveBeenLastCalledWith(archive.bytes, `evals-${archive.digest.slice(0, 12)}.zip`, "application/zip");
    await act(async () => {
      await result.current.download({ version: "stable", fileName: "desk-evals.zip" });
    });
    expect(getDownloadUrl).toHaveBeenLastCalledWith(expect.objectContaining({ version: "stable" }));
    expect(downloadBinaryFile).toHaveBeenLastCalledWith(archive.bytes, "desk-evals.zip", "application/zip");
    expect(result.current.error).toBeNull();
  });

  it("reads inline at the minted digest when the link cannot be fetched, and says so on the console", async () => {
    const archive = await evalsArchive(TWO_CASES);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const download = vi.fn(async () => ({ artifact: archive.bytes, digest: archive.digest }));
    const { result } = renderHook(() => useDownloadAgentEvals("agt_1"), {
      wrapper: wrap({
        eval: { getDownloadUrl: async () => ({ url: "http://store.example/x.zip", digest: archive.digest }), download },
        fetch: async () => {
          throw new TypeError("Failed to fetch");
        },
      }),
    });
    await act(async () => {
      await result.current.download();
    });
    expect(download).toHaveBeenCalledWith(expect.objectContaining({ version: archive.digest }));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("falling back to the inline read"), "Failed to fetch");
    expect(downloadBinaryFile).toHaveBeenCalledTimes(1);
  });

  it("keeps bytes that do not match their digest as its error, saving nothing", async () => {
    const archive = await evalsArchive(TWO_CASES);
    const { result } = renderHook(() => useDownloadAgentEvals("agt_1"), {
      wrapper: wrap({
        eval: {
          getDownloadUrl: async () => {
            throw new StigmerError("unknown", "no lane", Code.Unimplemented);
          },
          download: async () => ({ artifact: new TextEncoder().encode("tampered"), digest: archive.digest }),
        },
      }),
    });
    await act(async () => {
      await expect(result.current.download()).rejects.toThrow(/does not match its digest/);
    });
    expect(result.current.error?.message).toMatch(/does not match its digest/);
    expect(downloadBinaryFile).not.toHaveBeenCalled();
    act(() => result.current.clearError());
    expect(result.current.error).toBeNull();
  });
});

describe("useDownloadEvalCase", () => {
  it("saves one case's folder at the zip's root, without the evals' shared files", async () => {
    const archive = await evalsArchive(TWO_CASES);
    const download = vi.fn(async () => ({ artifact: archive.bytes, digest: archive.digest }));
    const { result } = renderHook(() => useDownloadEvalCase("agt_1"), {
      wrapper: wrap({
        eval: {
          getDownloadUrl: async () => {
            throw new StigmerError("unknown", "no lane", Code.Unimplemented);
          },
          download,
        },
      }),
    });
    let saved: { bytes: Uint8Array; digest: string } | undefined;
    await act(async () => {
      saved = await result.current.download("refund-within-policy", "stable");
    });
    expect(download).toHaveBeenCalledWith(expect.objectContaining({ version: "stable" }));
    expect(saved?.digest).toBe(archive.digest);
    const decoder = new TextDecoder();
    const files = Object.fromEntries(Object.entries(unzipSync(saved!.bytes)).map(([path, bytes]) => [path, decoder.decode(bytes)]));
    expect(files).toEqual({
      "refund-within-policy/prompt.md": TWO_CASES["refund-within-policy/prompt.md"],
      "refund-within-policy/graders/judge.md": JUDGE,
    });
    expect(downloadBinaryFile).toHaveBeenCalledWith(saved!.bytes, "refund-within-policy.zip", "application/zip");
  });

  it("refuses a case the version does not hold, saving nothing", async () => {
    const archive = await evalsArchive(TWO_CASES);
    const { result } = renderHook(() => useDownloadEvalCase("agt_1"), {
      wrapper: wrap({
        eval: {
          getDownloadUrl: async () => {
            throw new StigmerError("unknown", "no lane", Code.Unimplemented);
          },
          download: async () => ({ artifact: archive.bytes, digest: archive.digest }),
        },
      }),
    });
    await act(async () => {
      await expect(result.current.download("mocks")).rejects.toThrow("the agent's evals hold no case named 'mocks'");
    });
    expect(result.current.error).not.toBeNull();
    expect(downloadBinaryFile).not.toHaveBeenCalled();
    act(() => result.current.clearError());
    expect(result.current.error).toBeNull();
  });
});

describe("useUploadAgentEvals", () => {
  const ONE_KEPT_ONE_NEW = {
    "refund-within-policy/prompt.md": "Can I return shoes I bought last week?",
    "refund-within-policy/graders/judge.md": JUDGE,
    "over-budget/prompt.md": "Is account 4100 over budget?",
    "over-budget/graders/judge.md": JUDGE,
    "results/run-1.json": "{}",
  };
  const HEAD = {
    status: { cases: [{ caseName: "refund-within-policy" }, { caseName: "escalates-angry-customer" }], caseCount: 2, digest: "d".repeat(64) },
  };

  it("previews what a folder's push changes, refuses a removal not confirmed, and pushes the previewed archive naming the version read", async () => {
    const push = vi.fn(async () => ({ metadata: { id: "evs_1" } }));
    const { result } = renderHook(() => useUploadAgentEvals("agt_1"), {
      wrapper: wrap({ eval: { getByAgent: async () => HEAD, push } }),
    });
    await act(async () => {
      await result.current.fromFolderInput(folderInput("evals", ONE_KEPT_ONE_NEW));
    });
    const phase = result.current.phase;
    if (phase.kind !== "previewed") throw new Error(`expected a preview, got ${phase.kind}`);
    const { preview } = phase;
    expect(preview.name).toBe("evals");
    expect(preview.change).toMatchObject({ exists: true, held: 2, holds: 2, removed: ["escalates-angry-customer"], added: ["over-budget"] });
    expect(preview.removesCases).toBe(true);
    expect(preview.findings).toEqual([]);
    expect(preview.prepared.files.entries.map((e) => e.path)).not.toContain("results/run-1.json");
    expect(preview.prepared.digest).toBe(await digestArchive(preview.prepared.archive));

    await act(async () => {
      await expect(result.current.push()).rejects.toThrow(/removes 1 of the agent's cases/);
    });
    expect(push).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.push({ removeCases: true, message: "from the console" });
    });
    expect(push).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: expect.objectContaining({ id: "agt_1" }),
        artifact: preview.prepared.archive,
        replaces: "d".repeat(64),
        force: false,
        message: "from the console",
      }),
    );
  });

  it("makes the evals of an agent with none, replacing nothing", async () => {
    const push = vi.fn(async () => ({ metadata: { id: "evs_1" } }));
    const { result } = renderHook(() => useUploadAgentEvals("agt_1"), {
      wrapper: wrap({
        eval: {
          getByAgent: async () => {
            throw NO_EVALS();
          },
          push,
        },
      }),
    });
    await act(async () => {
      await result.current.fromFolderInput(folderInput("evals", TWO_CASES));
    });
    const phase = result.current.phase;
    if (phase.kind !== "previewed") throw new Error(`expected a preview, got ${phase.kind}`);
    expect(phase.preview.head).toBeUndefined();
    expect(phase.preview.change).toMatchObject({ exists: false, holds: 2 });
    expect(phase.preview.removesCases).toBe(false);
    await act(async () => {
      await result.current.push();
    });
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ replaces: "", force: false }));
  });

  it("turns a push refused because the evals changed into a new preview against them, without pushing again", async () => {
    const moved = { status: { cases: [{ caseName: "refund-within-policy" }], caseCount: 1, digest: "e".repeat(64) } };
    const getByAgent = vi.fn().mockResolvedValueOnce({ status: { cases: [], caseCount: 0, digest: "d".repeat(64) } }).mockResolvedValue(moved);
    const push = vi.fn(async () => {
      throw refusal(Code.FailedPrecondition, "this push was prepared against version d…", "EVALS_CHANGED");
    });
    const { result } = renderHook(() => useUploadAgentEvals("agt_1"), {
      wrapper: wrap({ eval: { getByAgent, push } }),
    });
    await act(async () => {
      await result.current.fromFolderInput(folderInput("evals", TWO_CASES));
    });
    let pushed: unknown = "unset";
    await act(async () => {
      pushed = await result.current.push();
    });
    expect(pushed).toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
    const phase = result.current.phase;
    if (phase.kind !== "previewed") throw new Error(`expected a preview, got ${phase.kind}`);
    expect(phase.preview.evalsChangedSince).toBe(true);
    expect(phase.preview.head?.digest).toBe("e".repeat(64));
    expect(phase.preview.change.added).toEqual(["escalates-angry-customer"]);
    expect(result.current.error).toBeNull();
  });

  it("refuses a plugin folder, a folder where no case loads, a file that is not a zip and a drop of neither", async () => {
    const getByAgent = vi.fn(async () => HEAD);
    const { result } = renderHook(() => useUploadAgentEvals("agt_1"), { wrapper: wrap({ eval: { getByAgent } }) });
    const refusedWith = (): Error => {
      const phase = result.current.phase;
      if (phase.kind !== "refused") throw new Error(`expected a refusal, got ${phase.kind}`);
      return phase.error;
    };

    await act(async () => {
      await result.current.fromFolderInput(
        folderInput("thermos", { ".claude-plugin/plugin.json": '{"name":"thermos"}', ...TWO_CASES }),
      );
    });
    expect(refusedWith()).toBeInstanceOf(EvalUploadRefusal);
    expect((refusedWith() as EvalUploadRefusal).reason).toBe("plugin-folder");

    await act(async () => {
      await result.current.fromFolderInput(folderInput("evals", { "broken/prompt.md": "No grader here." }));
    });
    expect((refusedWith() as EvalUploadRefusal).reason).toBe("no-cases");
    expect((refusedWith() as EvalUploadRefusal).findings.length).toBeGreaterThan(0);

    await act(async () => {
      await result.current.fromZip(new File([new TextEncoder().encode("not a zip")], "evals.zip"));
    });
    expect(refusedWith()).toBeInstanceOf(LocalPluginError);

    const items = [{ webkitGetAsEntry: () => null }] as unknown as DataTransferItemList;
    await act(async () => {
      await result.current.fromDrop(items, [new File(["x"], "notes.txt")] as unknown as FileList);
    });
    expect(refusedWith().message).toBe("drop an evals/ folder or a .zip of one");
    expect(getByAgent).not.toHaveBeenCalled();
  });

  it("refuses a folder over the archive cap before reading its bytes", async () => {
    const getByAgent = vi.fn(async () => HEAD);
    const { result } = renderHook(() => useUploadAgentEvals("agt_1"), { wrapper: wrap({ eval: { getByAgent } }) });
    const files = folderInput("evals", TWO_CASES);
    Object.defineProperty(files[0], "size", { value: MAX_EVAL_UPLOAD_BYTES + 1 });
    await act(async () => {
      await result.current.fromFolderInput(files);
    });
    const phase = result.current.phase;
    if (phase.kind !== "refused") throw new Error(`expected a refusal, got ${phase.kind}`);
    expect((phase.error as EvalUploadRefusal).reason).toBe("too-large");
    expect(phase.error.message).toMatch(/over the 100(\.0)? MiB an evals archive may carry/);
    expect(getByAgent).not.toHaveBeenCalled();
  });

  it("previews a dropped folder and a dropped zip as it previews a picked one", async () => {
    const { result } = renderHook(() => useUploadAgentEvals("agt_1"), { wrapper: wrap({ eval: { getByAgent: async () => HEAD } }) });
    const encoder = new TextEncoder();
    const asFiles = Object.entries(TWO_CASES).map(([path, content]) => ({ path, file: new File([encoder.encode(content)], path.split("/").pop() ?? path) }));
    await act(async () => {
      await result.current.fromDrop(droppedFolder("evals", asFiles), droppedFiles());
    });
    const fromFolder = result.current.phase;
    if (fromFolder.kind !== "previewed") throw new Error(`expected a preview, got ${fromFolder.kind}`);
    expect(fromFolder.preview.change).toMatchObject({ holds: 2, removed: [], added: [] });

    const zipped = zipSync(Object.fromEntries(Object.entries(TWO_CASES).map(([path, content]) => [`evals/${path}`, encoder.encode(content)])));
    const noEntry = [{ webkitGetAsEntry: () => null }] as unknown as DataTransferItemList;
    await act(async () => {
      await result.current.fromDrop(noEntry, droppedFiles(new File([new Uint8Array(zipped)], "evals.zip")));
    });
    const fromZip = result.current.phase;
    if (fromZip.kind !== "previewed") throw new Error(`expected a preview, got ${fromZip.kind}`);
    expect(fromZip.preview.prepared.digest).toBe(fromFolder.preview.prepared.digest);

    act(() => result.current.reset());
    expect(result.current.phase).toEqual({ kind: "idle" });
    expect(result.current.error).toBeNull();
  });

  it("keeps a head read refused, a push refused for another reason and a failed re-read as they came; refuses a push with no preview", async () => {
    const gone = refusal(Code.NotFound, "agent 'desk' not found");
    const { result: refusedHead } = renderHook(() => useUploadAgentEvals("agt_1"), {
      wrapper: wrap({
        eval: {
          getByAgent: async () => {
            throw gone;
          },
        },
      }),
    });
    await act(async () => {
      await expect(refusedHead.current.push()).rejects.toThrow("there is no previewed folder to push");
    });
    await act(async () => {
      await refusedHead.current.fromFolderInput(folderInput("evals", TWO_CASES));
    });
    expect(refusedHead.current.phase).toMatchObject({ kind: "refused", error: gone, pick: "folder" });

    const denied = refusal(Code.PermissionDenied, "you may not change this agent's evals");
    const { result: refusedPush } = renderHook(() => useUploadAgentEvals("agt_1"), {
      wrapper: wrap({
        eval: {
          getByAgent: async () => HEAD,
          push: async () => {
            throw denied;
          },
        },
      }),
    });
    await act(async () => {
      await refusedPush.current.fromFolderInput(folderInput("evals", TWO_CASES));
    });
    await act(async () => {
      await expect(refusedPush.current.push()).rejects.toBe(denied);
    });
    expect(refusedPush.current.error).toBe(denied);
    expect(refusedPush.current.isPushing).toBe(false);

    const getByAgent = vi.fn().mockResolvedValueOnce(HEAD).mockRejectedValue(gone);
    const { result: failedReread } = renderHook(() => useUploadAgentEvals("agt_1"), {
      wrapper: wrap({
        eval: {
          getByAgent,
          push: async () => {
            throw refusal(Code.FailedPrecondition, "this push was prepared against version d…", "EVALS_CHANGED");
          },
        },
      }),
    });
    await act(async () => {
      await failedReread.current.fromFolderInput(folderInput("evals", TWO_CASES));
    });
    await act(async () => {
      await expect(failedReread.current.push()).rejects.toBe(gone);
    });
    expect(failedReread.current.error).toBe(gone);
  });
});

describe("useRemoveEvalCase", () => {
  it("removes a case through eval.removeCase, and keeps a refusal as its error until clearError", async () => {
    const removeCase = vi
      .fn()
      .mockResolvedValueOnce({ status: { caseCount: 1 } })
      .mockRejectedValueOnce(refusal(Code.NotFound, "the agent's evals hold no case named 'gone'"));
    const { result } = renderHook(() => useRemoveEvalCase("agt_1"), { wrapper: wrap({ eval: { removeCase } }) });
    await act(async () => {
      await result.current.remove("refund-within-policy", "not a policy any more");
    });
    expect(removeCase).toHaveBeenCalledWith(
      expect.objectContaining({ agent: expect.objectContaining({ id: "agt_1" }), caseName: "refund-within-policy", message: "not a policy any more" }),
    );
    await act(async () => {
      await expect(result.current.remove("gone")).rejects.toThrow(/no case named 'gone'/);
    });
    expect(result.current.error?.message).toMatch(/no case named 'gone'/);
    act(() => result.current.clearError());
    expect(result.current.error).toBeNull();
  });
});

describe("useWriteEvalCase", () => {
  const QUESTION = { prompt: "Is account 4100 over budget this quarter?", passWhen: "names account 4100 as over budget" };

  it("writes a case under the name suggested from its question, trying -2 when that name is taken", async () => {
    const addCase = vi
      .fn()
      .mockRejectedValueOnce(refusal(Code.AlreadyExists, "taken"))
      .mockResolvedValue({ status: { caseCount: 3 } });
    const { result } = renderHook(() => useWriteEvalCase("agt_1"), { wrapper: wrap({ eval: { addCase } }) });
    expect(result.current.suggestedName(QUESTION.prompt)).toBe("is-account-4100-over-budget-this-quarter");
    let written: { caseName: string } | undefined;
    await act(async () => {
      written = await result.current.write({ ...QUESTION, failWhen: "says it is within budget" });
    });
    expect(addCase.mock.calls.map(([req]) => (req as { caseName: string }).caseName)).toEqual([
      "is-account-4100-over-budget-this-quarter",
      "is-account-4100-over-budget-this-quarter-2",
    ]);
    expect(addCase).toHaveBeenLastCalledWith(
      expect.objectContaining({ agent: expect.objectContaining({ id: "agt_1" }), ...QUESTION, failWhen: "says it is within budget" }),
    );
    expect(written?.caseName).toBe("is-account-4100-over-budget-this-quarter-2");
  });

  it("refuses a typed name that is taken without renaming it, and suggests written-case for a question of no letters or digits", async () => {
    const addCase = vi.fn(async () => {
      throw refusal(Code.AlreadyExists, "the agent's evals already hold a case named 'mine'");
    });
    const { result } = renderHook(() => useWriteEvalCase("agt_1"), { wrapper: wrap({ eval: { addCase } }) });
    await act(async () => {
      await expect(result.current.write({ ...QUESTION, caseName: "mine" })).rejects.toThrow(/already hold a case named 'mine'/);
    });
    expect(addCase).toHaveBeenCalledTimes(1);
    expect(result.current.error).not.toBeNull();
    act(() => result.current.clearError());
    expect(result.current.error).toBeNull();
    expect(result.current.suggestedName("¿?")).toBe("written-case");
  });
});
