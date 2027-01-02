/**
 * Pins one eval run's results when the run is about an agent, as the Runs
 * room's pop-up shows them (`EvalRunResults`): headed by the agent version
 * it ran, named by the host's namer ("Version v3"), "current" for a run
 * the server has not stamped, and the plugin it compared; a section per
 * plugin, by its slug and never its hash, in the one-arm table (the
 * score, "Passed every try" in words, no W/OUT, no Δ) with each try a
 * link to its run, and a plugin whose cases did not run with its reason;
 * a run that compares a plugin in WITH, W/OUT and Δ with the compared
 * plugin marked ("compared, not attached"); this agent's own cases as one
 * section after the plugins; one model on two harnesses named apart, and
 * each harness's default by that harness; the result document downloads
 * under the agent's slug; Cancel only for an editor while it runs; a first
 * read that fails shows the error alone. In Quality's pop-up
 * (`variant="dialog"`): one row per case by its name in words, its plugin
 * beside it, "Passed 1 of 1" or "Failed 1 of 1"; With and Without columns
 * for a compared plugin, each with its own not-graded reason;
 * why a run with a plugin the agent doesn't use
 * isn't the version's result; a run that couldn't start, with nothing
 * charged; a case that ran and wasn't graded, why, never "Didn't run";
 * a case's title opening its finished tries, each with Open;
 * Download results, Cancel the run for an editor while it runs, and Close.
 * What any eval run's results show is pinned in EvalRunResults.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunTargetSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { EvalRunArmSchema, EvalRunPhase, EvalRunTrySchema, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { DeploymentModeContext, StigmerContext, type ModelInfo } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import { EvalRunResults, dialogCaseRowsOf, notCountedWhyOf } from "../EvalRunResults";
import { agentEvalRunWith, digestOf } from "./eval-fixture.agent";

const download = vi.hoisted(() => ({
  files: [] as Array<{ content: string; filename: string; mimeType: string }>,
}));

vi.mock("../../internal/download.js", () => ({
  downloadTextFile: (content: string, filename: string, mimeType: string) => {
    download.files.push({ content, filename, mimeType });
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  download.files.length = 0;
});

function client(evalRun: EvalRun) {
  return {
    evalrun: {
      get: vi.fn(async () => evalRun),
      cancel: vi.fn(async () => evalRun),
    },
  };
}

function wrap(mock: unknown, models: readonly ModelInfo[] = []) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <DeploymentModeContext.Provider value="cloud">
          <ModelRegistryContext.Provider value={{ models, isLoading: false, error: null, refetch: () => {} }}>
            <StigmerContext.Provider value={mock as never}>{children}</StigmerContext.Provider>
          </ModelRegistryContext.Provider>
        </DeploymentModeContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

/** The registry's entry for the model the fixture's cases ran on. */
const SONNET: ModelInfo = {
  modelId: "claude-sonnet-4-6",
  provider: "anthropic",
  displayName: "Claude Sonnet 4.6",
  shortDescription: "Balanced default",
  speedTier: "balanced",
  costTier: "standard",
  harness: "stigmer",
  featured: true,
  serviceTiers: [],
};

const TWO_PLUGINS = agentEvalRunWith(
  [
    {
      slug: "thermos",
      digest: digestOf("abcdef123456"),
      cases: [
        { name: "review-fires", score: 1 },
        { name: "asks-first", score: 0 },
      ],
    },
    { slug: "linter", notRun: "no eval cases at this version" },
  ],
  { id: "evr_2", version: "feedc0de99" },
);

const COMPARING = agentEvalRunWith(
  [
    { slug: "thermos", cases: [{ name: "a", score: 1 }] },
    { slug: "refund-policy", attached: false, cases: [{ name: "b", score: 1 }] },
  ],
  { id: "evr_5", version: "feedc0de99", compared: "refund-policy" },
);

