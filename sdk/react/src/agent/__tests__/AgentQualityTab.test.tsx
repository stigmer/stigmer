/**
 * Pins `AgentQualityTab`, the public part, as the rooms frame it became:
 * its rooms menu is a navigation landmark named "Quality" opening on the
 * Overview; a host that gives `place` holds where it is open, hearing each
 * move through `onPlaceChange`; `initialEvalRunId` opens it at Runs with
 * that eval run's results in a pop-up, and `onOpenEval` hears an eval run
 * opened there. The moves between rooms each room asks for: the
 * picture's version column to Needs a look on it and its chip back to
 * every version; an answer's case to Cases with it open, and an eval run
 * from the pop-up that makes a case to Runs with it open; Add a case's
 * way from an answer to Needs a look; an editor's Add a case on an empty
 * picture to Cases (with only the evals shown, Add a case offers no way to
 * Needs a look); Runs' Run evals opening the form; Compare opened from
 * the picture and closed; a case's Run just this one starting a run and
 * reading the eval runs again, or saying why it couldn't start; a run
 * still going, listed with no tries, read whole for its cases' progress;
 * eval runs that can't be read said so, with Try again reading them again. What
 * each room draws is pinned by its own tests in
 * `../quality/__tests__/` (the whole tab as a person meets it by
 * `QualityRooms.test.tsx`), the report by
 * `score/__tests__/AgentQualityReportView.test.tsx`.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentVersionEntrySchema, ListAgentVersionsResponseSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCaseSourceListSchema, SessionEvalCaseSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { AgentQualityReportSchema, ScoreListSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";
import { emptyReport, flaggedScore } from "../../score/__tests__/quality-fixture";
import { agentEvalRunWith, asListed } from "../../eval-run/__tests__/eval-fixture.agent";
import { AgentQualityTab, QualityRoomsView } from "../AgentQualityTab";
import type { MakeTestDialogProps } from "../quality/MakeTestDialog";

vi.mock("../../models/ModelSelector.js", () => ({
  ModelSelector: () => <span>model picker</span>,
}));
// The pop-up that makes a case reads the whole conversation; the tab only
// hears from it, so a stand-in offers its way to the eval run it started.
vi.mock("../quality/MakeTestDialog.js", () => ({
  MakeTestDialog: ({ onOpenEvalRun, onSaved }: MakeTestDialogProps) => (
    <section aria-label="Make a case from this answer">
      <button type="button" onClick={() => onOpenEvalRun?.("agt_1", "evr_7")}>
        See the run
      </button>
      <button type="button" onClick={() => onSaved?.("late-invoice")}>
        Saved
      </button>
    </section>
  ),
}));
// A case's files come in the evals' archive; the tab's moves don't depend on them.
vi.mock("../quality/useCaseReads.js", async (importActual) => ({
  ...(await importActual<typeof import("../quality/useCaseReads.js")>()),
  useCaseDetail: () => ({ evalCase: null, isLoading: false, error: null, refetch: () => undefined }),
}));

afterEach(cleanup);
beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const agent = create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" } });
const RUN = agentEvalRunWith([], {
  id: "evr_7",
  version: "7".repeat(16),
  evals: [{ slug: "triage", cases: [{ name: "a", score: 1 }] }],
});

function client() {
  return {
    agent: { listVersions: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
    score: {
      getAgentQualityReport: vi.fn(async () => emptyReport()),
      listFlaggedByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
    },
    scoringrule: {
      getByAgent: vi.fn(async () => {
        throw new StigmerError("not-found", "no scoring rule", Code.NotFound);
      }),
    },
    eval: { getByAgent: vi.fn(async () => ({ status: { caseCount: 0, cases: [], caseSources: [] } })) },
    evalrun: {
      listByAgent: vi.fn(async () => ({ entries: [RUN], nextPageToken: "" })),
      get: vi.fn(async () => RUN),
    },
    plugin: { getByReference: vi.fn(async () => undefined) },
    platform: { getModelReadiness: vi.fn(async () => ({ providers: [], models: [] })) },
    identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
  };
}

async function roomButton(name: RegExp): Promise<HTMLElement> {
  return within(await screen.findByRole("navigation", { name: "Quality" })).getByRole("button", { name });
}

describe("AgentQualityTab", () => {
  it("draws the tab as rooms under a menu named Quality, open on the Overview", async () => {
    render(<AgentQualityTab agent={agent} editable />, { wrapper: orgWrapper(client()) });
    expect((await roomButton(/^Overview/)).getAttribute("aria-current")).toBe("page");
    fireEvent.click(await roomButton(/^Checks/));
    expect((await roomButton(/^Checks/)).getAttribute("aria-current")).toBe("page");
  });

  it("is held where the host says when given a place, hearing each move", async () => {
    const onPlaceChange = vi.fn();
    render(<AgentQualityTab agent={agent} place={{ room: "checks" }} onPlaceChange={onPlaceChange} />, {
      wrapper: orgWrapper(client()),
    });
    expect((await roomButton(/^Checks/)).getAttribute("aria-current")).toBe("page");
    fireEvent.click(await roomButton(/^Cases/));
    expect(onPlaceChange).toHaveBeenCalledWith({ room: "cases" });
    // The host didn't move it, so it stays.
    expect((await roomButton(/^Checks/)).getAttribute("aria-current")).toBe("page");
  });

  it("opens at Runs with the eval run a link names, and tells the host of a run opened there", async () => {
    const onOpenEval = vi.fn();
    render(<AgentQualityTab agent={agent} initialEvalRunId="evr_7" onOpenEval={onOpenEval} />, {
      wrapper: orgWrapper(client()),
    });
    expect((await roomButton(/^Runs/)).getAttribute("aria-current")).toBe("page");
    const dialog = await screen.findByRole("dialog", { name: /^Eval run of / });
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: /^Eval run of / })).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: /All 1 case/ }));
    await vi.waitFor(() => expect(onOpenEval).toHaveBeenCalledWith("evr_7"));
  });
});

const V1 = "1".repeat(64);
const V2 = "2".repeat(64);

interface World {
  /** The agent's own cases. @default ["late-invoice"] */
  readonly cases?: readonly string[];
  /** Whether a case was already made from the answer that needs a look. */
  readonly made?: boolean;
  /** Why the agent's own cases can't run, the server's phrase; none when omitted. */
  readonly unsupported?: string;
}

