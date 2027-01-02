/**
 * Pins Quality's Overview picture (`QualityPicture`) rendered with its
 * props, for what the whole tab's tests (`QualityRooms.test.tsx`) don't
 * reach: more versions used than the picture shows, saying how many and
 * opening Versions from that line, and a version's head opening Versions at
 * it; past eight own cases, the first six with "Show all" and the rest in
 * words; a case a going eval run on the current version hasn't
 * finished drawn as running in that column; a picture that loads
 * first still learns it is narrow once its reads answer; failing or
 * too-large counts keeping the five newest versions from history without
 * claiming how many were used; and `pictureVersionsOf` keeping the
 * agent's version history when the counts can't be read.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { create } from "@bufbuild/protobuf";
import { AgentQualityReportSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { VersionEntry } from "@stigmer/react-core";
import { agentEvalRunWith } from "../../../eval-run/__tests__/eval-fixture.agent";
import type { VersionCaseResult, VersionEval } from "../../../score/quality-view";
import { QualityPicture, pictureVersionsOf, type QualityPictureProps } from "../QualityPicture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Six versions, the sixth the current one. */
const HASHES = ["1", "2", "3", "4", "5", "6"].map((digit) => digit.repeat(64));
const CURRENT = HASHES[5] ?? "";
const VERSIONS: readonly VersionEntry[] = [...HASHES].reverse().map((hash, index) => ({
  id: hash,
  timestamp: new Date(Date.UTC(2026, 6, 6 - index)),
  number: 6 - index,
  label: hash.slice(0, 8),
  isCurrent: hash === CURRENT,
}));
const labelOf = (hash: string) => {
  const entry = VERSIONS.find((version) => version.id === hash);
  return entry?.number !== undefined ? `Version ${entry.number}` : hash.slice(0, 8);
};

/** Every version answered twice, none with a problem. */
const REPORT = create(AgentQualityReportSchema, {
  total: { runs: 12, flaggedRuns: 0 },
  versions: HASHES.map((hash) => ({ agentVersionHash: hash, summary: { runs: 2, flaggedRuns: 0 } })),
});

function own(caseName: string, passed: boolean): VersionCaseResult {
  return { set: "agent", plugin: "", caseName, passed, tries: 3, triesPassed: passed ? 3 : 0, why: "", runId: "evr_1" };
}

function renderPicture(props: Partial<QualityPictureProps> = {}, results: ReadonlyMap<string, VersionEval> = new Map(), names: readonly string[] = ["late-invoice"]) {
  const calls = { onOpenVersions: vi.fn(), onOpenAnswers: vi.fn(), onOpenCase: vi.fn(), onCompare: vi.fn() };
  render(
    <QualityPicture
      viewer={{ guest: false }}
      editable
      report={{ kind: "ready", report: REPORT }}
      cases={{ kind: "ready", own: names, plugins: false, results }}
      versions={VERSIONS}
      current={CURRENT}
      labelOf={labelOf}
      {...calls}
      {...props}
    />,
  );
  return calls;
}

