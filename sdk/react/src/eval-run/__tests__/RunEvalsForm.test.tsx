/**
 * Pins Run evals on an agent, drawn on its own (`RunEvalsForm`). As a
 * section: this agent's cases ("This agent's cases (N)") come before the
 * plugins, on by default, sent as no case source with every plugin (what
 * the default runs), and left out by naming the plugins once cleared; an
 * agent with no plugins runs its own cases alone, and that nothing is
 * picked is said only once Run evals is pressed, never at rest, nor is a
 * field's problem announced as it is typed; an agent with nothing to run
 * is told how to get cases; comparing a plugin (attached or not, picked
 * among the organization's plugins) sends it by id, runs its cases by
 * default and sends the switch as the ablation; a start sends the
 * agent's id and organization, no name, no case source while every
 * attached plugin is picked, the picked ones otherwise, the allowed tools,
 * case filters and tries at once as typed, and hands the new eval run to
 * the host; a tool name the API refuses holds the form. In a pop-up: whose
 * cases run first, every other setting under More options, and a run past
 * 200 cases or 1,000 tries said too big with Run evals held. Also the
 * case glob a rerun sends (`caseGlobOf`). Who may see the form is the
 * frame's to decide (EvalRunsTab.agent.test.tsx).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunAblation } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import { RunEvalsForm, caseGlobOf } from "../RunEvalsForm";
import { agentEvalRunWith } from "./eval-fixture.agent";

vi.mock("../../models/ModelSelector.js", () => ({
  ModelSelector: () => <span>model picker</span>,
}));

// The organization's plugins the compare picker lists.
vi.mock("../../plugin/usePluginList.js", () => ({
  usePluginList: () => ({
    plugins: [
      { id: "plg_thermos", slug: "thermos", name: "thermos" },
      { id: "plg_refund", slug: "refund-policy", name: "refund-policy" },
    ],
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const SUBJECT = { kind: "agent", id: "agt_1", org: "org_acme" } as const;
const PICK_ONE = "Pick this agent's cases or at least one plugin whose cases run.";

function client(started: EvalRun = agentEvalRunWith([], { id: "evr_9" })) {
  return { evalrun: { create: vi.fn(async () => started) } };
}

function wrap(mock: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <ModelRegistryContext.Provider value={{ models: [], isLoading: false, error: null, refetch: () => {} }}>
          <StigmerContext.Provider value={mock as never}>{children}</StigmerContext.Provider>
        </ModelRegistryContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

function renderForm(
  mock: ReturnType<typeof client>,
  props: {
    readonly attached?: readonly string[];
    readonly ownCaseCount?: number | null;
    readonly onStarted?: (started: EvalRun) => void;
    readonly variant?: "section" | "dialog";
  } = {},
) {
  render(
    <RunEvalsForm
      subject={SUBJECT}
      attached={props.attached ?? []}
      ownCaseCount={props.ownCaseCount ?? null}
      onStarted={props.onStarted ?? vi.fn()}
      {...(props.variant !== undefined ? { variant: props.variant } : {})}
    />,
    { wrapper: wrap(mock) },
  );
}

const checkbox = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

describe("RunEvalsForm on an agent", () => {
  it("offers this agent's cases before the plugins, on by default, sent as the default until one is cleared", async () => {
    const mock = client();
    renderForm(mock, { attached: ["thermos"], ownCaseCount: 2 });
    expect(checkbox("This agent's cases (2)").checked).toBe(true);
    const boxes = screen.getAllByRole("checkbox").map((box) => box.closest("label")?.textContent);
    expect(boxes).toEqual(["This agent's cases (2)", "thermos"]);
    // Each start is sent once the last has answered and the form is free again.
    const runOnce = async (times: number): Promise<void> => {
      const run = screen.getByRole("button", { name: "Run evals" }) as HTMLButtonElement;
      await vi.waitFor(() => expect(run.disabled).toBe(false));
      fireEvent.click(run);
      await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalledTimes(times));
      await vi.waitFor(() => expect(checkbox("thermos").disabled).toBe(false));
    };
    await runOnce(1);
    expect(mock.evalrun.create).toHaveBeenLastCalledWith(expect.objectContaining({ cases: [] }));
    fireEvent.click(checkbox("thermos"));
    await runOnce(2);
    expect(mock.evalrun.create).toHaveBeenLastCalledWith(expect.objectContaining({ cases: [{ agentEvals: {} }] }));
    fireEvent.click(checkbox("thermos"));
    fireEvent.click(checkbox("This agent's cases (2)"));
    await runOnce(3);
    expect(mock.evalrun.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ cases: [{ plugin: { org: "org_acme", slug: "thermos" } }] }),
    );
  });

  it("runs this agent's cases alone on an agent with no plugins, saying nothing is picked only once Run is pressed", async () => {
    const mock = client();
    renderForm(mock, { ownCaseCount: 1 });
    const own = checkbox("This agent's cases (1)");
    expect(screen.queryByText(/Attach a plugin, compare one/)).toBeNull();
    const run = screen.getByRole("button", { name: "Run evals" }) as HTMLButtonElement;
    fireEvent.click(own);
    expect(screen.queryByText(PICK_ONE)).toBeNull();
    expect(run.disabled).toBe(false);
    fireEvent.click(run);
    expect((await screen.findByRole("alert")).textContent).toBe(PICK_ONE);
    expect(mock.evalrun.create).not.toHaveBeenCalled();
    fireEvent.click(own);
    expect(screen.queryByText(PICK_ONE)).toBeNull();
    fireEvent.click(run);
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(expect.objectContaining({ cases: [] }));
  });

  it("does not announce a field's problem as it is typed; only the pick message Run brings", () => {
    renderForm(client(), { ownCaseCount: 3 });
    fireEvent.click(checkbox("This agent's cases (3)"));
    fireEvent.change(screen.getByLabelText("Cost limit (USD)"), { target: { value: "-1" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells an agent with nothing to run how to get cases, and runs a plugin it doesn't attach once compared", async () => {
    const mock = client();
    renderForm(mock);
    expect(screen.getByText("Attach a plugin, compare one, or save a test from a conversation, to run its cases.")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Compare with a plugin"), { target: { value: "plg_refund" } });
    expect(checkbox("refund-policy").checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({ comparedPluginId: "plg_refund", cases: [], ablation: EvalRunAblation.with_without }),
    );
  });

  it("compares a plugin the agent attaches: its cases by default, the comparison switch as the ablation", async () => {
    const mock = client();
    renderForm(mock, { attached: ["thermos", "linter"] });
    const picker = screen.getByLabelText("Compare with a plugin") as HTMLSelectElement;
    expect(within(picker).getByRole("option", { name: "thermos (attached)" })).toBeDefined();
    fireEvent.change(picker, { target: { value: "plg_thermos" } });
    expect(checkbox("thermos").checked).toBe(true);
    expect(checkbox("linter").checked).toBe(false);
    fireEvent.click(screen.getByRole("switch", { name: "Also run each case without the plugin" }));
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: "agt_1", comparedPluginId: "plg_thermos", cases: [], ablation: EvalRunAblation.none }),
    );
  });

  it("starts an eval of every plugin, unnamed, with the allowed tools, and hands the new eval run to the host", async () => {
    const started = agentEvalRunWith([{ slug: "thermos", cases: [] }], { id: "evr_9", version: "0badcafe11" });
    const mock = client(started);
    const onStarted = vi.fn();
    renderForm(mock, { attached: ["thermos", "linter"], onStarted });
    const runAs = screen.getByRole("switch", { name: /Run the agent as it runs/ });
    expect(runAs.getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getByLabelText("Allowed tools"), { target: { value: "Skill\nAgent" } });
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(onStarted).toHaveBeenCalledWith(started));
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "",
        org: "org_acme",
        agentId: "agt_1",
        cases: [],
        targets: [],
        runs: 0,
        maxCostUsd: 5,
        allowTools: ["Skill", "Agent"],
      }),
    );
  });

  it("sends the plugins left picked, and refuses a tool name the API refuses", async () => {
    const mock = client();
    renderForm(mock, { attached: ["thermos", "linter"] });
    fireEvent.click(checkbox("thermos"));
    fireEvent.change(screen.getByLabelText("Allowed tools"), { target: { value: "skill" } });
    expect(screen.getByText(/'skill' is not a tool name/)).toBeDefined();
    const run = screen.getByRole("button", { name: "Run evals" }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Allowed tools"), { target: { value: "" } });
    fireEvent.click(run);
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({ cases: [{ plugin: { org: "org_acme", slug: "linter" } }] }),
    );
  });

  it("sends every plugin once a cleared one is picked again, and the case filters and tries at once as typed", async () => {
    const mock = client();
    renderForm(mock, { attached: ["thermos", "linter"] });
    const thermos = checkbox("thermos");
    fireEvent.click(thermos);
    expect(thermos.checked).toBe(false);
    fireEvent.click(thermos);
    expect(thermos.checked).toBe(true);
    fireEvent.change(screen.getByLabelText("Cases matching"), { target: { value: "review-*" } });
    fireEvent.change(screen.getByLabelText("Case tags"), { target: { value: "smoke, fast" } });
    fireEvent.change(screen.getByLabelText("Tries at once"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        cases: [],
        caseGlob: "review-*",
        caseTags: ["smoke", "fast"],
        concurrency: 3,
      }),
    );
  });
});

describe("RunEvalsForm in a pop-up", () => {
  it("asks whose cases run first, with every other setting under More options", () => {
    renderForm(client(), { attached: ["thermos"], ownCaseCount: 2, variant: "dialog" });
    const whose = screen.getByRole("group", { name: "Whose cases run" });
    expect(within(whose).getAllByRole("checkbox").map((box) => box.closest("label")?.textContent)).toEqual([
      "This agent's cases (2)",
      "Cases that came with the plugin thermos",
    ]);
    expect(within(whose).getByText(/^A plugin\u2019s cases were written for the plugin;/)).toBeDefined();
    const more = screen.getByRole("button", { name: "More options" });
    expect((whose.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByLabelText("Allowed tools").closest("[hidden]")).not.toBeNull();
    expect(screen.getByLabelText("Compare with a plugin").closest("[hidden]")).not.toBeNull();
    fireEvent.click(more);
    const fewer = screen.getByRole("button", { name: "Fewer options" });
    expect(fewer.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Allowed tools").closest("[hidden]")).toBeNull();
  });

  it("says a run of 250 cases is too many for one run, and holds Run evals", () => {
    const mock = client();
    renderForm(mock, { ownCaseCount: 250, variant: "dialog" });
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Too many for one run: 250 cases, 750 tries.");
    expect(status.textContent).toContain("One run takes up to 200 cases and 1,000 tries.");
    const run = screen.getByRole("button", { name: "Run evals" }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    fireEvent.click(run);
    expect(mock.evalrun.create).not.toHaveBeenCalled();
  });

  it.each([
    ["a pattern", "Cases matching", "billing-*"],
    ["tags", "Case tags", "billing"],
  ])("leaves a run narrowed by %s to the server's own limit, however many cases the agent has", (_what, label, value) => {
    renderForm(client(), { ownCaseCount: 250, variant: "dialog" });
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(screen.queryByText(/^Too many for one run/)).toBeNull();
    expect((screen.getByRole("button", { name: "Run evals" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("caseGlobOf", () => {
  it("names one case by its name, several as alternatives, and none past 64 names", () => {
    expect(caseGlobOf([])).toBe("");
    expect(caseGlobOf(["late-invoice"])).toBe("late-invoice");
    expect(caseGlobOf(["a", "b"])).toBe("{a,b}");
    expect(caseGlobOf(Array.from({ length: 64 }, (_, index) => `c${index}`))).toMatch(/^\{c0,.*,c63\}$/);
    expect(caseGlobOf(Array.from({ length: 65 }, (_, index) => `c${index}`))).toBe("");
  });
});
