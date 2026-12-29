/**
 * Pins Quality's Runs room, rendered with its props:
 * - `runWhatOf`: what a run ran, its cases by their names in words and
 *   its own and its plugins' counted apart ("All 3: 2 of its own, 1 from
 *   its plugins", "All 2 of its own cases", "Its one case", "All 2 cases
 *   it had then", "Late invoice only", "A, B and C only", "4 picked
 *   cases", "Cases matching review-*", "Cases tagged …"), with the plugin
 *   it compared and the models it ran on by name;
 * - `runEndedOf`: running (pending too), couldn't start, cancelled,
 *   stopped at its limit, and nothing for a run that simply finished;
 * - the room: runs under the version each ran on, the current one marked
 *   "current"; a row's time, who started it, how it ended, "not counted
 *   for this version" for a run on another model, its cases passed or
 *   tries done, its cost;
 *   twenty first, then Show older runs, reading the next page only when
 *   the loaded ones run out; Run evals for an editor while none goes;
 * - a guest's words, loading, a read that failed (with and without runs
 *   from before), an older page that failed, and "No eval runs yet.";
 * - a row opening the eval run's pop-up through `onOpenRun`, which
 *   `openRunId` draws with that run's results, titled by its UTC minute and
 *   lined with what it ran, its version, its cost and who started it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalRunSchema, type EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunTargetSchema, type EvalRunTarget } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { EvalRunPartialReason, EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { ApiResourceAuditActorSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import type { UseEvalRunsReturn } from "../../../eval-run/useEvalRuns";
import { agentEvalRunWith } from "../../../eval-run/__tests__/eval-fixture.agent";
import { ACME_ID } from "../../../organization/__tests__/org-fixture";
import { RUNS_FIRST, RunsRoom, runEndedOf, runWhatOf, type RunsRoomProps } from "../RunsRoom";

vi.mock("../../../eval-run/useEvalRun.js", () => ({
  useEvalRun: () => ({ evalRun: null, isLoading: false, error: null, refetch: () => {} }),
}));

vi.mock("../../../eval-run/EvalRunResults.js", () => ({
  EvalRunResults: ({ evalRunId, subjectSlug, canEdit, onClose }: { evalRunId: string; subjectSlug: string; canEdit: boolean; onClose?: () => void }) => (
    <>
      <p>{`Results of ${evalRunId} about ${subjectSlug}${canEdit ? ", editable" : ""}`}</p>
      <button type="button" onClick={onClose}>
        The results' own Close
      </button>
    </>
  ),
}));

afterEach(cleanup);

const V1 = "1".repeat(64);
const V2 = "2".repeat(64);
const V3 = "3".repeat(64);
const NAMES: Readonly<Record<string, string>> = { [V1]: "Version 1", [V2]: "Version 2", [V3]: "Version 3" };
const labelOf = (hash: string) => NAMES[hash] ?? hash.slice(0, 8);

function ranOn(id: string, hash: string, opts: { readonly phase?: EvalRunPhase; readonly lateInvoice?: number } = {}): EvalRun {
  return agentEvalRunWith([], {
    id,
    version: hash,
    phase: opts.phase ?? EvalRunPhase.completed,
    evals: [
      {
        slug: "ledger",
        cases: [
          { name: "late-invoice", score: opts.lateInvoice ?? 0 },
          { name: "two-currencies", score: 1 },
        ],
      },
    ],
  });
}

function runsOf(evalRuns: readonly EvalRun[], more: Partial<UseEvalRunsReturn> = {}): UseEvalRunsReturn {
  return {
    evalRuns,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    hasMore: false,
    loadMore: vi.fn(),
    isLoadingMore: false,
    loadMoreError: null,
    ...more,
  };
}

function renderRoom(props: Partial<RunsRoomProps> = {}) {
  const onOpenRun = vi.fn();
  const onRunEvals = vi.fn();
  const all: RunsRoomProps = {
    agent: create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "ledger", name: "ledger" } }),
    viewer: { guest: false },
    runs: runsOf([ranOn("evr_3", V3), ranOn("evr_2", V2, { lateInvoice: 1 }), ranOn("evr_1", V3, { lateInvoice: 1 })]),
    current: V3,
    labelOf,
    canEdit: true,
    onOpenRun,
    onRunEvals,
    ...props,
  };
  const view = render(<RunsRoom {...all} />);
  return { ...view, onOpenRun, onRunEvals, props: all };
}

function model(modelName: string): EvalRunTarget {
  return create(EvalRunTargetSchema, { modelName });
}

function bareRun(spec: Record<string, unknown>, status: Record<string, unknown> = {}): EvalRun {
  return create(EvalRunSchema, {
    metadata: { id: "evr_9" },
    spec: { subject: { case: "agentId", value: "agt_1" }, ...spec },
    status,
  });
}

describe("runWhatOf", () => {
  it("counts every case the run held, its own and its plugins'", () => {
    const run = agentEvalRunWith([{ slug: "payroll", cases: [{ name: "pays-on-friday" }] }], {
      evals: [{ slug: "ledger", cases: [{ name: "late-invoice" }, { name: "two-currencies" }] }],
    });
    expect(runWhatOf(run)).toBe("All 3: 2 of its own, 1 from its plugins");
    expect(runWhatOf(agentEvalRunWith([], { evals: [{ slug: "ledger", cases: [{ name: "a" }, { name: "b" }] }] }))).toBe(
      "All 2 of its own cases",
    );
    expect(runWhatOf(agentEvalRunWith([{ slug: "payroll", cases: [{ name: "a" }, { name: "b" }] }], {}))).toBe("2 cases from payroll");
  });

  it("says a run of all its own cases had another count then, when the agent has another now", () => {
    const run = agentEvalRunWith([], { evals: [{ slug: "ledger", cases: [{ name: "a" }, { name: "b" }] }] });
    expect(runWhatOf(run, { ownNow: 5 })).toBe("All 2 cases it had then");
    expect(runWhatOf(run, { ownNow: 2 })).toBe("All 2 of its own cases");
  });

  it("says one case in the singular, and Its cases when the run lists none", () => {
    expect(runWhatOf(agentEvalRunWith([], { evals: [{ slug: "ledger", cases: [{ name: "late-invoice" }] }] }))).toBe("Its one case");
    expect(runWhatOf(bareRun({}))).toBe("Its cases");
  });

  it("names the one case a run asked for, and the pattern a run matched", () => {
    expect(runWhatOf(agentEvalRunWith([], { caseGlob: "late-invoice" }))).toBe("Late invoice only");
    expect(runWhatOf(agentEvalRunWith([], { caseGlob: "review-*" }))).toBe("Cases matching review-*");
    expect(runWhatOf(bareRun({ caseGlob: "late-?" }))).toBe("Cases matching late-?");
    expect(runWhatOf(bareRun({ caseGlob: "[ab]-case" }))).toBe("Cases matching [ab]-case");
  });

  it("names up to three picked cases, and counts more", () => {
    expect(runWhatOf(bareRun({ caseGlob: "{late-invoice,two-currencies}" }))).toBe("Late invoice and Two currencies only");
    expect(runWhatOf(bareRun({ caseGlob: "{a,b,c}" }))).toBe("A, B and C only");
    expect(runWhatOf(bareRun({ caseGlob: "{a,b,c,d}" }))).toBe("4 picked cases");
  });

  it("reads a brace pattern with other text, or with wildcards inside, as a pattern matched", () => {
    expect(runWhatOf(bareRun({ caseGlob: "review-{a,b}" }))).toBe("Cases matching review-{a,b}");
    expect(runWhatOf(bareRun({ caseGlob: "{a,b*}" }))).toBe("Cases matching {a,b*}");
  });

  it("names the tags a run asked for", () => {
    expect(runWhatOf(bareRun({ caseTags: ["smoke", "billing"] }))).toBe("Cases tagged smoke, billing");
  });

  it("adds the plugin it compared and the models it ran on", () => {
    const compared = agentEvalRunWith([{ slug: "payroll", cases: [{ name: "pays-on-friday" }] }], { compared: "payroll" });
    expect(runWhatOf(compared)).toBe("1 case, with and without payroll");
    const ownCompared = agentEvalRunWith([{ slug: "payroll", cases: [{ name: "pays-on-friday" }] }], {
      compared: "payroll",
      evals: [{ slug: "ledger", cases: [{ name: "a" }, { name: "b" }] }],
    });
    expect(runWhatOf(ownCompared)).toBe("All 2, with and without payroll");
    const oneModel = agentEvalRunWith([], { targets: [model("gpt-5")], evals: [{ slug: "ledger", cases: [{ name: "late-invoice" }] }] });
    expect(runWhatOf(oneModel)).toBe("Its one case, on another model");
    expect(runWhatOf(oneModel, { modelNames: ["GPT-5"] })).toBe("Its one case, on GPT-5");
    const twoModels = agentEvalRunWith([], { targets: [model("gpt-5"), model("gemini-3")], caseGlob: "late-invoice" });
    expect(runWhatOf(twoModels)).toBe("Late invoice only, on 2 other models");
    expect(runWhatOf(twoModels, { modelNames: ["GPT-5", "Gemini 3"] })).toBe("Late invoice only, on GPT-5 and Gemini 3");
  });
});

describe("a run whose cases weren't graded", () => {
  it("says how many ran and weren't graded on its row, and nothing when every case was graded", () => {
    const unjudged = ranOn("evr_3", V3);
    const side = unjudged.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!;
    side.gradedTries = 0;
    side.tries = [];
    renderRoom({ runs: runsOf([unjudged, ranOn("evr_2", V2, { lateInvoice: 1 })]) });
    const rows = screen.getAllByRole("button").map((row) => row.textContent ?? "");
    expect(rows.filter((row) => row.includes("1 case not graded"))).toHaveLength(1);
    expect(rows.filter((row) => row.includes("not graded"))).toHaveLength(1);
    // Its one graded case failed, so a cross; a run whose graded cases all passed warns instead.
    const marked = screen.getAllByRole("button").find((row) => (row.textContent ?? "").includes("1 case not graded"));
    expect(marked?.querySelector(".lucide-triangle-alert")).toBeNull();
  });

  it("warns, never crosses, a run whose graded cases all passed and some weren't graded", () => {
    const unjudged = ranOn("evr_3", V3, { lateInvoice: 1 });
    const side = unjudged.status!.evals[0]!.cases[1]!.targets[0]!.withPlugin!;
    side.gradedTries = 0;
    side.tries = [];
    unjudged.status!.aggregates = { ...unjudged.status!.aggregates!, casesPassed: 1, casesTotal: 1 };
    renderRoom({ runs: runsOf([unjudged]) });
    const marked = screen.getAllByRole("button").find((row) => (row.textContent ?? "").includes("1 case not graded"));
    expect(marked?.querySelector(".lucide-triangle-alert")).not.toBeNull();
    expect(marked?.querySelector(".lucide-x")).toBeNull();
    // Counted against every case that ran, the one not graded among them.
    expect(marked?.textContent).toContain("1 of 2");
  });
});

describe("runEndedOf", () => {
  it("says running while a run is pending or running", () => {
    expect(runEndedOf(bareRun({}, { phase: EvalRunPhase.running }))).toBe("running");
    expect(runEndedOf(bareRun({}, { phase: EvalRunPhase.pending }))).toBe("running");
  });

  it("says a failed run couldn't start", () => {
    expect(runEndedOf(bareRun({}, { phase: EvalRunPhase.failed }))).toBe("couldn\u2019t start");
  });

  it("tells a cancelled run from one stopped at its cost limit", () => {
    expect(runEndedOf(bareRun({ maxCostUsd: 5 }, { phase: EvalRunPhase.partial, partialReason: EvalRunPartialReason.cancelled }))).toBe("cancelled");
    expect(runEndedOf(bareRun({ maxCostUsd: 5 }, { phase: EvalRunPhase.partial, partialReason: EvalRunPartialReason.cost_ceiling }))).toBe(
      "stopped at the $5 limit",
    );
    expect(runEndedOf(bareRun({ maxCostUsd: 2.5 }, { phase: EvalRunPhase.partial }))).toBe("stopped at the $2.50 limit");
  });

  it("says nothing for a run that simply finished", () => {
    expect(runEndedOf(bareRun({}, { phase: EvalRunPhase.completed }))).toBe("");
    expect(runEndedOf(bareRun({}))).toBe("");
  });
});

describe("the Runs room", () => {
  it("groups the runs under the version each ran on, marking the current one", () => {
    renderRoom();
    const v3 = screen.getByRole("region", { name: "Version 3" });
    const v2 = screen.getByRole("region", { name: "Version 2" });
    expect(within(v3).getByText("current")).toBeTruthy();
    expect(within(v2).queryByText("current")).toBeNull();
    expect(within(v3).getAllByRole("button")).toHaveLength(2);
    expect(within(v2).getAllByRole("button")).toHaveLength(1);
    const regions = screen.getAllByRole("region").map((region) => region.getAttribute("aria-label"));
    expect(regions).toEqual(["Version 3", "Version 2"]);
  });

  it("says on a row what ran, when, how it ended, its cases passed and its cost", () => {
    renderRoom();
    const row = within(screen.getByRole("region", { name: "Version 2" })).getByRole("button");
    expect(row.textContent).toContain("All 2 of its own cases");
    expect(row.textContent).toContain("2026-10-10 05:40 UTC");
    expect(row.textContent).toContain("2 of 2");
    expect(row.textContent).toContain("$1.50");
  });

  it("says a run on another model isn't counted for the version, and how a run ended", () => {
    const otherModel = agentEvalRunWith([], { id: "evr_5", version: V3, targets: [model("gpt-5")], evals: [{ slug: "ledger", cases: [{ name: "late-invoice", score: 1 }] }] });
    const stopped = ranOn("evr_4", V3, { phase: EvalRunPhase.partial });
    renderRoom({ runs: runsOf([otherModel, stopped]) });
    const rows = within(screen.getByRole("region", { name: "Version 3" })).getAllByRole("button");
    expect(rows[0]?.textContent).toMatch(/Its one case, on (another model|gpt-5)/);
    expect(rows[0]?.textContent).toContain("2026-10-10 05:40 UTC \u00b7 not counted for this version");
    expect(rows[1]?.textContent).toContain("2026-10-10 05:40 UTC \u00b7 stopped at the $5 limit");
    expect(rows[1]?.textContent).not.toContain("not counted");
  });

  it("counts a running run's tries, and offers no Run evals while one goes", () => {
    const going = ranOn("evr_4", V3, { phase: EvalRunPhase.running });
    if (going.status !== undefined) going.status.triesFinished = 1;
    renderRoom({ runs: runsOf([going]) });
    const row = within(screen.getByRole("region", { name: "Version 3" })).getByRole("button");
    expect(row.textContent).toContain("1 of 4 tries");
    expect(row.textContent).toContain("running");
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
  });

  it("says none ran for a finished run that graded no case", () => {
    renderRoom({ runs: runsOf([agentEvalRunWith([], { id: "evr_7", version: V3 })]) });
    expect(within(screen.getByRole("region", { name: "Version 3" })).getByRole("button").textContent).toContain("none ran");
  });

  it("offers an editor Run evals, and a reader none", () => {
    const { onRunEvals, unmount } = renderRoom();
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    expect(onRunEvals).toHaveBeenCalledTimes(1);
    unmount();
    renderRoom({ canEdit: false });
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
  });

  it("shows twenty runs, then the rest on Show older runs without reading another page when none follows", () => {
    const many = Array.from({ length: RUNS_FIRST + 1 }, (_, index) => ranOn(`evr_${index + 1}`, V3));
    const runs = runsOf(many);
    renderRoom({ runs });
    const region = screen.getByRole("region", { name: "Version 3" });
    expect(within(region).getAllByRole("button")).toHaveLength(RUNS_FIRST);
    fireEvent.click(screen.getByRole("button", { name: "Show older runs" }));
    expect(within(screen.getByRole("region", { name: "Version 3" })).getAllByRole("button")).toHaveLength(RUNS_FIRST + 1);
    expect(runs.loadMore).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Show older runs" })).toBeNull();
  });

  it("reads the next page on Show older runs when the server holds more", () => {
    const runs = runsOf([ranOn("evr_3", V3)], { hasMore: true });
    renderRoom({ runs });
    fireEvent.click(screen.getByRole("button", { name: "Show older runs" }));
    expect(runs.loadMore).toHaveBeenCalledTimes(1);
  });

  it("says it is reading older runs, and why an older page failed", () => {
    renderRoom({ runs: runsOf([ranOn("evr_3", V3)], { hasMore: true, isLoadingMore: true, loadMoreError: new Error("the page token expired") }) });
    const reading = screen.getByRole("button", { name: "Reading\u2026" }) as HTMLButtonElement;
    expect(reading.disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("Couldn\u2019t read older runs: the page token expired");
  });

  it("tells a guest the eval runs are the owner's, offering nothing to run", () => {
    renderRoom({ viewer: { guest: true, owner: "globex", here: "acme" } });
    expect(screen.getByText("Eval runs are shown only in globex, which owns the agent.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Version 3" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
  });

  it("names the owner generally when a guest's organizations don't hold it", () => {
    renderRoom({ viewer: { guest: true } });
    expect(screen.getByText("Eval runs are shown only in the organization that owns the agent.")).toBeTruthy();
  });

  it("says it is loading the eval runs", () => {
    const { container } = renderRoom({ runs: runsOf([], { isLoading: true }) });
    expect(screen.getByText("Loading the eval runs")).toBeTruthy();
    expect(container.querySelector("[aria-busy=true]")).not.toBeNull();
  });

  it("shows a failed read with Try again when no runs came before", () => {
    const runs = runsOf([], { error: new Error("the server is away") });
    renderRoom({ runs });
    expect(screen.getByRole("alert").textContent).toContain("the server is away");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(runs.refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the runs from the last read when a later read fails, saying so", () => {
    renderRoom({ runs: runsOf([ranOn("evr_3", V3)], { error: new Error("the server is away") }) });
    expect(screen.getByRole("status").textContent).toBe("Couldn\u2019t read the eval runs again just now; these are from the last read.");
    expect(screen.getByRole("region", { name: "Version 3" })).toBeTruthy();
  });

  it("says there are no eval runs yet, and who can run them", () => {
    const { unmount } = renderRoom({ runs: runsOf([]) });
    expect(screen.getByText("No eval runs yet.")).toBeTruthy();
    expect(screen.getByText("Run evals asks its cases again, on the current version.")).toBeTruthy();
    unmount();
    renderRoom({ runs: runsOf([]), canEdit: false });
    expect(screen.getByText("People who can edit this agent can run its cases.")).toBeTruthy();
  });

  it("opens a row's eval run through onOpenRun", () => {
    const { onOpenRun } = renderRoom();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(screen.getByRole("region", { name: "Version 2" })).getByRole("button"));
    expect(onOpenRun).toHaveBeenCalledWith("evr_2");
  });

  it("says who started a run on its row", () => {
    const run = ranOn("evr_3", V3);
    if (run.status?.audit?.specAudit !== undefined) {
      run.status.audit.specAudit.createdBy = create(ApiResourceAuditActorSchema, { id: "ida_1", displayName: "Ada Lovelace" });
    }
    renderRoom({ runs: runsOf([run]) });
    expect(within(screen.getByRole("region", { name: "Version 3" })).getByRole("button").textContent).toContain(
      "2026-10-10 05:40 UTC \u00b7 Ada Lovelace",
    );
  });

  it("draws the open eval run's results in its pop-up, titled by its minute and lined with what it ran", () => {
    const { onOpenRun } = renderRoom({ openRunId: "evr_2" });
    const dialog = screen.getByRole("dialog", { name: "Eval run of 2026-10-10 05:40 UTC" });
    expect(within(dialog).getByText(/^All 2 of its own cases \u00b7 version 2 \u00b7 \$\d/)).toBeTruthy();
    expect(within(dialog).getByText("Results of evr_2 about ledger, editable")).toBeTruthy();
    const closes = within(dialog).getAllByRole("button", { name: "Close" });
    fireEvent.click(closes[closes.length - 1] as HTMLElement);
    expect(onOpenRun).toHaveBeenCalledWith(undefined);
  });

  it("closes the pop-up from the results' own Close", () => {
    const { onOpenRun } = renderRoom({ openRunId: "evr_2" });
    fireEvent.click(screen.getByRole("button", { name: "The results' own Close" }));
    expect(onOpenRun).toHaveBeenCalledWith(undefined);
  });

  it("opens a guest's results as a reader's", () => {
    renderRoom({ openRunId: "evr_2", viewer: { guest: true, owner: "globex" } });
    expect(within(screen.getByRole("dialog", { name: "Eval run of 2026-10-10 05:40 UTC" })).getByText("Results of evr_2 about ledger")).toBeTruthy();
  });
});