describe("QualityPicture", () => {
  it("says the results couldn't be read, draws no version as never run, and reads them again on Try again", () => {
    const retry = vi.fn();
    renderPicture({ cases: { kind: "results-failed", retry } });
    expect(screen.getByText(/The results couldn\u2019t be read just now\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Compare two versions" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("says how many versions were used when it shows only the newest five, and opens Versions from that line", () => {
    const { onOpenVersions } = renderPicture();
    expect(screen.getByText(/^The 5 newest of/).textContent).toBe(
      "The 5 newest of 6 versions used in the last 90 days. Compare two versions can pick any of them.",
    );
    fireEvent.click(screen.getByRole("button", { name: "6 versions" }));
    expect(onOpenVersions).toHaveBeenCalledTimes(1);
    expect(onOpenVersions.mock.calls[0]).toEqual([]);
  });

  it("opens Versions at a version from its head", () => {
    const { onOpenVersions } = renderPicture();
    expect(screen.queryByRole("button", { name: "Version 1" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Version 6 \u00b7 current" }));
    expect(onOpenVersions).toHaveBeenLastCalledWith(CURRENT);
    fireEvent.click(screen.getByRole("button", { name: "Version 2" }));
    expect(onOpenVersions).toHaveBeenLastCalledWith(HASHES[1]);
  });

  it("shows six of nine cases, says in words how the other three do now, and shows them all on Show all", () => {
    const names = Array.from({ length: 9 }, (_, index) => `case-${index + 1}`);
    // Seven fail on the current version and two didn't run there: failing first, so six failing show.
    const results = new Map([[CURRENT, { rate: null, runId: "evr_1", cases: names.slice(0, 7).map((name) => own(name, false)) }]]);
    renderPicture({}, results, names);
    const grid = screen.getByRole("list", { name: "Cases on each version" });
    expect(within(grid).getAllByRole("button").map((row) => row.textContent?.split(",")[0])).toEqual([
      "Case 1",
      "Case 2",
      "Case 3",
      "Case 4",
      "Case 5",
      "Case 6",
    ]);
    expect(screen.getByText("of the other 3, 1 fail, 2 not run", { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all 9" }));
    expect(within(grid).getAllByRole("button")).toHaveLength(9);
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
  });

  it("marks a case that ran and wasn't graded apart from not run, and keys the mark only when one is drawn", () => {
    renderPicture({}, new Map([[CURRENT, { rate: null, runId: "evr_1", cases: [own("late-invoice", true)] }]]));
    expect(within(screen.getByRole("list", { name: "What the marks mean" })).queryByText("Not graded")).toBeNull();
    cleanup();
    const results = new Map([
      [CURRENT, { rate: null, runId: "evr_1", cases: [], notGraded: [{ set: "agent" as const, plugin: "", caseName: "late-invoice", why: "", runId: "evr_1" }] }],
    ]);
    renderPicture({}, results);
    const row = within(screen.getByRole("list", { name: "Cases on each version" })).getByRole("button");
    expect(row.textContent).toContain("Version 6: Ran, not graded");
    expect(row.textContent).not.toContain("Version 6: Not run on this version");
    expect(within(screen.getByRole("list", { name: "What the marks mean" })).getByText("Not graded")).toBeTruthy();
  });

  it("draws a case as running in the current column while a going eval run there hasn't finished it", () => {
    const going = agentEvalRunWith([], { id: "evr_2", version: CURRENT, phase: EvalRunPhase.running });
    const results = new Map([[HASHES[4] ?? "", { rate: null, runId: "evr_1", cases: [own("late-invoice", true)] }]]);
    renderPicture({ running: going }, results);
    const row = within(screen.getByRole("list", { name: "Cases on each version" })).getByRole("button");
    expect(row.textContent).toContain("Version 6: Running now");
    expect(row.textContent).toContain("Version 5: Passed");
    expect(screen.getByText(/^Running now: 4 of 4 tries done/)).toBeTruthy();
  });

  it("shows three versions on a narrow screen when the reads answer after it drew loading", () => {
    // Every element is 390 px wide, as on a phone; no resize ever fires.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ width: 390, height: 600 }));
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const picture = (ready: boolean): ReactElement => (
      <QualityPicture
        viewer={{ guest: false }}
        editable
        report={ready ? { kind: "ready", report: REPORT } : { kind: "loading" }}
        cases={ready ? { kind: "ready", own: ["late-invoice"], plugins: false, results: new Map() } : { kind: "loading" }}
        versions={VERSIONS}
        current={CURRENT}
        labelOf={labelOf}
        onOpenAnswers={() => undefined}
        onOpenCase={() => undefined}
        onCompare={() => undefined}
      />
    );
    const { rerender } = render(picture(false));
    expect(screen.getByText("Loading the picture of every version")).toBeDefined();
    rerender(picture(true));
    expect(screen.getByText(/^The 3 newest of/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Version 3" })).toBeNull();
    expect(screen.getByRole("button", { name: "Version 4" })).toBeDefined();
  });
  it("keeps the five newest versions from history when the counts fail or are too large, without claiming how many were used", () => {
    const results = new Map<string, VersionEval>([
      [HASHES[4] ?? "", { rate: null, runId: "evr_5", cases: [own("late-invoice", true)] }],
      [CURRENT, { rate: null, runId: "evr_6", cases: [own("late-invoice", true)] }],
    ]);
    for (const report of [{ kind: "failed" } as const, { kind: "too-large" } as const]) {
      renderPicture({ report }, results);
      expect(screen.queryByRole("button", { name: "Version 1" })).toBeNull();
      for (const label of ["Version 2", "Version 3", "Version 4", "Version 5", "Version 6 \u00b7 current"]) {
        expect(screen.getByRole("button", { name: label })).toBeTruthy();
      }
      expect(screen.queryByText(/^The 5 newest of/)).toBeNull();
      expect(screen.getAllByText("None ran")).toHaveLength(3);
      expect(screen.getByRole("button", { name: "Compare two versions" })).toBeTruthy();
      cleanup();
    }
  });
});

describe("pictureVersionsOf", () => {
  it("takes the versions used, those a case ran on and the current one, oldest first", () => {
    const results = new Map<string, VersionEval>([
      [HASHES[1] ?? "", { rate: null, runId: "evr_2", cases: [own("late-invoice", true)] }],
      [HASHES[3] ?? "", { rate: null, runId: "evr_4", cases: [own("late-invoice", false)] }],
    ]);
    // No report: the counts couldn't be read, so the version history keeps every recent version.
    expect(pictureVersionsOf(null, VERSIONS, CURRENT, results)).toEqual(HASHES);
    expect(pictureVersionsOf(null, VERSIONS, CURRENT)).toEqual(HASHES);
    expect(pictureVersionsOf(null, [], CURRENT, results)).toEqual([HASHES[1], HASHES[3], CURRENT]);
    expect(pictureVersionsOf(REPORT, VERSIONS, CURRENT, results)).toEqual(HASHES);
  });
});
