/**
 * Pins Quality's rooms through the tab as a person meets them, on one
 * agent with three versions, two cases of its own and eval runs on two
 * versions:
 * - the menu: Overview, then Real answers (Needs a look, Checks), then
 *   Evals (Cases, Runs), marked only where something needs the person
 *   (how many answers need a look; "1 fail" for the own case failing on
 *   the current version; a turning circle while an eval run goes);
 * - the Overview: a column of squares per version saying how many of its
 *   answers had a problem, opening Needs a look on that version; a row per
 *   own case with its result on each version, opening the case; Compare
 *   two versions opening the one Compare at How each did, each case side
 *   by side;
 * - Cases: the own cases with where each came from and its result on the
 *   current version, failing first; the filters with their counts; Find a
 *   case; a case opened from its files (what it asks, how each try is
 *   checked, its tries on this version); Run evals asking which ones
 *   first; Add a case's three ways; Write a case saying its tools are off;
 *   while a run goes, the banner with Cancel for an editor;
 * - Runs: every eval run under the version it ran on, what it ran and how
 *   it ended, opening its results in a pop-up;
 * - a guest: no cases and no eval runs, in words naming whose they are.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { AgentSchema, type Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentVersionEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { AgentQualityReportSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import type { EvalCase } from "@stigmer/plugin-package";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { ACME_ID, GLOBEX_ID, GUEST_ORGS, ORGS, orgWrapper } from "../../../organization/__tests__/org-fixture";
import { agentEvalRunWith } from "../../../eval-run/__tests__/eval-fixture.agent";
import { AgentQualityTab } from "../../AgentQualityTab";

vi.mock("../../../models/ModelSelector.js", () => ({
  ModelSelector: () => <span>model picker</span>,
}));

const LATE_INVOICE: EvalCase = {
  name: "late-invoice",
  dir: "evals/late-invoice",
  tags: [],
  prompt: "Accrue July's electricity. The bill hasn't come yet.",
  runs: 3,
  maxTurns: 10,
  timeoutSeconds: 300,
  allowedTools: ["Read"],
  env: {},
  plugins: [],
  context: { addDirs: [] },
  files: [],
  graders: [
    {
      name: "criteria",
      path: "evals/late-invoice/graders/criteria.md",
      weight: 1,
      check: {
        type: "llm",
        criteria: "PASS if the response does this: Proposes one accrual for July.",
        focus: { kind: "last_message" },
      },
    },
  ],
  mocks: [],
  replays: false,
};

vi.mock("../useCaseReads.js", async (importActual) => {
  const actual = await importActual<typeof import("../useCaseReads.js")>();
  return {
    ...actual,
    useCaseDetail: (agentId: string, caseName: string) => ({
      evalCase: agentId !== "" && caseName === "late-invoice" ? LATE_INVOICE : null,
      isLoading: false,
      error: null,
      refetch: () => undefined,
    }),
  };
});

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

const V1 = "1".repeat(64);
const V2 = "2".repeat(64);
const V3 = "3".repeat(64);

function agentIn(org: string): Agent {
  return create(AgentSchema, {
    metadata: { id: "agt_1", org, slug: "ledger", name: "ledger" },
    status: { versionHash: V3 },
  });
}

function version(hash: string, number: number) {
  return create(AgentVersionEntrySchema, {
    versionHash: hash,
    number,
    isCurrent: hash === V3,
    appliedAt: timestampFromDate(new Date(Date.UTC(2026, 6, number))),
  });
}

function ranOn(id: string, hash: string, lateInvoice: number, phase = EvalRunPhase.completed): EvalRun {
  return agentEvalRunWith([], {
    id,
    version: hash,
    phase,
    evals: [
      {
        slug: "ledger",
        cases: [
          { name: "late-invoice", score: lateInvoice },
          { name: "two-currencies", score: 1 },
        ],
      },
    ],
  });
}

interface World {
  readonly org?: string;
  /** The person's organizations; a guest's by default for Globex's agent. */
  readonly orgs?: Organization[];
  readonly runs?: readonly EvalRun[];
  readonly editable?: boolean;
}

