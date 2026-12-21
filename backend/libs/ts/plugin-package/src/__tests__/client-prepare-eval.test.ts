/**
 * Pins `prepareEvalArchive`, every client's eval push: the run output
 * under `results/` left out before the archive is built (so one suite has
 * one digest whatever ran in between) and counted as ignored; the digest
 * the deterministic archive's, so it equals the server's `status.digest`;
 * the offline reading the server's own (`readEvalFolder`); a folder
 * holding a plugin manifest refused as a plugin; a folder with no case
 * that loads refused with the reader's findings. `prepareEvalFromTree`, the
 * lazy form a picked folder takes: selected as the CLI's walk selects it
 * (the ignore files, so one folder has one digest), reading the ignore
 * files and the selected bytes only, and refusing an over-budget selection
 * before a selected byte is read; `results/` left out before both, so an
 * earlier run's output is neither counted nor read.
 */

import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { archivePlugin, digestArchive } from "../client/archive.js";
import type { LazyCandidate } from "../client/prepare.js";
import { prepareEvalArchive, prepareEvalFromTree } from "../client/prepare-eval.js";
import { type SelectionStats, selectPluginFiles } from "../client/select.js";
import type { PluginFiles } from "../files.js";
import { inMemoryPluginFiles } from "../files.js";
import { readEvalFolder } from "../evals/read-eval-suite.js";
import { directoryPluginFiles } from "../__test-utils__/directory-files.js";

const FOLDER = fileURLToPath(new URL("./fixtures/evals/commit-helper/evals", import.meta.url));

function selectionOf(files: PluginFiles): { files: PluginFiles; stats: SelectionStats } {
  return {
    files,
    stats: {
      filesIncluded: files.entries.length,
      filesIgnored: 0,
      dirsSkipped: 0,
      totalSize: files.entries.reduce((total, entry) => total + entry.size, 0),
    },
  };
}

describe("prepareEvalArchive", () => {
  it("leaves results/ out, archives the rest deterministically, and reads it as the server will", async () => {
    const all = directoryPluginFiles(FOLDER);
    const results = all.entries.filter((entry) => entry.path.startsWith("results/"));
    expect(results.length).toBeGreaterThan(0);

    const outcome = await prepareEvalArchive(selectionOf(all));
    if (!outcome.ok) throw new Error(`refused: ${outcome.kind}`);
    const { prepared } = outcome;

    expect(prepared.files.entries.some((entry) => entry.path.startsWith("results/"))).toBe(false);
    expect(prepared.files.entries).toHaveLength(all.entries.length - results.length);
    expect(prepared.stats).toEqual({
      filesIncluded: all.entries.length - results.length,
      filesIgnored: results.length,
      dirsSkipped: 1,
      totalSize:
        all.entries.reduce((total, entry) => total + entry.size, 0) -
        results.reduce((total, entry) => total + entry.size, 0),
    });
    expect(prepared.digest).toBe(await digestArchive(archivePlugin(prepared.files)));
    expect(prepared.digest).toBe(await digestArchive(prepared.archive));
    expect(prepared.suite).toEqual(readEvalFolder(prepared.files));
    expect(prepared.suite.cases).toHaveLength(3);
  });

  it("gives one digest for one suite whatever results/ holds", async () => {
    const files = (extra: Record<string, string>) =>
      inMemoryPluginFiles(
        new Map(Object.entries({ "c/prompt.md": "Hi.", "c/graders/judge.md": "---\ntype: llm\n---\nPASS if it answers.\n", ...extra })),
      );
    const before = await prepareEvalArchive(selectionOf(files({})));
    const after = await prepareEvalArchive(selectionOf(files({ "results/run/aggregate-result.json": "{}" })));
    if (!before.ok || !after.ok) throw new Error("refused");
    expect(after.prepared.digest).toBe(before.prepared.digest);
  });

  it("refuses a folder holding a plugin manifest: its evals/ folder is the eval", async () => {
    const outcome = await prepareEvalArchive(
      selectionOf(inMemoryPluginFiles(new Map([[".claude-plugin/plugin.json", "{\"name\":\"x\"}"], ["evals/c/prompt.md", "Hi."]]))),
    );
    expect(outcome).toEqual({ ok: false, kind: "plugin-folder" });
  });

  it("refuses a folder where no case loads, with the reader's findings", async () => {
    const outcome = await prepareEvalArchive(selectionOf(inMemoryPluginFiles(new Map([["c/prompt.md", "Hi."]]))));
    expect(outcome.ok).toBe(false);
    if (outcome.ok || outcome.kind !== "no-cases") throw new Error("expected a no-cases refusal");
    expect(outcome.findings.map((finding) => finding.path)).toEqual(["c"]);
  });

  it("refuses an empty folder with no findings", async () => {
    const outcome = await prepareEvalArchive(selectionOf(inMemoryPluginFiles(new Map([["README.md", "notes"]]))));
    expect(outcome).toEqual({ ok: false, kind: "no-cases", findings: [] });
  });
});

