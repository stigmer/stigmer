/**
 * Pins the Evals tab on an agent as the frame around Quality's eval rooms
 * (`QualityRoomsView` with only its evals): a menu, "Evals", of Cases and
 * Runs and no Overview, Needs a look or Checks, opening on Cases, with
 * neither the quality report nor the AI judge read; Run evals only for
 * the agent's editors, asked as `can_edit` on the agent and failing
 * closed (offered in neither room while the check is pending or after it
 * failed, nor to a non-editor), and once it answers yes, opening the form
 * in a pop-up that asks which ones (its own cases by name, its plugins'
 * cases counted), a start from which opens Runs on
 * the new eval run; a running eval run's Cancel failing closed the same
 * way; `initialEvalRunId`, or a row picked in Runs, opening that eval
 * run's results in a pop-up; and an eval run no case of which has
 * finished never listed as "0/0 passed". The form is pinned in
 * RunEvalsForm.test.tsx, an eval run's results in
 * EvalRunResults.agent.test.tsx, a plugin's tab in
 * EvalRunsTab.plugin.test.tsx.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import { orgEntry, orgWrapper } from "../../organization/__tests__/org-fixture";
import { EvalRunsTab } from "../EvalRunsTab";
import { agentEvalRunWith } from "./eval-fixture.agent";
import { evalRunOf, pending } from "./eval-fixture.reasons";
import { agentHasNoEvals } from "../../eval/__tests__/no-evals";


// The agent needs no key: what Run evals' Keys says is pinned in RunEvalsForm.test.tsx.
vi.mock("../useEvalRunKeys.js", async (original) => ({
  ...(await original<typeof import("../useEvalRunKeys.js")>()),
  useEvalRunKeys: () => ({ declares: false, missing: [], needs: [], judging: false, known: true, unread: null }),
}));

vi.mock("../../models/ModelSelector.js", () => ({
  ModelSelector: () => <span>model picker</span>,
}));

// The organization's plugins the form's compare picker lists.
vi.mock("../../plugin/usePluginList.js", () => ({
  usePluginList: () => ({ plugins: [{ id: "plg_thermos", slug: "thermos", name: "thermos" }] }),
}));

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** The agent, in the organization the person has open, attaching thermos. */
const AGENT = create(AgentSchema, {
  metadata: { id: "agt_1", org: "org_acme", name: "Reviewer", slug: "reviewer" },
  spec: { plugins: [{ org: "org_acme", slug: "thermos" }] },
  status: { versionHash: "feedc0de99" },
});

function client(
  evalRuns: EvalRun[],
  opts: {
    readonly canEdit?: boolean;
    readonly check?: "pending" | "fails";
    /** The agent's own cases by name; the agent has no evals when omitted. */
    readonly ownCases?: readonly string[];
  } = {},
) {
  const byId = new Map(evalRuns.map((evalRun) => [evalRun.metadata?.id ?? "", evalRun]));
  return {
    evalrun: {
      listByAgent: vi.fn(async () => ({ entries: evalRuns, nextPageToken: "" })),
      get: vi.fn(async (id: string) => byId.get(id)),
      cancel: vi.fn(async (id: string) => byId.get(id)),
      create: vi.fn(),
    },
    eval: {
      getByAgent: vi.fn(async () => {
        if (opts.ownCases === undefined) throw agentHasNoEvals();
        return create(EvalSchema, {
          metadata: { id: "evs_1", org: "org_acme" },
          spec: { agentId: "agt_1" },
          status: {
            caseCount: opts.ownCases.length,
            cases: opts.ownCases.map((caseName) => ({ caseName })),
          },
        });
      }),
    },
    plugin: {
      getByReference: vi.fn(async ({ slug }: { slug: string }) =>
        create(PluginSchema, {
          metadata: { id: `plg_${slug}`, org: "org_acme", slug },
          status: { evals: { caseCount: 1, cases: [{ caseName: "review-fires" }] } },
        }),
      ),
    },
    agent: { listVersions: vi.fn(async () => ({ entries: [], nextPageToken: "" })) },
    score: { getAgentQualityReport: vi.fn() },
    scoringrule: { getByAgent: vi.fn() },
    grant: {
      checkMyPermission: vi.fn(() =>
        opts.check === "pending"
          ? new Promise<never>(() => undefined)
          : opts.check === "fails"
            ? Promise.reject(new Error("authorization is unavailable"))
            : Promise.resolve({ isAuthorized: opts.canEdit ?? true }),
      ),
    },
  };
}

