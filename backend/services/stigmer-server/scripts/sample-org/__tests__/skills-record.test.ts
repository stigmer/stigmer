// chart-of-accounts as the skills' design draws it: each version's package
// holds the drawn files (the accounts list counted as drawn, the lookup
// script only from Version 3), the same bytes every seed so a re-push mints
// no version, and every record day in the order the server numbers it,
// each agent naming the skill in a version after its first.
// Domain: development tool (the sample organization).
import { describe, expect, it } from "vitest";

import { openArchiveFiles } from "../../../src/archive/open-files.js";
import { chartArchive } from "../archives.js";
import { LISTERS, LIST } from "../record/agents.js";
import {
  accountsCsv,
  CHART_FIRST,
  CHART_NAMED,
  CHART_VERSIONS,
} from "../record/skills.js";

const paths = (n: 2 | 3): string[] =>
  openArchiveFiles(chartArchive(n), "skill")
    .files.entries.map((e) => e.path)
    .sort();

describe("chart-of-accounts' drawn record", () => {
  it("packs each version's files as drawn", () => {
    expect(paths(2)).toEqual([
      "SKILL.md",
      "references/accounts.csv",
      "references/examples.md",
    ]);
    expect(paths(3)).toEqual([
      "SKILL.md",
      "references/accounts.csv",
      "references/examples.md",
      "scripts/lookup_account.py",
    ]);
  });

  it("counts the accounts list's rows as the design does, travel and meals split from Version 3", () => {
    expect(accountsCsv(2)).toHaveLength(213);
    expect(accountsCsv(3)).toHaveLength(213);
    expect(accountsCsv(2)).toContain("Skyline Air,6400,Travel and meals");
    expect(accountsCsv(3)).toContain("Skyline Air,6410,Travel");
    expect(accountsCsv(3)).toContain("Corner Bistro,6420,Meals");
  });

  it("writes the same bytes for the same version, so a re-push mints no version", () => {
    expect(
      Buffer.from(chartArchive(3)).equals(Buffer.from(chartArchive(3))),
    ).toBe(true);
    expect(
      Buffer.from(chartArchive(2)).equals(Buffer.from(chartArchive(3))),
    ).toBe(false);
  });

  it("dates every version after the one before, Version 3 alone tagged", () => {
    const days = [CHART_FIRST.d, ...CHART_VERSIONS.map((v) => v.d)];
    expect([...days].sort()).toEqual(days);
    expect(new Set(days).size).toBe(days.length);
    expect(CHART_VERSIONS.map((v) => v.tag ?? "")).toEqual(["", "stable"]);
  });

  it("names the skill in each agent's second version, after its first and after Version 1", () => {
    const triage = LIST.find((a) => a.slug === "support-triage");
    const close = LISTERS.find((a) => a.org === "acme");
    expect(triage?.d.localeCompare(CHART_NAMED["support-triage"].d)).toBe(-1);
    expect(close?.d.localeCompare(CHART_NAMED["month-end-close"].d)).toBe(-1);
    // Support triage follows the tag, so it names the skill once Version 3 is tagged.
    expect(
      CHART_NAMED["support-triage"].d.localeCompare(CHART_VERSIONS[1]?.d ?? ""),
    ).toBe(1);
    expect(CHART_NAMED["month-end-close"].d.localeCompare(CHART_FIRST.d)).toBe(
      1,
    );
  });
});