/** An agent on its second version with one answer that needs a look, its own cases, and an eval run on neither version. */
function worldClient(world: World = {}) {
  const cases = world.cases ?? ["late-invoice"];
  const base = client();
  return {
    ...base,
    agent: {
      listVersions: vi.fn(async () =>
        create(ListAgentVersionsResponseSchema, {
          entries: [V2, V1].map((hash, index) =>
            create(AgentVersionEntrySchema, {
              versionHash: hash,
              number: 2 - index,
              isCurrent: hash === V2,
              appliedAt: timestampFromDate(new Date(Date.UTC(2026, 6, 2 - index))),
            }),
          ),
        }),
      ),
    },
    score: {
      getAgentQualityReport: vi.fn(async () =>
        create(AgentQualityReportSchema, {
          total: { runs: 6, flaggedRuns: 1 },
          versions: [
            { agentVersionHash: V2, summary: { runs: 4, flaggedRuns: 1 } },
            { agentVersionHash: V1, summary: { runs: 2, flaggedRuns: 0 } },
          ],
        }),
      ),
      listFlaggedByAgent: vi.fn(async () =>
        create(ScoreListSchema, { entries: [flaggedScore("s1", "judge", "run_a", ["task"], V2, "", { sessionId: "ses_1" })] }),
      ),
    },
    session: { get: vi.fn(async () => create(SessionSchema, { spec: { subject: "Triage the inbox" } })) },
    eval: {
      getByAgent: vi.fn(async () =>
        create(EvalSchema, {
          metadata: { id: "evs_1", org: ACME_ID },
          status: { caseCount: cases.length, cases: cases.map((caseName) => ({ caseName, unsupported: world.unsupported ?? "" })) },
        }),
      ),
      listCasesBySession: vi.fn(async () =>
        create(EvalCaseSourceListSchema, {
          entries: world.made === true ? [create(SessionEvalCaseSchema, { evalId: "evs_1", caseName: "late-invoice", runId: "run_a" })] : [],
        }),
      ),
    },
    evalrun: { ...base.evalrun, create: vi.fn(async () => RUN) },
  };
}