function renderRooms(world: World = {}) {
  const runs = world.runs ?? [ranOn("evr_3", V3, 0), ranOn("evr_2", V2, 1)];
  const byId = new Map(runs.map((run) => [run.metadata?.id ?? "", run]));
  const start = vi.fn(async () => runs[0]);
  const cancel = vi.fn(async () => runs[0]);
  const report = create(AgentQualityReportSchema, {
    total: { runs: 16, flaggedRuns: 3, failedRuns: 1 },
    versions: [
      { agentVersionHash: V3, summary: { runs: 12, flaggedRuns: 3 } },
      { agentVersionHash: V2, summary: { runs: 4, flaggedRuns: 0 } },
    ],
  });
  const client = {
    agent: {
      listVersions: vi.fn(async () => ({ entries: [version(V3, 3), version(V2, 2), version(V1, 1)], nextPageToken: "" })),
    },
    score: {
      getAgentQualityReport: vi.fn(async () => report),
      listFlaggedByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
    },
    scoringrule: {
      getByAgent: vi.fn(async () => {
        throw new StigmerError("not-found", "no scoring rule", Code.NotFound);
      }),
    },
    eval: {
      getByAgent: vi.fn(async () =>
        create(EvalSchema, {
          metadata: { id: "evs_1", org: ACME_ID },
          status: {
            caseCount: 2,
            cases: [{ caseName: "late-invoice" }, { caseName: "two-currencies" }],
            caseSources: [{ caseName: "late-invoice", runId: "run_x", addedAt: timestampFromDate(new Date("2026-07-18T09:00:00Z")) }],
          },
        }),
      ),
    },
    evalrun: {
      listByAgent: vi.fn(async () => ({ entries: [...runs], nextPageToken: "" })),
      get: vi.fn(async (id: string) => byId.get(id) ?? runs[0]),
      start,
      cancel,
    },
    plugin: { getByReference: vi.fn(async () => undefined), list: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
    platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })), getModelReadiness: vi.fn(async () => ({ providers: [], models: [] })) },
    identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
  };
  render(<AgentQualityTab agent={agentIn(world.org ?? ACME_ID)} editable={world.editable ?? true} />, {
    // Globex's agent is a guest's: the person belongs to Acme, Globex's child.
    wrapper: orgWrapper(client, world.orgs ?? (world.org === GLOBEX_ID ? GUEST_ORGS : undefined), true),
  });
  return { client, start, cancel };
}

async function rooms() {
  return screen.findByRole("navigation", { name: "Quality" });
}

async function openRoom(name: RegExp) {
  fireEvent.click(within(await rooms()).getByRole("button", { name }));
}

describe("Quality's menu", () => {
  it("groups the rooms under Real answers and Evals, marking only what needs the person", async () => {
    renderRooms();
    const menu = await rooms();
    expect(within(menu).getByText("Real answers")).toBeTruthy();
    expect(within(menu).getByText("Evals")).toBeTruthy();
    expect(within(menu).getByRole("button", { name: /^Overview/ }).getAttribute("aria-current")).toBe("page");
    await waitFor(() => expect(within(menu).getByRole("button", { name: /Needs a look.*3 answers need a look/ })).toBeTruthy());
    await waitFor(() => expect(within(menu).getByRole("button", { name: /Cases.*1 case fails on the current version/ })).toBeTruthy());
    expect(within(menu).getByRole("button", { name: /^Runs$/ })).toBeTruthy();
  });

  it("turns Cases' mark into a running one while an eval run goes", async () => {
    renderRooms({ runs: [ranOn("evr_4", V3, 0, EvalRunPhase.running), ranOn("evr_2", V2, 1)] });
    await waitFor(async () => expect(within(await rooms()).getByRole("button", { name: /Cases.*an eval run is going/ })).toBeTruthy());
  });
});