describe("EvalRunResults on an agent", () => {
  it("names the version it ran by the host's namer, and when it started in UTC", async () => {
    const nameVersion = vi.fn((hash: string) => (hash === "feedc0de99" ? "v3" : hash));
    render(<EvalRunResults evalRunId="evr_2" subjectSlug="reviewer" nameVersion={nameVersion} />, {
      wrapper: wrap(client(TWO_PLUGINS)),
    });
    expect(await screen.findByRole("heading", { name: "Version v3 · started 2026-10-10 05:40 UTC" })).toBeDefined();
  });

  it("shows an eval run that compares a plugin with WITH, W/OUT and Δ, the compared plugin marked", async () => {
    render(<EvalRunResults evalRunId="evr_5" subjectSlug="reviewer" />, { wrapper: wrap(client(COMPARING)) });
    // With no namer, the version reads as its short hash.
    expect(await screen.findByRole("heading", { name: /^Version feedc0de with and without refund-policy · started/ })).toBeDefined();
    const refund = screen.getByRole("region", { name: "Plugin refund-policy" });
    expect(within(refund).getByText("compared, not attached")).toBeDefined();
    const table = within(refund).getByRole("table");
    for (const header of ["WITH", "W/OUT", "Δ"]) expect(within(table).getByText(header)).toBeDefined();
    expect(within(screen.getByRole("region", { name: "Plugin thermos" })).queryByText(/compared/)).toBeNull();
  });

  it("heads a compared eval run the server has not stamped as the current version, asking the namer nothing", async () => {
    const unstamped = agentEvalRunWith(
      [{ slug: "refund-policy", attached: false, cases: [{ name: "b", score: 1 }] }],
      { id: "evr_6", version: "", compared: "refund-policy" },
    );
    const nameVersion = vi.fn((hash: string) => `named ${hash}`);
    render(<EvalRunResults evalRunId="evr_6" subjectSlug="reviewer" nameVersion={nameVersion} />, {
      wrapper: wrap(client(unstamped)),
    });
    expect(
      await screen.findByRole("heading", { name: /^Version current with and without refund-policy · started/ }),
    ).toBeDefined();
    expect(nameVersion).not.toHaveBeenCalled();
  });

  it("shows an eval run plugin by plugin, by slug, one arm, with each try a link to its run", async () => {
    const onNavigateToRun = vi.fn();
    render(<EvalRunResults evalRunId="evr_2" subjectSlug="reviewer" onNavigateToRun={onNavigateToRun} />, {
      wrapper: wrap(client(TWO_PLUGINS)),
    });
    const thermos = await screen.findByRole("region", { name: "Plugin thermos" });
    // The section names its plugin; its version's hash is the store's word, not the reader's.
    expect(within(thermos).queryByText(/abcdef123456/)).toBeNull();
    const table = within(thermos).getByRole("table");
    expect(within(table).getByRole("columnheader", { name: /^Score/ }).textContent).toBe("Score");
    expect(within(table).queryByText("W/OUT")).toBeNull();
    expect(within(table).queryByText("Δ")).toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: "review-fires" }));
    fireEvent.click(within(thermos).getByRole("button", { name: "Open try 1" }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_thermos_review-fires_1");
    expect(within(thermos).getAllByRole("listitem").map((item) => item.textContent)).toContain(
      "Try 2 · not graded: platform busy",
    );

    const linter = screen.getByRole("region", { name: "Plugin linter" });
    expect(within(linter).getByText("Not run: no eval cases at this version")).toBeDefined();
    expect(within(linter).queryByRole("table")).toBeNull();
  });

  it("heads the column of whether every try passed in words", async () => {
    render(<EvalRunResults evalRunId="evr_2" />, { wrapper: wrap(client(TWO_PLUGINS)) });
    const thermos = await screen.findByRole("region", { name: "Plugin thermos" });
    const table = within(thermos).getByRole("table");
    expect(within(table).getByRole("columnheader", { name: /^Passed every try/ }).textContent).toBe("Passed every try");
    expect(within(table).queryByText("PASS^k")).toBeNull();
  });

  it("shows this agent's cases in a section of their own after the plugins", async () => {
    const withEval = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "review-fires", score: 1 }] }], {
      id: "evr_4",
      evals: [{ slug: "own", digest: digestOf("5e4444"), cases: [{ name: "refund-window", score: 0 }] }],
    });
    render(<EvalRunResults evalRunId="evr_4" />, { wrapper: wrap(client(withEval)) });
    const section = await screen.findByRole("region", { name: "This agent's cases" });
    expect(within(section).queryByText(/5e4444/)).toBeNull();
    expect(within(section).getByRole("button", { name: "refund-window" })).toBeDefined();
    const regions = screen.getAllByRole("region").map((region) => region.getAttribute("aria-label"));
    expect(regions.indexOf("Plugin thermos")).toBeLessThan(regions.indexOf("This agent's cases"));
  });

  it("names one model on two harnesses apart, and each harness's default by that harness", async () => {
    const opus = (harness: Harness) => create(EvalRunTargetSchema, { harness, modelName: "claude-opus-4.8" });
    const targets = [
      opus(Harness.STIGMER),
      opus(Harness.CLAUDE),
      create(EvalRunTargetSchema, {}),
      create(EvalRunTargetSchema, { harness: Harness.CLAUDE }),
    ];
    const run = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "steady", score: 1 }] }], { id: "evr_2", targets });
    const models: ModelInfo[] = (["stigmer", "claude"] as const).map((harness) => ({
      ...SONNET,
      modelId: "claude-opus-4.8",
      displayName: "Claude Opus 4.8",
      harness,
    }));
    render(<EvalRunResults evalRunId="evr_2" />, { wrapper: wrap(client(run), models) });
    const results = await screen.findByRole("region", { name: "Plugin thermos" });
    const table = within(results).getByRole("table");
    for (const name of [
      "Claude Opus 4.8 on Stigmer",
      "Claude Opus 4.8 on Claude Agent",
      "the platform\u2019s default model",
      "Claude Agent\u2019s default model",
    ]) {
      expect(within(table).getByRole("columnheader", { name })).toBeDefined();
    }
    fireEvent.click(within(table).getByRole("button", { name: "steady" }));
    expect(within(results).getByRole("list", { name: "Tries on Claude Opus 4.8 on Stigmer" })).toBeDefined();
    expect(within(results).getByRole("list", { name: "Tries on Claude Opus 4.8 on Claude Agent" })).toBeDefined();
  });

  it("downloads the eval run's result document under the agent's slug", async () => {
    render(<EvalRunResults evalRunId="evr_2" subjectSlug="reviewer" />, { wrapper: wrap(client(TWO_PLUGINS)) });
    fireEvent.click(await screen.findByRole("button", { name: "Download results" }));
    expect(download.files).toHaveLength(1);
    const [file] = download.files;
    expect(file).toMatchObject({ filename: "reviewer-evr_2.json", mimeType: "application/json" });
    const document = JSON.parse(file!.content) as {
      evalRunId: string;
      subject: { kind: string; slug: string; versionHash: string };
      plugins: Array<{ plugin: { slug: string }; notRunReason: string | null }>;
    };
    expect(document.evalRunId).toBe("evr_2");
    expect(document.subject).toMatchObject({ kind: "agent", slug: "reviewer", versionHash: "feedc0de99" });
    expect(document.plugins.map((block) => [block.plugin.slug, block.notRunReason])).toEqual([
      ["thermos", null],
      ["linter", "no eval cases at this version"],
    ]);
  });

  it("offers an editor Cancel while the eval runs", async () => {
    const running = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a" }] }], { phase: EvalRunPhase.running });
    const mock = client(running);
    render(<EvalRunResults evalRunId="evr_1" canEdit />, { wrapper: wrap(mock) });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(mock.evalrun.cancel).toHaveBeenCalledWith("evr_1"));
  });

  it("offers no Cancel to someone who cannot edit the agent", async () => {
    const running = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a" }] }], { phase: EvalRunPhase.running });
    render(<EvalRunResults evalRunId="evr_1" canEdit={false} />, { wrapper: wrap(client(running)) });
    expect(await screen.findByRole("table")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("shows the error when the eval run cannot be read, and no results", async () => {
    const mock = client(TWO_PLUGINS);
    mock.evalrun.get.mockRejectedValue(new Error("the server is unavailable"));
    render(<EvalRunResults evalRunId="evr_2" />, { wrapper: wrap(mock) });
    expect(await screen.findByText(/the server is unavailable/)).toBeDefined();
    expect(screen.queryByRole("region", { name: "Plugin thermos" })).toBeNull();
    expect(screen.queryByText("Loading the eval run…")).toBeNull();
  });
});

describe("EvalRunResults in Quality's pop-up", () => {
  it("lists each case by its name in words with its result, and opens a case's tries, each with Open", async () => {
    const onNavigateToRun = vi.fn();
    const onClose = vi.fn();
    render(
      <EvalRunResults evalRunId="evr_2" variant="dialog" onClose={onClose} onNavigateToRun={onNavigateToRun} />,
      { wrapper: wrap(client(TWO_PLUGINS)) },
    );
    const cases = await screen.findByRole("list", { name: "Its cases" });
    expect(within(cases).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Review firesthermosPassed 1 of 1",
      "Asks firstthermosFailed 1 of 1",
    ]);
    fireEvent.click(within(cases).getByRole("button", { name: "Asks first" }));
    const tries = within(cases).getByRole("list", { name: "Asks first, its tries" });
    expect(within(tries).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Try 1: failed.Open"]);
    fireEvent.click(within(tries).getByRole("button", { name: "Open try 1" }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_thermos_asks-first_1");
    expect(screen.getByRole("button", { name: "Download results" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Cancel the run" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("puts a compared plugin's cases in With and Without, and says why it isn't the version's result", async () => {
    render(<EvalRunResults evalRunId="evr_5" variant="dialog" />, { wrapper: wrap(client(COMPARING)) });
    expect(await screen.findByText("With refund-policy")).toBeDefined();
    expect(screen.getByText("Without")).toBeDefined();
    expect(
      screen.getByText("This ran with refund-policy, a plugin this agent doesn\u2019t use, so it isn\u2019t counted as the version\u2019s result."),
    ).toBeDefined();
    expect(dialogCaseRowsOf(COMPARING).every((row) => row.cells.length === 2)).toBe(true);
  });

  it("says a run that couldn't start, that nothing ran and nothing was charged", async () => {
    const failed = agentEvalRunWith([], { phase: EvalRunPhase.failed });
    if (failed.status !== undefined) failed.status.error = "the cases' files could not be read";
    render(<EvalRunResults evalRunId="evr_1" variant="dialog" />, { wrapper: wrap(client(failed)) });
    expect(
      await screen.findByText("It couldn\u2019t start: the cases' files could not be read. Nothing ran and nothing was charged."),
    ).toBeDefined();
    expect(notCountedWhyOf(failed)).toBe("");
  });

  it("offers an editor Cancel the run while it runs", async () => {
    const running = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a" }] }], { phase: EvalRunPhase.running });
    const mock = client(running);
    render(<EvalRunResults evalRunId="evr_1" variant="dialog" canEdit />, { wrapper: wrap(mock) });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel the run" }));
    await vi.waitFor(() => expect(mock.evalrun.cancel).toHaveBeenCalledWith("evr_1"));
  });
});

describe("dialogCaseRowsOf", () => {
  it("reads the Without column's own tries when none was graded", () => {
    const run = agentEvalRunWith([{ slug: "refund-policy", cases: [{ name: "refund", score: 1 }] }], { compared: "refund-policy" });
    const target = run.status!.plugins[0]!.cases[0]!.targets[0]!;
    target.withoutPlugin = create(EvalRunArmSchema, {
      tries: [1, 2].map((index) => ({ index, state: EvalRunTryState.not_graded, notGradedReason: "platform busy" })),
    });
    const without = { words: "Not graded on all 2 tries: platform busy", tone: "half" };
    expect(dialogCaseRowsOf(run)[0]!.cells[1]).toEqual(without);

    target.withPlugin = create(EvalRunArmSchema, {
      tries: [{ index: 1, state: EvalRunTryState.not_graded, notGradedReason: "judge unavailable" }],
    });
    expect(dialogCaseRowsOf(run)[0]!.cells).toEqual([{ words: "Not graded: judge unavailable", tone: "half" }, without]);
  });

  it("says a running case's tries as they finish, and a case whose tries haven't started waits its turn", () => {
    const running = agentEvalRunWith([], { phase: EvalRunPhase.running, evals: [{ slug: "triage", cases: [{ name: "late-invoice" }, { name: "two-currencies" }] }] });
    const [first, second] = running.status?.evals[0]?.cases ?? [];
    const tries = (...states: EvalRunTryState[]) => states.map((state, i) => create(EvalRunTrySchema, { index: i + 1, state, score: 1, runId: `run_${i + 1}` }));
    first!.targets[0]!.withPlugin!.tries = tries(EvalRunTryState.graded, EvalRunTryState.running);
    second!.targets[0]!.withPlugin!.tries = tries(EvalRunTryState.pending, EvalRunTryState.pending);
    expect(dialogCaseRowsOf(running).map((row) => [row.title, row.cells.map((cell) => cell.words)])).toEqual([
      ["Late invoice", ["Running, 1 of 2 tries done"]],
      ["Two currencies", ["Waiting its turn"]],
    ]);
  });

  it("says a case that ran and wasn't graded why, never that it didn't run", () => {
    const ran = agentEvalRunWith([], { phase: EvalRunPhase.completed, evals: [{ slug: "triage", cases: [{ name: "late-invoice" }, { name: "two-currencies" }] }] });
    const [first, second] = ran.status?.evals[0]?.cases ?? [];
    const unread = "the judge's answer couldn't be read";
    const tries = (...why: string[]) => why.map((reason, i) => create(EvalRunTrySchema, { index: i + 1, state: EvalRunTryState.not_graded, notGradedReason: reason }));
    first!.targets[0]!.withPlugin!.tries = tries(unread, unread, unread);
    second!.targets[0]!.withPlugin!.tries = tries(unread, unread, "the try couldn't start");
    expect(dialogCaseRowsOf(ran).map((row) => [row.title, row.cells.map((cell) => [cell.words, cell.tone])])).toEqual([
      ["Late invoice", [["Not graded on all 3 tries: the judge's answer couldn't be read", "half"]]],
      ["Two currencies", [["Not graded: the judge's answer couldn't be read (2 tries); the try couldn't start (1 try)", "half"]]],
    ]);
  });
});

describe("notCountedWhyOf", () => {
  it("says nothing of a run on the agent's own models that failed after its cases began: the pop-up says what ran", () => {
    expect(notCountedWhyOf(agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], { phase: EvalRunPhase.failed }))).toBe("");
  });

  it("says a run on another model isn't the version's result, and says nothing of one that is", () => {
    const otherModel = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], {
      targets: [create(EvalRunTargetSchema, { modelName: "claude-opus-4-6" })],
    });
    expect(notCountedWhyOf(otherModel)).toBe(
      "This ran on a model this agent doesn\u2019t use, so it isn\u2019t counted as the version\u2019s result.",
    );
    expect(notCountedWhyOf(TWO_PLUGINS)).toBe("");
  });
});
