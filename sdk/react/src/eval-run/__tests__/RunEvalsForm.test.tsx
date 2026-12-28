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
 * the host; a tool name the API refuses holds the form. In a pop-up:
 * Which ones? first (this agent's cases by their names in words, its
 * plugins' cases counted, each a box to tick), the count in a sentence,
 * every other setting under More options as a row saying what it is now
 * (a field opened from its link, Tries each as As written, 3, 10 or 20),
 * Cancel and Run N; a run past 200 cases or 1,000 tries said too big with
 * Run N held. Keys: an agent whose runs need a key gets the vaults picker
 * above More options, names what no picked vault holds and holds Run until
 * one does, and the run sends the vaults picked; an agent that needs none
 * has Keys as a More options row. Also the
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

// What the agent's runs need, as the composer's rule judges it over the vaults picked.
const keysNeed = { declares: false, key: "", unread: null as Error | null };
vi.mock("../useEvalRunKeys.js", async (original) => ({
  ...(await original<typeof import("../useEvalRunKeys.js")>()),
  useEvalRunKeys: (agent: unknown, vaults: readonly unknown[]) => ({
    declares: agent !== null && keysNeed.declares,
    missing: agent !== null && keysNeed.key !== "" && vaults.length === 0 ? [keysNeed.key] : [],
    needs: agent !== null && keysNeed.key !== "" ? [{ words: keysNeed.key, key: keysNeed.key }] : [],
    judging: false,
    known: keysNeed.unread === null,
    unread: keysNeed.unread,
  }),
}));

// The organization's vaults: two shared ones, one holding the key, and the person's own, never offered.
vi.mock("../../vault/useVaultList.js", async (original) => ({
  ...(await original<typeof import("../../vault/useVaultList.js")>()),
  useVaultList: () => ({
    vaults: [
      { metadata: { slug: "ledger-keys", name: "ledger-keys" }, spec: { owner: { case: "organization" }, secrets: { LEDGER_API_TOKEN: {} }, connections: {} } },
      { metadata: { slug: "month-end", name: "month-end" }, spec: { owner: { case: "organization" }, secrets: {}, connections: {} } },
      { metadata: { slug: "my-vault", name: "" }, spec: { owner: { case: "person" }, secrets: { LEDGER_API_TOKEN: {} }, connections: {} } },
    ],
    isLoading: false,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  keysNeed.declares = false;
  keysNeed.key = "";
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
    readonly ownCaseNames?: readonly string[];
    readonly pluginCaseCount?: number;
    readonly onCancel?: () => void;
    readonly slug?: string;
  } = {},
) {
  render(
    <RunEvalsForm
      subject={props.slug !== undefined ? { ...SUBJECT, slug: props.slug } : SUBJECT}
      attached={props.attached ?? []}
      ownCaseCount={props.ownCaseCount ?? null}
      onStarted={props.onStarted ?? vi.fn()}
      {...(props.variant !== undefined ? { variant: props.variant } : {})}
      {...(props.ownCaseNames !== undefined ? { ownCaseNames: props.ownCaseNames } : {})}
      {...(props.pluginCaseCount !== undefined ? { pluginCaseCount: props.pluginCaseCount } : {})}
      {...(props.onCancel !== undefined ? { onCancel: props.onCancel } : {})}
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
  it("asks which ones first, its own cases by name and ticked, its plugins' counted and left to pick, with every other setting under More options", () => {
    const onCancel = vi.fn();
    renderForm(client(), {
      attached: ["thermos"],
      ownCaseCount: 2,
      ownCaseNames: ["late-invoice", "two-currencies"],
      pluginCaseCount: 3,
      variant: "dialog",
      onCancel,
    });
    const which = screen.getByRole("group", { name: "Which ones?" });
    expect(within(which).getAllByRole("checkbox").map((box) => box.closest("label")?.textContent)).toEqual([
      "This agent\u2019s cases (2)Late invoice, Two currencies",
      "Cases that came with its plugins (3)Written for the plugins. They may use only tools that read, unless you allow more.",
    ]);
    expect(within(which).getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked)).toEqual([true, false]);
    expect(screen.getByText(/^2 cases on the current version, usually 3 tries each\. Stops at \$5\./)).toBeDefined();
    fireEvent.click(within(which).getAllByRole("checkbox")[1] as HTMLElement);
    expect(screen.getByText(/^5 cases on the current version, usually 3 tries each\. Stops at \$5\./)).toBeDefined();
    const more = screen.getByRole("button", { name: "More options" });
    expect((which.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "Fewer options" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("The agent\u2019s own.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Try other models" }));
    fireEvent.click(screen.getByRole("switch", { name: /Run the agent as it runs/ }));
    expect(screen.getByText("Another model.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Try other models" }));
    expect(screen.getByText("A case uses only the tools it lists, and any you allow here.")).toBeDefined();
    // A row's field opens from its link.
    expect(screen.queryByLabelText("Allowed tools")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "None." }));
    expect(screen.getByLabelText("Allowed tools")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Run 5" })).toBeDefined();
  });

  it("asks for the keys an agent's runs need above More options, holds Run until a picked vault holds them, and sends the vaults", async () => {
    keysNeed.declares = true;
    keysNeed.key = "LEDGER_API_TOKEN";
    const mock = client();
    renderForm(mock, { ownCaseCount: 2, ownCaseNames: ["late-invoice", "two-currencies"], variant: "dialog", slug: "ledger-reviewer" });
    const keys = screen.getByRole("group", { name: "Keys" });
    const more = screen.getByRole("button", { name: "More options" });
    expect((keys.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(within(keys).getByRole("status").textContent).toBe("Needs LEDGER_API_TOKEN: no vault you picked holds it.");
    expect((screen.getByRole("button", { name: "Run 2" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/The agent's connections use the keys you pick; tools a case stands in for touch nothing\./)).toBeDefined();
    expect(screen.getByRole("button", { name: "Run 2" }).getAttribute("title")).toBe("Pick a vault that holds LEDGER_API_TOKEN first.");
    // The shared vaults to tick, each saying what it holds of what the agent needs; My vault isn't one.
    const vaults = within(keys).getByRole("group", { name: "Vaults" });
    expect(within(vaults).getAllByRole("checkbox")).toHaveLength(2);
    expect(within(vaults).getByText("Holds LEDGER_API_TOKEN")).toBeDefined();
    expect(within(vaults).getByText("Holds no key this agent needs")).toBeDefined();
    fireEvent.click(within(vaults).getByRole("checkbox", { name: /month-end/ }));
    fireEvent.click(within(vaults).getByRole("checkbox", { name: /ledger-keys/ }));
    // Ticked in order, read in order: numbered once more than one is.
    expect(within(vaults).getByLabelText("read second").textContent).toBe("2");
    fireEvent.click(within(vaults).getByRole("checkbox", { name: /month-end/ }));
    expect(within(vaults).queryByLabelText(/^read /)).toBeNull();
    expect(within(keys).getByRole("status").textContent).toBe("Every key it needs is in a vault you picked.");
    expect(screen.getByRole("button", { name: "Run 2" }).getAttribute("title")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run 2" }));
    await vi.waitFor(() =>
      expect(mock.evalrun.create).toHaveBeenCalledWith(expect.objectContaining({ vaults: [{ org: "org_acme", slug: "ledger-keys" }] })),
    );
  });

  it("says nothing of keys and holds Run while what the agent needs can't be read", () => {
    keysNeed.unread = new Error("the agent couldn't be read");
    renderForm(client(), { ownCaseCount: 2, ownCaseNames: ["late-invoice", "two-currencies"], variant: "dialog", slug: "ledger-reviewer" });
    const run = screen.getByRole("button", { name: "Run 2" }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    expect(run.getAttribute("title")).toBe("What keys this agent needs couldn\u2019t be read: the agent couldn't be read");
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    expect(screen.queryByText(/This agent needs no key/)).toBeNull();
    keysNeed.unread = null;
  });

  it("keeps Keys under More options for an agent that needs none, and sends no vaults unless picked", async () => {
    const mock = client();
    renderForm(mock, { ownCaseCount: 2, ownCaseNames: ["late-invoice", "two-currencies"], variant: "dialog", slug: "ledger-reviewer" });
    expect(screen.queryByRole("group", { name: "Keys" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    expect(screen.getByText("This agent needs no key. Pick shared vaults if a tool of a case asks for one.")).toBeDefined();
    // Its field opens under the row, the shared vaults to tick.
    fireEvent.click(screen.getByText("None picked."));
    expect(screen.getAllByRole("checkbox", { name: /ledger-keys/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Run 2" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalledTimes(1));
    expect((mock.evalrun.create.mock.calls as unknown[][])[0]?.[0]).not.toHaveProperty("vaults");
  });

  it("drops a choice's cases from the count, and says to pick one when none is left", () => {
    renderForm(client(), { attached: ["thermos"], ownCaseCount: 2, pluginCaseCount: 3, variant: "dialog" });
    const which = screen.getByRole("group", { name: "Which ones?" });
    const [own, theirs] = within(which).getAllByRole("checkbox");
    fireEvent.click(theirs as HTMLElement);
    fireEvent.click(own as HTMLElement);
    expect(screen.getByText(/^3 cases on the current version/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Run 3" })).toBeDefined();
    fireEvent.click(theirs as HTMLElement);
    expect(screen.getByText("Pick at least one.")).toBeDefined();
  });

  it("starts with its plugins' cases ticked when the agent has none of its own", () => {
    renderForm(client(), { attached: ["thermos"], ownCaseCount: null, pluginCaseCount: 3, variant: "dialog" });
    expect(screen.getByText(/^3 cases on the current version/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Run 3" })).toBeDefined();
  });

  it("runs them when its plugins' cases aren't counted yet", () => {
    renderForm(client(), { attached: ["thermos"], ownCaseCount: 2, variant: "dialog" });
    const [, theirs] = within(screen.getByRole("group", { name: "Which ones?" })).getAllByRole("checkbox");
    fireEvent.click(theirs as HTMLElement);
    expect(screen.getByText(/^2 cases and its plugins\u2019 cases on the current version/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Run them" })).toBeDefined();
  });

  it("sends the tries picked from As written, 3, 10 or 20", async () => {
    const mock = client();
    renderForm(mock, { ownCaseCount: 2, variant: "dialog" });
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    const tries = screen.getByRole("group", { name: "Tries each" });
    expect(within(tries).getAllByRole("button").map((button) => button.textContent)).toEqual(["As written", "3", "10", "20"]);
    expect(within(tries).getByRole("button", { name: "As written" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(tries).getByRole("button", { name: "10" }));
    expect(screen.getByText(/^2 cases on the current version, 10 tries each\./)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Run 2" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalledWith(expect.objectContaining({ runs: 10 })));
  });

  it("opens a plugin to compare from its row, and sends the limit and the tries at once typed", async () => {
    const mock = client();
    renderForm(mock, { ownCaseCount: 2, variant: "dialog" });
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    expect(screen.queryByLabelText("Compare with a plugin")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try one with and without" }));
    expect(screen.getByLabelText("Compare with a plugin")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Stops at, in dollars"), { target: { value: "7" } });
    expect(screen.getByText(/^2 cases on the current version, usually 3 tries each\. Stops at \$7\./)).toBeDefined();
    fireEvent.change(screen.getByLabelText("Tries at once"), { target: { value: "2" } });
    expect(screen.getByText("tries")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Run 2" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalledWith(expect.objectContaining({ maxCostUsd: 7, concurrency: 2 })));
  });

  it("says a run of 250 cases is too many for one run, and holds Run", () => {
    const mock = client();
    renderForm(mock, { ownCaseCount: 250, variant: "dialog" });
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Too many for one run: 250 cases, 750 tries.");
    expect(status.textContent).toContain("One run takes up to 200 cases and 1,000 tries.");
    const run = screen.getByRole("button", { name: "Run 250" }) as HTMLButtonElement;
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
    fireEvent.click(screen.getByRole("button", { name: "By name or by tag." }));
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(screen.queryByText(/^Too many for one run/)).toBeNull();
    // Only the server counts what a pattern or tags leave, so the count isn't named.
    expect(screen.getByText(/^The cases that match on the current version/)).toBeDefined();
    expect((screen.getByRole("button", { name: "Run them" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("names a compared plugin's cases in a row of their own on an agent that attaches none, and runs only its own cases with that row unticked", async () => {
    const mock = client();
    renderForm(mock, { ownCaseCount: 5, variant: "dialog", ownCaseNames: ["late-invoice"] });
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    fireEvent.click(screen.getByRole("button", { name: "Try one with and without" }));
    fireEvent.change(screen.getByLabelText("Compare with a plugin"), { target: { value: "plg_refund" } });
    const row = screen.getByRole("checkbox", { name: /^Cases that came with refund-policy/ }) as HTMLInputElement;
    expect(row.checked).toBe(true);
    expect(screen.queryByText(/^Attach a plugin, compare one/)).toBeNull();
    expect(screen.getByText(/^5 cases and the cases that came with refund-policy on the current version/)).toBeDefined();
    fireEvent.click(row);
    expect(screen.getByText(/^5 cases on the current version/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Run 5" }));
    await vi.waitFor(() =>
      expect(mock.evalrun.create).toHaveBeenCalledWith(
        expect.objectContaining({ comparedPluginId: "plg_refund", cases: [expect.objectContaining({ agentEvals: {} })] }),
      ),
    );
  });

  it("names the compared plugin's cases, not its plugins' count, when the agent attaches another", () => {
    renderForm(client(), { ownCaseCount: 5, variant: "dialog", attached: ["thermos"], pluginCaseCount: 3 });
    expect(screen.getByRole("checkbox", { name: /^Cases that came with its plugins \(3\)/ })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    fireEvent.click(screen.getByRole("button", { name: "Try one with and without" }));
    fireEvent.change(screen.getByLabelText("Compare with a plugin"), { target: { value: "plg_refund" } });
    expect(screen.getByRole("checkbox", { name: /^Cases that came with refund-policy/ })).toBeDefined();
    expect(screen.queryByRole("checkbox", { name: /its plugins/ })).toBeNull();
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
