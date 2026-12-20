// Pins `runs to-eval-case` over a client double: the server builds the case
// (buildCaseFromRun gets the run, --name, --skill, --pass and --fail as
// written), and the
// command unzips it under --dir (evals by default) into the case directory
// the server named, printing where and each note the server returned;
// --add adds the case to the evals of the run's agent instead
// (addCaseFromRun, naming only the run) and prints the new version and the
// agent the next command names; only a case made without --pass is told
// to fill its PASS line in. Refused before anything is written or sent: a
// bad --name, a bad --skill, --dir beside --add, a --pass or --fail of two
// lines or past 500 characters. Refused before anything
// is written: an archive that does not match its digest, one with an entry
// outside its case directory, an existing case directory.

import { create } from "@bufbuild/protobuf";
import { zipSync } from "fflate";
import { digestArchive } from "@stigmer/plugin-package/client";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import {
  EvalCaseArchiveSchema,
  type AddEvalCaseFromRunRequest,
  type BuildEvalCaseFromRunRequest,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import type { Stigmer } from "@stigmer/client";
import { describe, expect, it } from "vitest";
import { UsageError } from "../../errors/index.js";
import { writeEvalCaseFromRun, type CaseFolderIo } from "../run-to-eval-case.js";

const encoder = new TextEncoder();

function caseArchive(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)])));
}

const FILES = {
  "finds-the-bug/prompt.md": "Look over my diff and find the bug.\n",
  "finds-the-bug/graders/criteria.md": "---\ntype: llm\n---\n\nFAIL if: missed the off-by-one\n",
};

interface Calls {
  builds: BuildEvalCaseFromRunRequest[];
  adds: AddEvalCaseFromRunRequest[];
}

async function fakeClient(
  options: { files?: Record<string, string>; notes?: string[]; digest?: string; caseName?: string } = {},
): Promise<{ client: Stigmer; calls: Calls }> {
  const artifact = caseArchive(options.files ?? FILES);
  const digest = options.digest ?? (await digestArchive(artifact));
  const calls: Calls = { builds: [], adds: [] };
  const client = {
    eval: {
      buildCaseFromRun: async (req: BuildEvalCaseFromRunRequest) => {
        calls.builds.push(req);
        return create(EvalCaseArchiveSchema, { caseName: options.caseName ?? "finds-the-bug", artifact, digest, notes: options.notes ?? [] });
      },
      addCaseFromRun: async (req: AddEvalCaseFromRunRequest) => {
        calls.adds.push(req);
        return create(EvalSchema, {
          metadata: { slug: "agt-01support-evals", version: { message: "case finds-the-bug from run run_1" } },
          spec: { agentId: "agt_01support" },
          status: { digest: "abcdef0123456789" },
        });
      },
    },
  } as unknown as Stigmer;
  return { client, calls };
}

function fakeFolder(existing: string[] = []) {
  const extracted: Array<{ dir: string; size: number }> = [];
  let stderr = "";
  const io: CaseFolderIo = {
    exists: async (path) => existing.includes(path),
    extract: (archive, dir) => {
      extracted.push({ dir, size: archive.length });
      return 2;
    },
    stderr: { write: (text) => void (stderr += text) },
  };
  return { io, extracted, err: () => stderr };
}

async function refusal(promise: Promise<unknown>): Promise<UsageError> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(UsageError);
  return error as UsageError;
}

describe("writeEvalCaseFromRun, writing the case here", () => {
  it("unzips the server's case under evals/<the case it named> and says where, with each note", async () => {
    const { client, calls } = await fakeClient({ notes: ["report.pdf (12 MB) is too large to keep with the case, so the case runs without it"] });
    const folder = fakeFolder();
    expect(await writeEvalCaseFromRun(client, "run_1", {}, folder.io)).toEqual({ kind: "written", caseDir: "evals/finds-the-bug" });
    expect(calls.builds.map((req) => [req.runId, req.caseName, req.skill])).toEqual([["run_1", "", ""]]);
    expect(folder.extracted.map((entry) => entry.dir)).toEqual(["evals"]);
    expect(folder.err()).toContain("Wrote evals/finds-the-bug (2 files).");
    expect(folder.err()).toContain("Fill in the PASS line of evals/finds-the-bug/graders/criteria.md");
    expect(folder.err()).toContain("Note: report.pdf (12 MB) is too large to keep with the case, so the case runs without it\n");
  });

  it("hands --pass and --fail to the server, trimmed, and asks for no PASS line once one is given", async () => {
    const { client, calls } = await fakeClient();
    const folder = fakeFolder();
    await writeEvalCaseFromRun(client, "run_1", { pass: "  names the off-by-one ", fail: "missed it" }, folder.io);
    expect(calls.builds.map((req) => [req.passWhen, req.failWhen])).toEqual([["names the off-by-one", "missed it"]]);
    expect(folder.err()).not.toContain("Fill in the PASS line");
    expect(folder.err()).toContain("Push the folder it is in: `stigmer push eval <folder> --agent <agent>` for an agent's evals");
  });

  it("hands --name and --skill to the server and honours --dir", async () => {
    const { client, calls } = await fakeClient({ caseName: "custom", files: { "custom/prompt.md": "Hi.\n" } });
    const folder = fakeFolder();
    expect(await writeEvalCaseFromRun(client, "run_2", { dir: "suite/", name: "custom", skill: " thermos : review " }, folder.io)).toEqual({
      kind: "written",
      caseDir: "suite/custom",
    });
    expect(calls.builds.map((req) => [req.caseName, req.skill])).toEqual([["custom", "thermos:review"]]);
    expect(folder.extracted.map((entry) => entry.dir)).toEqual(["suite"]);
  });

  it("refuses an archive that does not match its digest, one with an entry outside its case, and an existing case directory, writing nothing", async () => {
    const tampered = await fakeClient({ digest: "0".repeat(64) });
    const first = fakeFolder();
    expect((await refusal(writeEvalCaseFromRun(tampered.client, "run_1", {}, first.io))).message).toContain("does not match its digest");
    const climbing = await fakeClient({ files: { ...FILES, "elsewhere/notes.md": "x" } });
    expect((await refusal(writeEvalCaseFromRun(climbing.client, "run_1", {}, first.io))).message).toContain(
      "holds 'elsewhere/notes.md', outside its case directory 'finds-the-bug'",
    );
    const plain = await fakeClient();
    const taken = fakeFolder(["evals/finds-the-bug"]);
    expect((await refusal(writeEvalCaseFromRun(plain.client, "run_1", {}, taken.io))).message).toBe(
      "evals/finds-the-bug already exists; choose another --name, or remove it first",
    );
    expect([first.extracted, taken.extracted]).toEqual([[], []]);
  });
});