function renderWorld(world: World = {}) {
  const mock = worldClient(world);
  const onOpenVersions = vi.fn();
  const placed = create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" }, status: { versionHash: V2 } });
  render(<AgentQualityTab agent={placed} editable onOpenVersions={onOpenVersions} />, { wrapper: orgWrapper(mock, undefined, true) });
  return { mock, onOpenVersions };
}

async function expectRoom(name: RegExp) {
  await waitFor(async () => expect((await roomButton(name)).getAttribute("aria-current")).toBe("page"));
}

describe("AgentQualityTab's moves between rooms", () => {
  it("opens Needs a look on the version a column of the picture names, and every version again from its chip", async () => {
    renderWorld();
    fireEvent.click(await screen.findByRole("button", { name: /Version 2: 1 of 4 answers had a problem/ }));
    await expectRoom(/^Needs a look/);
    fireEvent.click(await screen.findByRole("button", { name: "Show every version" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Show every version" })).toBeNull());
    await expectRoom(/^Needs a look/);
  });

  it("opens in Cases the case made from an answer that needs a look", async () => {
    renderWorld({ made: true });
    fireEvent.click(await roomButton(/^Needs a look/));
    fireEvent.click(await screen.findByRole("button", { name: "Case: late invoice" }));
    await expectRoom(/^Cases/);
    expect(await screen.findByRole("dialog", { name: "Late invoice" })).toBeTruthy();
  });

  it("opens Cases on the case just saved from an answer, saying it should fail on this version", async () => {
    renderWorld();
    fireEvent.click(await roomButton(/^Needs a look/));
    fireEvent.click(await screen.findByRole("button", { name: /^Make a case from / }));
    const making = await screen.findByRole("region", { name: "Make a case from this answer" });
    fireEvent.click(within(making).getByRole("button", { name: "Saved" }));
    await expectRoom(/^Cases/);
    expect(await screen.findByText(/^It asks the same question, so on this version it should fail\./)).toBeDefined();
    expect(screen.getByRole("button", { name: "Run this one" })).toBeDefined();
  });

  it("says beside the case made from an answer how it does on the current version", async () => {
    const mock = worldClient({ made: true });
    const failing = agentEvalRunWith([], { id: "evr_8", version: V2, evals: [{ slug: "triage", cases: [{ name: "late-invoice", score: 0 }] }] });
    mock.evalrun.listByAgent.mockResolvedValue({ entries: [failing], nextPageToken: "" });
    const placed = create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" }, status: { versionHash: V2 } });
    render(<AgentQualityTab agent={placed} editable place={{ room: "needs-a-look" }} />, { wrapper: orgWrapper(mock, undefined, true) });
    expect(await screen.findByText(/^fails \d+ of \d+$/)).toBeDefined();
  });

  it("says the results couldn't be read, never that nothing ran, and reads them again on Try again", async () => {
    const mock = worldClient();
    const listed = mock.evalrun.listByAgent.getMockImplementation();
    mock.evalrun.listByAgent.mockRejectedValue(new StigmerError("unavailable", "the server is unavailable", Code.Unavailable));
    const placed = create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" }, status: { versionHash: V2 } });
    render(<AgentQualityTab agent={placed} editable />, { wrapper: orgWrapper(mock, undefined, true) });
    expect(await screen.findByText("The results couldn\u2019t be read just now.")).toBeDefined();
    expect(screen.queryByText(/^Not run/)).toBeNull();
    if (listed !== undefined) mock.evalrun.listByAgent.mockImplementation(listed);
    const asked = mock.evalrun.listByAgent.mock.calls.length;
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]!);
    await waitFor(() => expect(mock.evalrun.listByAgent.mock.calls.length).toBeGreaterThan(asked));
  });

  it("reads a run still going whole, since its list entry holds no tries, and says each case's progress", async () => {
    const mock = worldClient({ cases: ["late-invoice", "two-currencies"] });
    const whole = agentEvalRunWith([], {
      id: "evr_9",
      version: V2,
      phase: EvalRunPhase.running,
      evals: [{ slug: "triage", cases: [{ name: "late-invoice", score: 1 }, { name: "two-currencies", score: 1 }] }],
    });
    const going = whole.status?.evals[0]?.cases.find((test) => test.caseName === "two-currencies")?.targets[0]?.withPlugin?.tries[0];
    if (going === undefined) throw new Error("the fixture lost its try");
    going.state = EvalRunTryState.running;
    mock.evalrun.listByAgent.mockResolvedValue({ entries: [asListed(whole)], nextPageToken: "" });
    mock.evalrun.get.mockResolvedValue(whole);
    const placed = create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" }, status: { versionHash: V2 } });
    render(<AgentQualityTab agent={placed} editable place={{ room: "cases" }} />, { wrapper: orgWrapper(mock, undefined, true) });
    expect(await screen.findByText("Running, 1 of 2 tries done")).toBeDefined();
    expect(mock.evalrun.get).toHaveBeenCalledWith("evr_9");
  });

  it("says a case made from an answer can't run now, and nothing of one no longer among the cases", async () => {
    renderWorld({ made: true, unsupported: "plugins" });
    fireEvent.click(await roomButton(/^Needs a look/));
    expect(await screen.findByText("can\u2019t run now")).toBeDefined();
    cleanup();
    renderWorld({ made: true, cases: ["two-currencies"] });
    fireEvent.click(await roomButton(/^Needs a look/));
    await screen.findByRole("button", { name: "Case: late invoice" });
    expect(screen.queryByText(/^(passes now|fails \d+ of \d+|not run on this version|can\u2019t run now)$/)).toBeNull();
  });

  it("opens in Runs the eval run the pop-up that makes a case started", async () => {
    renderWorld();
    fireEvent.click(await roomButton(/^Needs a look/));
    fireEvent.click(await screen.findByRole("button", { name: /^Make a case from / }));
    const making = await screen.findByRole("region", { name: "Make a case from this answer" });
    fireEvent.click(within(making).getByRole("button", { name: "See the run" }));
    await expectRoom(/^Runs/);
    expect(await screen.findByRole("dialog", { name: /^Eval run of / })).toBeTruthy();
  });

  it("opens Needs a look from Add a case's way from an answer", async () => {
    renderWorld();
    fireEvent.click(await roomButton(/^Cases/));
    fireEvent.click(await screen.findByRole("button", { name: "Add a case" }));
    const ways = await screen.findByRole("dialog", { name: "Add a case" });
    fireEvent.click(within(ways).getByRole("button", { name: "See what needs a look" }));
    await expectRoom(/^Needs a look/);
  });

  it("offers no way to Needs a look from Add a case when only the evals are shown", async () => {
    const placed = create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" }, status: { versionHash: V2 } });
    render(<QualityRoomsView agent={placed} editable evalsOnly />, { wrapper: orgWrapper(worldClient(), undefined, true) });
    const menu = await screen.findByRole("navigation", { name: "Evals" });
    expect(within(menu).getByRole("button", { name: /^Cases/ }).getAttribute("aria-current")).toBe("page");
    expect(within(menu).queryByRole("button", { name: /^Needs a look/ })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Add a case" }));
    const ways = await screen.findByRole("dialog", { name: "Add a case" });
    expect(within(ways).getByText("Under an answer in a conversation, press Make a case.")).toBeTruthy();
    expect(within(ways).queryByRole("button", { name: "See what needs a look" })).toBeNull();
  });

  it("opens Run evals from Runs", async () => {
    renderWorld();
    fireEvent.click(await roomButton(/^Runs/));
    fireEvent.click(await screen.findByRole("button", { name: "Run evals" }));
    expect(await screen.findByRole("dialog", { name: "Run evals" })).toBeTruthy();
  });

  it("takes an editor of an agent with no case of its own from the picture to Cases to add one", async () => {
    renderWorld({ cases: [] });
    fireEvent.click(await screen.findByRole("button", { name: "Add a case" }));
    await expectRoom(/^Cases/);
  });

  it("opens Compare from the picture with no per-case rows when no case ran on either version, and closes it", async () => {
    renderWorld();
    fireEvent.click(await screen.findByRole("button", { name: "Compare two versions" }));
    const dialog = await screen.findByRole("dialog", { name: "Compare two versions" });
    expect(within(dialog).getByRole("button", { name: "How each did" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(dialog).queryByText("Each case")).toBeNull();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1) as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Compare two versions" })).toBeNull());
  });

  it("starts a run of one case from its pop-up, and reads the eval runs again once it starts", async () => {
    const { mock } = renderWorld();
    fireEvent.click(await roomButton(/^Cases/));
    fireEvent.click(await screen.findByRole("button", { name: /Late invoice/ }));
    const dialog = await screen.findByRole("dialog", { name: "Late invoice" });
    await waitFor(() => expect(mock.evalrun.listByAgent).toHaveBeenCalled());
    const reads = mock.evalrun.listByAgent.mock.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Run just this one" }));
    await waitFor(() =>
      expect(mock.evalrun.create).toHaveBeenCalledWith(
        expect.objectContaining({ org: ACME_ID, agentId: "agt_1", caseGlob: "late-invoice" }),
      ),
    );
    await waitFor(() => expect(mock.evalrun.listByAgent.mock.calls.length).toBeGreaterThan(reads));
  });

  it("offers Change its instructions on a failing case of its own, handing it to the host", async () => {
    const mock = worldClient();
    const failing = agentEvalRunWith([], { id: "evr_8", version: V2, evals: [{ slug: "triage", cases: [{ name: "late-invoice", score: 0 }] }] });
    mock.evalrun.listByAgent.mockResolvedValue({ entries: [failing], nextPageToken: "" });
    mock.evalrun.get.mockResolvedValue(failing);
    const onChangeInstructions = vi.fn();
    const placed = create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" }, status: { versionHash: V2 } });
    render(<QualityRoomsView agent={placed} editable place={{ room: "cases", caseName: "late-invoice" }} onChangeInstructions={onChangeInstructions} />, {
      wrapper: orgWrapper(mock, undefined, true),
    });
    const dialog = await screen.findByRole("dialog", { name: "Late invoice" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Change its instructions" }));
    expect(onChangeInstructions).toHaveBeenCalledTimes(1);
  });

  it("says why a run of one case couldn't start", async () => {
    const mock = worldClient();
    mock.evalrun.create.mockRejectedValueOnce(new Error("no provider key for the model"));
    const placed = create(AgentSchema, { metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" }, status: { versionHash: V2 } });
    render(<AgentQualityTab agent={placed} editable place={{ room: "cases", caseName: "late-invoice" }} />, {
      wrapper: orgWrapper(mock, undefined, true),
    });
    const dialog = await screen.findByRole("dialog", { name: "Late invoice" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Run just this one" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't start the run: no provider key for the model");
  });
});