/** A tree held in memory as a lazily-read one, recording which paths were read. */
function lazyTree(files: Record<string, string>): { candidates: LazyCandidate[]; reads: string[] } {
  const encoder = new TextEncoder();
  const reads: string[] = [];
  const candidates = Object.entries(files).map(([path, text]) => {
    const bytes = encoder.encode(text);
    return {
      path,
      size: bytes.length,
      read: async () => {
        reads.push(path);
        return bytes;
      },
    };
  });
  return { candidates, reads };
}

const PICKED = {
  ".gitignore": "scratch/\n",
  "c/prompt.md": "Hi.",
  "c/graders/judge.md": "---\ntype: llm\n---\nPASS if it answers.\n",
  "scratch/notes.md": "not a case",
  "results/run/aggregate-result.json": "{}",
};

describe("prepareEvalFromTree", () => {
  it("selects a picked folder as the CLI's walk does, so one folder has one digest", async () => {
    const tree = lazyTree(PICKED);
    const outcome = await prepareEvalFromTree(tree.candidates, { respectGitignore: true });
    if (!outcome.ok) throw new Error(`refused: ${outcome.kind}`);

    const bytes = new Map(Object.entries(PICKED).map(([path, text]) => [path, new TextEncoder().encode(text)]));
    const walked = selectPluginFiles(
      [...bytes].map(([path, content]) => ({ path, size: content.length })),
      (path) => bytes.get(path) ?? new Uint8Array(),
      { respectGitignore: true },
    );
    const cli = await prepareEvalArchive(walked);
    if (!cli.ok) throw new Error(`refused: ${cli.kind}`);
    expect(outcome.prepared.digest).toBe(cli.prepared.digest);
    expect(outcome.prepared.files.entries.map((entry) => entry.path)).not.toContain("scratch/notes.md");
  });

  it("reads the ignore file and the selected files only, never an ignored file's bytes", async () => {
    const tree = lazyTree(PICKED);
    await prepareEvalFromTree(tree.candidates, { respectGitignore: true });
    expect(tree.reads).toContain(".gitignore");
    expect(tree.reads).toContain("c/prompt.md");
    expect(tree.reads).not.toContain("scratch/notes.md");
  });

  it("refuses an over-budget selection before a selected byte is read", async () => {
    const tree = lazyTree({ ...PICKED, "c/files/ledger.csv": "x".repeat(2_000) });
    const outcome = await prepareEvalFromTree(tree.candidates, { respectGitignore: true, maxBytes: 1_000 });
    expect(outcome).toMatchObject({ ok: false, kind: "too-large", maxBytes: 1_000 });
    expect(tree.reads).toEqual([".gitignore"]);
  });

  it("leaves results/ out before the budget and the reads: a large earlier run's output neither refuses nor is read", async () => {
    const withResults = { ...PICKED, "results/run-1/report.json": "x".repeat(5_000) };
    const tree = lazyTree(withResults);
    const outcome = await prepareEvalFromTree(tree.candidates, { respectGitignore: true, maxBytes: 1_000 });
    if (!outcome.ok) throw new Error(`refused: ${outcome.kind}`);
    expect(tree.reads).not.toContain("results/run-1/report.json");
    expect(outcome.prepared.files.entries.map((entry) => entry.path)).not.toContain("results/run-1/report.json");

    const bytes = new Map(Object.entries(withResults).map(([path, text]) => [path, new TextEncoder().encode(text)]));
    const walked = selectPluginFiles(
      [...bytes].map(([path, content]) => ({ path, size: content.length })),
      (path) => bytes.get(path) ?? new Uint8Array(),
      { respectGitignore: true },
    );
    const cli = await prepareEvalArchive(walked);
    if (!cli.ok) throw new Error(`refused: ${cli.kind}`);
    expect(outcome.prepared.digest).toBe(cli.prepared.digest);
    expect(outcome.prepared.stats).toEqual(cli.prepared.stats);
  });

  it("refuses a picked plugin folder as a plugin, as a selected one is refused", async () => {
    const tree = lazyTree({ ".claude-plugin/plugin.json": "{\"name\":\"x\"}", "evals/c/prompt.md": "Hi." });
    expect(await prepareEvalFromTree(tree.candidates, { respectGitignore: true })).toEqual({ ok: false, kind: "plugin-folder" });
  });
});