describe("writeEvalCaseFromRun, adding the case to its agent's evals", () => {
  it("adds it naming only the run, and prints the new version and the agent to run", async () => {
    const { client, calls } = await fakeClient();
    const folder = fakeFolder();
    expect(await writeEvalCaseFromRun(client, "run_1", { add: true, name: "finds-the-bug" }, folder.io)).toEqual({
      kind: "added",
      agentId: "agt_01support",
      digest: "abcdef0123456789",
    });
    expect(calls.adds.map((req) => [req.runId, req.caseName])).toEqual([["run_1", "finds-the-bug"]]);
    expect(calls.builds).toEqual([]);
    expect(folder.extracted).toEqual([]);
    expect(folder.err()).toContain("Added the case to its agent's evals as version sha256:abcdef012345 (case finds-the-bug from run run_1).");
    expect(folder.err()).toContain("Fill in the PASS line of its graders/criteria.md: `stigmer download eval --agent agt_01support` gives the folder back.");
  });

  it("hands --pass to the add and points at running the agent's evals, not at filling a line in", async () => {
    const { client, calls } = await fakeClient();
    const folder = fakeFolder();
    await writeEvalCaseFromRun(client, "run_1", { add: true, pass: "names the off-by-one" }, folder.io);
    expect(calls.adds.map((req) => [req.passWhen, req.failWhen])).toEqual([["names the off-by-one", ""]]);
    expect(folder.err()).toContain("Run it: `stigmer eval run --agent agt_01support`.");
    expect(folder.err()).not.toContain("Fill in the PASS line");
  });

  it("prints no message when the version carries none, and a placeholder when the evals name no agent", async () => {
    const { client } = await fakeClient();
    (client.eval as unknown as { addCaseFromRun: () => Promise<unknown> }).addCaseFromRun = async () =>
      create(EvalSchema, { status: { digest: "abcdef0123456789" } });
    const folder = fakeFolder();
    await writeEvalCaseFromRun(client, "run_1", { add: true }, folder.io);
    expect(folder.err()).toContain("as version sha256:abcdef012345.\n");
    expect(folder.err()).toContain("`stigmer download eval --agent <agent>`");
  });
});

describe("writeEvalCaseFromRun, refused before anything is sent", () => {
  it("refuses a bad --name, a bad --skill and --dir beside --add", async () => {
    const { client, calls } = await fakeClient();
    const folder = fakeFolder();
    expect((await refusal(writeEvalCaseFromRun(client, "run_1", { name: "Bad Name" }, folder.io))).message).toContain(
      "--name 'Bad Name' is not a case name",
    );
    expect((await refusal(writeEvalCaseFromRun(client, "run_1", { skill: "review" }, folder.io))).message).toContain(
      "--skill 'review' names no skill",
    );
    expect((await refusal(writeEvalCaseFromRun(client, "run_1", { add: true, dir: "evals" }, folder.io))).message).toContain(
      "with --add the case goes into the agent's evals instead",
    );
    expect((await refusal(writeEvalCaseFromRun(client, "run_1", { pass: "one\ntwo" }, folder.io))).message).toBe(
      "--pass takes one sentence on one line",
    );
    expect((await refusal(writeEvalCaseFromRun(client, "run_1", { fail: "x".repeat(501) }, folder.io))).message).toContain(
      "--fail is 501 characters",
    );
    expect([calls.builds, calls.adds, folder.extracted]).toEqual([[], [], []]);
  });
});