describe("the Overview", () => {
  it("draws each version's answers as squares, and opens Needs a look on a version", async () => {
    renderRooms();
    const column = await screen.findByRole("button", { name: /Version 3: 3 of 12 answers had a problem/ });
    expect(screen.getByRole("button", { name: /Version 2: 0 of 4 answers had a problem/ })).toBeTruthy();
    fireEvent.click(column);
    expect(within(await rooms()).getByRole("button", { name: /^Needs a look/ }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByText(/3 of 12 answers had a problem/)).toBeTruthy();
  });

  it("draws each own case's result on each version, failing first, and opens a case", async () => {
    renderRooms();
    const grid = await screen.findByRole("list", { name: "Cases on each version" });
    // The rows are drawn before the versions, report and runs fill them in:
    // wait for the whole row, not its first draw.
    await waitFor(() => {
      const first = within(grid).getAllByRole("button")[0]?.textContent;
      expect(first).toContain("Late invoice");
      expect(first).toContain("Version 3: Failed");
      expect(first).toContain("Version 2: Passed");
    });
    const rows = within(grid).getAllByRole("button");
    fireEvent.click(rows[0] as HTMLElement);
    expect(within(await rooms()).getByRole("button", { name: /^Cases/ }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByRole("dialog", { name: "Late invoice" })).toBeTruthy();
  });

  it("opens the one Compare at How each did, each case side by side", async () => {
    renderRooms();
    fireEvent.click(await screen.findByRole("button", { name: "Compare two versions" }));
    const dialog = await screen.findByRole("dialog");
    const lateInvoice = await within(dialog).findByRole("row", { name: /^Late invoice / });
    expect(within(lateInvoice).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
      expect.stringMatching(/^Failed \d+ of \d+$/),
      expect.stringMatching(/^Passed \d+ of \d+$/),
    ]);
  });
});

describe("Cases", () => {
  it("lists the own cases, failing first, with where each came from and how it does now", async () => {
    renderRooms();
    await openRoom(/^Cases/);
    const own = await screen.findByRole("region", { name: "This agent's own" });
    const rows = within(own).getAllByRole("button");
    expect(rows[0]?.textContent).toContain("Late invoice");
    expect(rows[0]?.textContent).toContain("From a conversation, 2026-07-18");
    expect(rows[0]?.textContent).toMatch(/Failed \d+ of \d+/);
    expect(rows[1]?.textContent).toContain("From files in git");
    expect(within(own).getByText("1 of 2 that ran pass")).toBeTruthy();
  });

  it("filters by result with counts, and finds a case by name", async () => {
    renderRooms();
    await openRoom(/^Cases/);
    const filters = await screen.findByRole("group", { name: "Which cases" });
    expect(within(filters).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "All 2",
      "Failing 1",
      "Not run 0",
      "Passing 1",
    ]);
    fireEvent.click(within(filters).getByRole("button", { name: "Passing 1" }));
    const own = screen.getByRole("region", { name: "This agent's own" });
    expect(within(own).getAllByRole("button")).toHaveLength(1);
    expect(within(own).getByText("Two currencies")).toBeTruthy();
    fireEvent.click(within(filters).getByRole("button", { name: "All 2" }));
    fireEvent.change(screen.getByPlaceholderText("Find a case"), { target: { value: "late" } });
    expect(within(screen.getByRole("region", { name: "This agent's own" })).getAllByRole("button")).toHaveLength(1);
  });

  it("opens a case from its files: what it asks, how each try is checked, its tries on this version", async () => {
    renderRooms();
    await openRoom(/^Cases/);
    fireEvent.click(await screen.findByRole("button", { name: /Late invoice/ }));
    const dialog = await screen.findByRole("dialog", { name: "Late invoice" });
    expect(within(dialog).getByText("Accrue July's electricity. The bill hasn't come yet.")).toBeTruthy();
    expect(within(dialog).getByText("Proposes one accrual for July.")).toBeTruthy();
    expect(within(dialog).getByText("It may read files.")).toBeTruthy();
    expect(await within(dialog).findByText(/^Try 1: failed\./)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Run just this one" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Remove" })).toBeTruthy();
  });

  it("asks which ones first when Run evals opens", async () => {
    renderRooms();
    await openRoom(/^Cases/);
    fireEvent.click(await screen.findByRole("button", { name: "Run evals" }));
    const dialog = await screen.findByRole("dialog", { name: "Run evals" });
    expect(within(dialog).getByRole("group", { name: "Which ones?" })).toBeTruthy();
    expect(within(dialog).getByText("This agent\u2019s cases (2)")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "More options" }).getAttribute("aria-expanded")).toBe("false");
    expect(within(dialog).getByText(/2 cases on the current version, usually 3 tries each\. Stops at \$5\./)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Run 2" })).toBeTruthy();
  });

  it("offers three ways to add a case, and says a written case's tools are off", async () => {
    renderRooms();
    await openRoom(/^Cases/);
    fireEvent.click(await screen.findByRole("button", { name: "Add a case" }));
    const ways = await screen.findByRole("dialog", { name: "Add a case" });
    expect(within(ways).getByText("From an answer that went wrong")).toBeTruthy();
    expect(within(ways).getByText("stigmer push eval ./evals --agent ledger")).toBeTruthy();
    fireEvent.click(within(ways).getByRole("button", { name: "Write a case" }));
    const write = await screen.findByRole("dialog", { name: "Write a case" });
    expect(within(write).getByText("Its tools are off in a case written here.")).toBeTruthy();
    expect((within(write).getByRole("button", { name: "Save the case" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says a run is going, with Cancel for an editor", async () => {
    const { cancel } = renderRooms({ runs: [ranOn("evr_4", V3, 0, EvalRunPhase.running), ranOn("evr_2", V2, 1)] });
    await openRoom(/^Cases/);
    const banner = await screen.findByText(/^Running all 2 of its own cases\./);
    fireEvent.click(within(banner.closest("[role=status]") as HTMLElement).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  it("offers a reader no way to change the cases or run them", async () => {
    renderRooms({ editable: false });
    await openRoom(/^Cases/);
    await screen.findByRole("region", { name: "This agent's own" });
    expect(screen.queryByRole("button", { name: "Add a case" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
  });
});

describe("Runs", () => {
  it("lists each eval run under the version it ran on, and opens its results", async () => {
    renderRooms();
    await openRoom(/^Runs/);
    const v3 = await screen.findByRole("region", { name: "Version 3" });
    expect(within(v3).getByText("current")).toBeTruthy();
    expect(within(v3).getByText("All 2 of its own cases")).toBeTruthy();
    expect(within(v3).getByText("1 of 2")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Version 2" })).toBeTruthy();
    fireEvent.click(within(v3).getByRole("button", { name: /All 2 of its own cases/ }));
    expect(await screen.findByRole("dialog", { name: /^Eval run of / })).toBeTruthy();
  });
});

describe("a member whose active organization is another of theirs", () => {
  it("reads the agent's cases and eval runs as a member, not as a guest", async () => {
    // Acme is active; the agent is Globex's, and the person belongs to both.
    renderRooms({ org: GLOBEX_ID, orgs: ORGS });
    await openRoom(/^Cases/);
    await waitFor(() => expect(screen.queryByText(/belong to globex/)).toBeNull());
    expect(await screen.findAllByText(/late invoice|two currencies/i)).not.toHaveLength(0);
  });
});

describe("a guest", () => {
  it("sees neither the cases nor the eval runs, told whose they are", async () => {
    renderRooms({ org: GLOBEX_ID });
    await openRoom(/^Cases/);
    expect(await screen.findByText("This agent\u2019s cases belong to globex, so they aren\u2019t shown in acme.")).toBeTruthy();
    await openRoom(/^Runs/);
    expect(await screen.findByText("Eval runs are shown only in globex, which owns the agent.")).toBeTruthy();
  });
});
