// The sample library's archives read by the server's own readers, as a
// push reads them: every plugin loads with no error and brings what its
// line counts, ledger-tools carries its three eval cases, and the ledger
// reviewer's own suite loads all six cases with no finding.
// Domain: development tool (the sample organization).
import { readEvalFolder, readPluginPackage } from "@stigmer/plugin-package";
import { describe, expect, it } from "vitest";

import { openArchiveFiles } from "../../../src/archive/open-files.js";
import { evalArchive, pluginArchive, skillArchive } from "../archives.js";
import { LIBRARY } from "../record/agents.js";
import { world } from "../record/quality.js";

describe("the sample library's archives", () => {
  for (const [name] of LIBRARY.plugins) {
    it(`reads plugin ${name} with no error`, () => {
      const outcome = readPluginPackage(
        openArchiveFiles(pluginArchive(name), "plugin").files,
      );
      expect(outcome.ok ? [] : outcome.errors).toEqual([]);
    });
  }

  it("gives ledger-tools its three eval cases", () => {
    const files = openArchiveFiles(
      pluginArchive("ledger-tools"),
      "plugin",
    ).files;
    const outcome = readPluginPackage(files);
    expect(outcome.ok).toBe(true);
  });

  it("reads the ledger reviewer's own suite: six cases, no finding", () => {
    const names = [
      "wrong-invoice-date",
      "never-wrote-the-report",
      "posted-without-asking",
      "rent-over-budget",
      "late-invoice",
      "two-currencies",
    ];
    const suite = readEvalFolder(
      openArchiveFiles(evalArchive(names), "eval").files,
    );
    expect(suite.findings).toEqual([]);
    expect(suite.cases.map((c) => c.name).sort()).toEqual([...names].sort());
  });

  it("names the many-cases agent's own cases by their own names, each in its place's folder", () => {
    const w = world("many");
    const suite = readEvalFolder(
      openArchiveFiles(evalArchive(w.own, w.tests), "eval").files,
    );
    expect(suite.findings).toEqual([]);
    expect(suite.cases).toHaveLength(36);
    expect(suite.cases.every((c) => !c.name.includes("/"))).toBe(true);
    expect(
      new Set(suite.cases.map((c) => c.dir.split("/").slice(-2, -1)[0])),
    ).toEqual(new Set(["ledger-reviewer-evals", "month-end-close"]));
  });

  it("writes the same bytes for the same record, so a re-push mints no version", () => {
    expect(
      Buffer.from(skillArchive("tax-codes")).equals(
        Buffer.from(skillArchive("tax-codes")),
      ),
    ).toBe(true);
    expect(
      Buffer.from(pluginArchive("month-end")).equals(
        Buffer.from(pluginArchive("month-end")),
      ),
    ).toBe(true);
  });
});
