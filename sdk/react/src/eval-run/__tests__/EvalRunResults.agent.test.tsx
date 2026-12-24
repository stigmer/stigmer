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
 * read that fails shows the error alone. What any eval run's results show
 * is pinned in EvalRunResults.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunTargetSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { DeploymentModeContext, StigmerContext, type ModelInfo } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import { EvalRunResults } from "../EvalRunResults";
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