function wrap(mock: ReturnType<typeof client>) {
  // The person's open organization is the agent's, so the rooms read its cases and runs.
  const Orgs = orgWrapper(mock, [orgEntry("org_acme", "acme")], true);
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <ModelRegistryContext.Provider value={{ models: [], isLoading: false, error: null, refetch: () => {} }}>
          <Orgs>{children}</Orgs>
        </ModelRegistryContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

/** Waits until the `can_edit` check has answered, or failed, and the tab has read it. */
async function permissionSettled(mock: ReturnType<typeof client>): Promise<void> {
  await vi.waitFor(() => expect(mock.grant.checkMyPermission).toHaveBeenCalled());
  await act(async () => {
    await Promise.allSettled(
      mock.grant.checkMyPermission.mock.results.map((result) => result.value as Promise<unknown>),
    );
  });
}

/** The rooms' menu. */
async function menu(): Promise<HTMLElement> {
  return screen.findByRole("navigation", { name: "Evals" });
}

describe("EvalRunsTab on an agent", () => {
  it("draws the eval rooms, Cases and Runs, and no Overview, Needs a look or Checks, reading no report or judge", async () => {
    const mock = client([]);
    render(<EvalRunsTab agent={AGENT} />, { wrapper: wrap(mock) });
    const nav = await menu();
    const rooms = within(nav).getAllByRole("button");
    expect(rooms.map((room) => room.textContent)).toEqual(["Cases", "Runs"]);
    expect(rooms[0]?.getAttribute("aria-current")).toBe("page");
    for (const absent of ["Overview", "Needs a look", "Checks"]) {
      expect(within(nav).queryByRole("button", { name: absent })).toBeNull();
    }
    expect(await screen.findByText("Review fires")).toBeDefined();
    expect(mock.score.getAgentQualityReport).not.toHaveBeenCalled();
    expect(mock.scoringrule.getByAgent).not.toHaveBeenCalled();
  });

  it.each(["pending", "fails"] as const)("offers Run evals in neither room while the can_edit check %s", async (check) => {
    const mock = client([], { check });
    render(<EvalRunsTab agent={AGENT} />, { wrapper: wrap(mock) });
    expect(await screen.findByText("Review fires")).toBeDefined();
    if (check === "fails") await permissionSettled(mock);
    else await vi.waitFor(() => expect(mock.grant.checkMyPermission).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
    fireEvent.click(within(await menu()).getByRole("button", { name: "Runs" }));
    expect(await screen.findByText("People who can edit this agent can run its cases.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
  });

  it("offers no Run evals to someone who cannot edit the agent, asking can_edit on the agent", async () => {
    const mock = client([], { canEdit: false });
    render(<EvalRunsTab agent={AGENT} />, { wrapper: wrap(mock) });
    expect(await screen.findByText("Review fires")).toBeDefined();
    await permissionSettled(mock);
    expect(mock.grant.checkMyPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: expect.objectContaining({ kind: "agent", id: "agt_1" }),
        relation: "can_edit",
      }),
    );
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
  });

  it.each(["pending", "fails"] as const)("offers no Cancel in a running eval run's pop-up while the can_edit check %s", async (check) => {
    const running = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a" }] }], { id: "evr_3", phase: EvalRunPhase.running });
    const mock = client([running], { check });
    render(<EvalRunsTab agent={AGENT} initialEvalRunId="evr_3" />, { wrapper: wrap(mock) });
    const dialog = await screen.findByRole("dialog", { name: /^Eval run of / });
    expect(await within(dialog).findByRole("list", { name: "Its cases" })).toBeDefined();
    if (check === "fails") await permissionSettled(mock);
    else await vi.waitFor(() => expect(mock.grant.checkMyPermission).toHaveBeenCalled());
    expect(within(dialog).queryByRole("button", { name: "Cancel the run" })).toBeNull();
  });

  it("offers an editor Cancel in a running eval run's pop-up", async () => {
    const running = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a" }] }], { id: "evr_3", phase: EvalRunPhase.running });
    const mock = client([running]);
    render(<EvalRunsTab agent={AGENT} initialEvalRunId="evr_3" />, { wrapper: wrap(mock) });
    const dialog = await screen.findByRole("dialog", { name: /^Eval run of / });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Cancel the run" }));
    await vi.waitFor(() => expect(mock.evalrun.cancel).toHaveBeenCalledWith("evr_3"));
  });

  it("opens an eval run's results in a pop-up when its row in Runs is picked", async () => {
    const run = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "review-fires", score: 1 }] }], { id: "evr_2" });
    const mock = client([run]);
    render(<EvalRunsTab agent={AGENT} />, { wrapper: wrap(mock) });
    fireEvent.click(within(await menu()).getByRole("button", { name: "Runs" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /^1 case from thermos/ }));
    const dialog = await screen.findByRole("dialog", { name: /^Eval run of / });
    expect(within(await within(dialog).findByRole("list", { name: "Its cases" })).getByText("Review fires")).toBeDefined();
  });

  it("opens the started eval run in Runs when an editor starts one from the pop-up", async () => {
    const started = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "review-fires", score: 1 }] }], { id: "evr_9" });
    const mock = client([], { ownCases: ["refund-window"] });
    mock.evalrun.create.mockResolvedValue(started);
    mock.evalrun.get.mockResolvedValue(started);
    render(<EvalRunsTab agent={AGENT} />, { wrapper: wrap(mock) });
    await permissionSettled(mock);
    fireEvent.click(await screen.findByRole("button", { name: "Run evals" }));
    const form = await screen.findByRole("dialog", { name: "Run evals" });
    fireEvent.click(within(form).getByRole("button", { name: /^Run (\d+|them)$/ }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    const dialog = await screen.findByRole("dialog", { name: /^Eval run of / });
    expect(within(await within(dialog).findByRole("list", { name: "Its cases" })).getByText("Review fires")).toBeDefined();
    expect(mock.evalrun.get).toHaveBeenCalledWith("evr_9");
    expect(within(await menu()).getByRole("button", { name: "Runs" }).getAttribute("aria-current")).toBe("page");
  });

  it("offers an editor Run evals in both rooms once the check answers yes, opening the form in a pop-up", async () => {
    const mock = client([], { ownCases: ["refund-window"] });
    render(<EvalRunsTab agent={AGENT} />, { wrapper: wrap(mock) });
    await permissionSettled(mock);
    fireEvent.click(await screen.findByRole("button", { name: "Run evals" }));
    const dialog = await screen.findByRole("dialog", { name: "Run evals" });
    const which = within(dialog).getByRole("group", { name: "Which ones?" });
    expect(within(which).getAllByRole("checkbox").map((box) => box.closest("label")?.textContent)).toEqual([
      "This agent\u2019s cases (1)Refund window",
      "Cases that came with its plugins (1)Written for the plugins. They may use only tools that read, unless you allow more.",
    ]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(await menu()).getByRole("button", { name: "Runs" }));
    expect(await screen.findByRole("button", { name: "Run evals" })).toBeDefined();
  });

  it("opens Runs with the eval run named by initialEvalRunId, its results in a pop-up", async () => {
    const run = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "review-fires", score: 1 }] }], {
      id: "evr_2",
      version: "feedc0de99",
    });
    const mock = client([run]);
    render(<EvalRunsTab agent={AGENT} initialEvalRunId="evr_2" />, { wrapper: wrap(mock) });
    expect(within(await menu()).getByRole("button", { name: "Runs" }).getAttribute("aria-current")).toBe("page");
    const dialog = await screen.findByRole("dialog", { name: /^Eval run of / });
    expect(screen.getByRole("dialog", { name: "Eval run of 2026-10-10 05:40 UTC" })).toBe(dialog);
    expect(within(await within(dialog).findByRole("list", { name: "Its cases" })).getByText("Review fires")).toBeDefined();
    expect(mock.evalrun.get).toHaveBeenCalledWith("evr_2");
  });

  it("lists an eval run no case of which has finished as such, never 0/0 passed", async () => {
    const running = evalRunOf(EvalRunPhase.running, [{ name: "late-invoice", tries: [pending, pending, pending] }], 0.12);
    running.metadata!.id = "evr_running";
    running.status!.triesTotal = 3;
    const ranNone = evalRunOf(EvalRunPhase.partial, [{ name: "late-invoice", tries: [pending] }]);
    ranNone.metadata!.id = "evr_none";
    render(<EvalRunsTab agent={AGENT} />, { wrapper: wrap(client([running, ranNone])) });
    fireEvent.click(within(await menu()).getByRole("button", { name: "Runs" }));
    const rows = await screen.findAllByRole("button", { name: /^Its one case, on claude-sonnet-4-6/ });
    const lines = rows.map((row) => row.textContent ?? "");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("0 of 3 tries");
    expect(lines[1]).toContain("none ran");
    for (const line of lines) {
      expect(line).not.toContain("0/0");
      expect(line).not.toContain("0 of 0");
      expect(line).not.toContain("passed");
    }
  });
});
