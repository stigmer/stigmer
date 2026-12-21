/**
 * Pins the Evals tab on an agent: it says plainly that a plugin's cases
 * were written for the plugin and that case filters leave such a case out;
 * an agent that attaches no plugins sees that its cases live in plugins, a
 * way to its plugins, and a form that runs nothing until a plugin is
 * compared; the Run evals form and Cancel only for the agent's editors
 * (asked as `can_edit` on the agent, shown only once the check answers
 * yes: neither shows while it is pending or after it failed, nor to a
 * non-editor); a start sends the agent's id and organization, no name, no
 * case source while every attached plugin is picked, the picked ones
 * otherwise, and the allowed tools as typed, and opens the new eval run; a
 * tool name the API refuses stops the form; comparing a plugin (attached
 * or not, picked among the organization's plugins) sends it by id with the
 * comparison as the ablation and runs its cases by default; the past eval
 * runs list each by its agent version and score; an eval run with two
 * plugins shows a section per plugin with its slug and no hash, its
 * one-arm table (no W/OUT, no Δ) with each try a link to its run, and a
 * plugin whose cases did not run with its reason; one that compares a
 * plugin shows WITH, W/OUT and Δ and marks the compared plugin; the result
 * document downloads; Compare labels both agent versions, or when both
 * ran one version, when each started; says in words, in the foreground
 * colour, that a plugin's version moved and which way; names each case's
 * model by the registry's name; reads a case one run lacked as not in it;
 * and marks a changed case. Also: a plugin cleared
 * and picked again sends no case source (every plugin) and the case
 * filters and tries at once are sent as typed; a past eval run picked from
 * the list opens; one whose read fails shows the error; Compare asks for
 * two different eval runs when both pickers name one, shows a side whose
 * read failed, and says why a plugin's cases did not run on a side.
 * This agent's cases: an agent with evals is offered "This agent's cases
 * (N)" before the plugins, on by default, sent as no case source with
 * every plugin (what the default runs), and left out by naming the plugins
 * once it is cleared; an agent with no plugins but cases of its own is not
 * told its cases live in plugins and runs them alone; an agent's evals
 * that could not be read keep the usual layout; an eval run's own cases
 * show one section after the plugins, "This agent's cases". The first
 * block's command pushes a folder with `--agent`. In the Quality tab's words: an
 * eval run names its agent version as that tab does (its tag, else
 * "applied" and its day) and when it started in UTC; the case column reads
 * "Passed every try"; with runs to show, the tab opens on the newest run's
 * results, then the past runs, and folds what an eval run is and the form
 * under Run evals for an editor (Show and Hide, what was typed kept); it
 * draws neither order until the first read of the eval runs answers, and
 * an editor's first run keeps the form open with what was typed when the
 * tab turns to its result; picking a past run or starting one brings the
 * results into view, never on the layout of an agent with nothing to run.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prefersReducedMotion } from "../../internal/motion-preference.js";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunAblation, EvalRunTargetSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { Code, ConnectError } from "@connectrpc/connect";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { StigmerError } from "@stigmer/client";
import { StigmerContext, type ModelInfo } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import { EvalRunsTab } from "../EvalRunsTab";
import { agentEvalRunWith, digestOf } from "./eval-fixture.agent";
import { evalRunOf, pending } from "./eval-fixture.reasons";

/** The server's answer for an agent with no evals: NotFound with the reason that tells it from an agent not there. */
function agentHasNoEvals(): StigmerError {
  const cause = new ConnectError("the agent has no evals", Code.NotFound, undefined, [
    { desc: ErrorInfoSchema, value: { reason: "AGENT_HAS_NO_EVALS", domain: "stigmer.ai" } },
  ]);
  return new StigmerError("not-found", "the agent has no evals", Code.NotFound, { cause });
}

const download = vi.hoisted(() => ({
  files: [] as Array<{ content: string; filename: string; mimeType: string }>,
}));

// The motion preference caches at module scope, so a case drives it by mock
// rather than through matchMedia (as useRevealLine.test.tsx does).
vi.mock("../../internal/motion-preference.js", () => ({
  prefersReducedMotion: vi.fn(() => false),
}));

vi.mock("../../internal/download.js", () => ({
  downloadTextFile: (content: string, filename: string, mimeType: string) => {
    download.files.push({ content, filename, mimeType });
  },
}));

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
  download.files.length = 0;
});

function agentWith(plugins: readonly string[]) {
  return create(AgentSchema, {
    metadata: { id: "agt_1", org: "org_acme", name: "Reviewer", slug: "reviewer" },
    spec: { plugins: plugins.map((slug) => ({ org: "org_acme", slug })) },
  });
}

function client(
  evals: EvalRun[],
  opts: {
    canEdit?: boolean;
    started?: EvalRun;
    check?: "pending" | "fails";
    /** How many cases the agent's own evals hold; the agent has none when omitted. */
    ownCases?: number;
    /** The agent's applied versions, newest first, as `agent.listVersions` lists them. */
    versions?: readonly { versionHash: string; tag: string; appliedAt?: { seconds: bigint; nanos: number } }[];
  } = {},
) {
  const byId = new Map(evals.map((evalRun) => [evalRun.metadata?.id ?? "", evalRun]));
  if (opts.started) byId.set(opts.started.metadata?.id ?? "", opts.started);
  return {
    evalrun: {
      listByAgent: vi.fn(async () => ({ entries: evals, nextPageToken: "" })),
      get: vi.fn(async (id: string) => byId.get(id)),
      create: vi.fn(async () => opts.started),
      cancel: vi.fn(async (id: string) => byId.get(id)),
    },
    eval: {
      getByAgent: vi.fn(async () => {
        if (opts.ownCases === undefined) throw agentHasNoEvals();
        return create(EvalSchema, {
          metadata: { id: "evs_1", org: "org_acme" },
          spec: { agentId: "agt_1" },
          status: { caseCount: opts.ownCases },
        });
      }),
    },
    agent: {
      listVersions: vi.fn(async () => ({ entries: opts.versions ?? [], nextPageToken: "" })),
    },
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

/** The block an agent with nothing to run opens on, by its heading. */
async function firstBlock(): Promise<HTMLElement> {
  const heading = await screen.findByRole("heading", { name: "No tests for reviewer yet" });
  return heading.closest("section") as HTMLElement;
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

function wrap(mock: unknown, models: readonly ModelInfo[] = []) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <ModelRegistryContext.Provider value={{ models, isLoading: false, error: null, refetch: () => {} }}>
          <StigmerContext.Provider value={mock as never}>{children}</StigmerContext.Provider>
        </ModelRegistryContext.Provider>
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

describe("EvalRunsTab on an agent", () => {
  it("says a plugin's cases were written for the plugin, and that case filters leave such a case out", async () => {
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([])) });
    expect(await screen.findByText(/cases were written for the plugin, not for this agent/)).toBeDefined();
    expect(screen.getByText(/case filters leave such a case out/)).toBeDefined();
    expect(await screen.findByText("No eval runs yet.")).toBeDefined();
  });

  it("opens an agent with nothing to run on the ways to a first test, with no form, no error and no empty list", async () => {
    const onOpenPlugins = vi.fn();
    const onOpenConversations = vi.fn();
    const mock = client([]);
    render(
      <EvalRunsTab agent={agentWith([])} onOpenPlugins={onOpenPlugins} onOpenConversations={onOpenConversations} />,
      { wrapper: wrap(mock) },
    );
    const first = await firstBlock();
    expect(within(first).getByText(/An eval is a set of test cases/)).toBeDefined();
    const steps = within(first).getAllByRole("listitem").map((step) => step.textContent ?? "");
    expect(steps[0]).toMatch(/^1From a conversation that went wrongGive the answer a thumbs down, press Make a test case/);
    expect(steps[1]).toMatch(/^2From a plugin that carries tests/);
    expect(steps[2]).toMatch(/^3From tests you keep in git/);
    expect(within(first).getByText(
      (_, element) => element?.textContent === "stigmer push eval evals --agent reviewer",
      { selector: "code" },
    )).toBeDefined();
    expect(within(first).getByRole("link", { name: "How to write test cases" }).getAttribute("href")).toBe(
      "https://stigmer.ai/docs/guides/evals/test-with-evals",
    );
    fireEvent.click(within(first).getByRole("button", { name: "The agent's plugins" }));
    expect(onOpenPlugins).toHaveBeenCalled();
    fireEvent.click(within(first).getByRole("button", { name: "Open the agent's conversations" }));
    expect(onOpenConversations).toHaveBeenCalled();
    await permissionSettled(mock);
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
    expect(screen.queryByText("Pick this agent's cases or at least one plugin whose cases run.")).toBeNull();
    expect(screen.queryByText("No eval runs yet.")).toBeNull();
    expect(screen.queryByRole("heading", { name: "About eval runs" })).toBeNull();
  });

  it("reads each step of the first block without a link the host does not give", async () => {
    render(<EvalRunsTab agent={agentWith([])} />, { wrapper: wrap(client([])) });
    const first = await firstBlock();
    expect(within(first).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Try a plugin's cases without attaching it",
    ]);
    expect(within(first).getAllByRole("link").map((link) => link.textContent)).toEqual(["How to write test cases"]);
  });

  it("keeps the past eval runs of an agent with nothing to run now", async () => {
    const past = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "review-fires", score: 1 }] }]);
    render(<EvalRunsTab agent={agentWith([])} />, { wrapper: wrap(client([past])) });
    expect(await firstBlock()).toBeDefined();
    expect(await screen.findByRole("list", { name: "Past eval runs" })).toBeDefined();
  });

  it("lists an eval run no case of which has finished as such, never 0/0 passed", async () => {
    const running = evalRunOf(EvalRunPhase.running, [{ name: "late-invoice", tries: [pending] }], 0.12);
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([running])) });
    const past = await screen.findByRole("list", { name: "Past eval runs" });
    const line = within(past).getByRole("button").textContent ?? "";
    expect(line).toMatch(/ · Running · no case finished yet · \$0\.12$/);
    expect(line).not.toContain("0/0 passed");
  });

  it("lets an editor of an agent with nothing to run try a plugin's cases on it without attaching it", async () => {
    const started = agentEvalRunWith([], { id: "evr_9" });
    const mock = client([], { started });
    render(<EvalRunsTab agent={agentWith([])} />, { wrapper: wrap(mock) });
    const first = await firstBlock();
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
    fireEvent.click(within(first).getByRole("button", { name: "Try a plugin's cases without attaching it" }));
    expect(within(first).queryByRole("button", { name: "Try a plugin's cases without attaching it" })).toBeNull();
    const run = await screen.findByRole("button", { name: "Run evals" });
    fireEvent.change(screen.getByLabelText("Compare with a plugin"), { target: { value: "plg_refund" } });
    fireEvent.click(run);
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({ comparedPluginId: "plg_refund", cases: [], ablation: EvalRunAblation.with_without }),
    );
  });

  it("offers no compare to someone who may not edit the agent", async () => {
    const mock = client([], { canEdit: false });
    render(<EvalRunsTab agent={agentWith([])} />, { wrapper: wrap(mock) });
    const first = await firstBlock();
    expect(within(first).queryByRole("button", { name: "Try a plugin's cases without attaching it" })).toBeNull();
  });

  it("does not announce a field's problem as it is typed; only the pick message Run brings", async () => {
    const mock = client([], { ownCases: 3 });
    render(<EvalRunsTab agent={agentWith([])} />, { wrapper: wrap(mock) });
    await screen.findByRole("checkbox", { name: "This agent's cases (3)" });
    fireEvent.click(screen.getByRole("checkbox", { name: "This agent's cases (3)" }));
    fireEvent.change(screen.getByLabelText("Cost limit (USD)"), { target: { value: "-1" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps its usual layout when this agent's cases could not be read", async () => {
    const mock = client([]);
    mock.eval.getByAgent.mockRejectedValue(new Error("evals unavailable"));
    render(<EvalRunsTab agent={agentWith([])} />, { wrapper: wrap(mock) });
    await vi.waitFor(() => expect(mock.eval.getByAgent).toHaveBeenCalled());
    expect(await screen.findByRole("heading", { name: "About eval runs" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "No tests for reviewer yet" })).toBeNull();
  });

  it("offers this agent's cases before the plugins, on by default, sent as the default until one is cleared", async () => {
    const started = agentEvalRunWith([], { id: "evr_9" });
    const mock = client([], { started, ownCases: 2 });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(mock) });
    expect(await screen.findByText(/pushed with stigmer push eval --agent/)).toBeDefined();
    const own = (await screen.findByRole("checkbox", { name: "This agent's cases (2)" })) as HTMLInputElement;
    expect(own.checked).toBe(true);
    const boxes = screen.getAllByRole("checkbox").map((box) => box.closest("label")?.textContent);
    expect(boxes).toEqual(["This agent's cases (2)", "thermos"]);
    expect(mock.eval.getByAgent).toHaveBeenCalledWith(
      expect.objectContaining({ agent: expect.objectContaining({ id: "agt_1" }) }),
    );
    // Each start is sent once the last has answered and the form is free again.
    const runOnce = async (times: number): Promise<void> => {
      const run = (await screen.findByRole("button", { name: "Run evals" })) as HTMLButtonElement;
      await vi.waitFor(() => expect(run.disabled).toBe(false));
      fireEvent.click(run);
      await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalledTimes(times));
      await vi.waitFor(() => expect((screen.getByRole("checkbox", { name: "thermos" }) as HTMLInputElement).disabled).toBe(false));
    };
    await runOnce(1);
    expect(mock.evalrun.create).toHaveBeenLastCalledWith(expect.objectContaining({ cases: [] }));
    fireEvent.click(screen.getByRole("checkbox", { name: "thermos" }));
    await runOnce(2);
    expect(mock.evalrun.create).toHaveBeenLastCalledWith(expect.objectContaining({ cases: [{ agentEvals: {} }] }));
    fireEvent.click(screen.getByRole("checkbox", { name: "thermos" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "This agent's cases (2)" }));
    await runOnce(3);
    expect(mock.evalrun.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ cases: [{ plugin: { org: "org_acme", slug: "thermos" } }] }),
    );
  });

  it("runs this agent's cases alone on an agent with no plugins, never saying its cases live only in plugins", async () => {
    const started = agentEvalRunWith([], { id: "evr_9" });
    const mock = client([], { started, ownCases: 1 });
    render(<EvalRunsTab agent={agentWith([])} />, { wrapper: wrap(mock) });
    const own = await screen.findByRole("checkbox", { name: "This agent's cases (1)" });
    expect(screen.queryByRole("heading", { name: "No tests for reviewer yet" })).toBeNull();
    const run = screen.getByRole("button", { name: "Run evals" }) as HTMLButtonElement;
    fireEvent.click(own);
    // Nothing picked is said once Run is pressed, never at rest.
    expect(screen.queryByText("Pick this agent's cases or at least one plugin whose cases run.")).toBeNull();
    expect(run.disabled).toBe(false);
    fireEvent.click(run);
    expect((await screen.findByRole("alert")).textContent).toBe("Pick this agent's cases or at least one plugin whose cases run.");
    expect(mock.evalrun.create).not.toHaveBeenCalled();
    fireEvent.click(own);
    expect(screen.queryByText("Pick this agent's cases or at least one plugin whose cases run.")).toBeNull();
    fireEvent.click(run);
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(expect.objectContaining({ cases: [] }));
  });

  it("shows this agent's cases in a section of their own after the plugins", async () => {
    const withEval = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "review-fires", score: 1 }] }], {
      id: "evr_4",
      evals: [{ slug: "own", digest: digestOf("5e4444"), cases: [{ name: "refund-window", score: 0 }] }],
    });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([withEval])) });
    const section = await screen.findByRole("region", { name: "This agent's cases" });
    expect(within(section).queryByText(/5e4444/)).toBeNull();
    expect(within(section).getByRole("button", { name: "refund-window" })).toBeDefined();
    const regions = screen.getAllByRole("region").map((region) => region.getAttribute("aria-label"));
    expect(regions.indexOf("Plugin thermos")).toBeLessThan(regions.indexOf("This agent's cases"));
  });

  it("compares a plugin the agent attaches: its cases by default, the comparison switch as the ablation", async () => {
    const started = agentEvalRunWith([], { id: "evr_9" });
    const mock = client([], { started });
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    const picker = (await screen.findByLabelText("Compare with a plugin")) as HTMLSelectElement;
    expect(within(picker).getByRole("option", { name: "thermos (attached)" })).toBeDefined();
    fireEvent.change(picker, { target: { value: "plg_thermos" } });
    expect((screen.getByRole("checkbox", { name: "thermos" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "linter" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("switch", { name: "Also run each case without the plugin" }));
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: "agt_1", comparedPluginId: "plg_thermos", cases: [], ablation: EvalRunAblation.none }),
    );
  });

  it("shows an eval run that compares a plugin with WITH, W/OUT and Δ, the compared plugin marked", async () => {
    const comparing = agentEvalRunWith(
      [
        { slug: "thermos", cases: [{ name: "a", score: 1 }] },
        { slug: "refund-policy", attached: false, cases: [{ name: "b", score: 1 }] },
      ],
      { id: "evr_5", version: "feedc0de99", compared: "refund-policy" },
    );
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([comparing])) });
    expect(await screen.findByRole("heading", { name: /^Version feedc0de99 with and without refund-policy · started/ })).toBeDefined();
    const refund = screen.getByRole("region", { name: "Plugin refund-policy" });
    expect(within(refund).getByText("compared, not attached")).toBeDefined();
    expect(within(within(refund).getByRole("table")).getByText("W/OUT")).toBeDefined();
    expect(within(screen.getByRole("region", { name: "Plugin thermos" })).queryByText(/compared/)).toBeNull();
  });

  it("hides Run evals from someone who cannot edit the agent, asking can_edit on the agent", async () => {
    const mock = client([], { canEdit: false });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(mock) });
    await permissionSettled(mock);
    expect(mock.grant.checkMyPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: expect.objectContaining({ kind: "agent", id: "agt_1" }),
        relation: "can_edit",
      }),
    );
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
  });

  it.each(["pending", "fails"] as const)(
    "shows neither Run evals nor Cancel while the can_edit check %s",
    async (check) => {
      const running = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a" }] }], {
        phase: EvalRunPhase.running,
      });
      const mock = client([running], { check });
      render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(mock) });
      expect(await screen.findByRole("table")).toBeDefined();
      if (check === "fails") {
        await permissionSettled(mock);
      } else {
        await vi.waitFor(() => expect(mock.grant.checkMyPermission).toHaveBeenCalled());
      }
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
    },
  );

  it("starts an eval of every plugin, unnamed, with the allowed tools, and opens it", async () => {
    const started = agentEvalRunWith([{ slug: "thermos", cases: [] }], { id: "evr_9", version: "0badcafe11" });
    const mock = client([], { started });
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    const runAs = await screen.findByRole("switch", { name: /Run the agent as it runs/ });
    expect(runAs.getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getByLabelText("Allowed tools"), { target: { value: "Skill\nAgent" } });
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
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
    expect(await screen.findByRole("heading", { name: /^Version 0badcafe11 · started/ })).toBeDefined();
  });

  it("sends the plugins left picked, and refuses a tool name the API refuses", async () => {
    const started = agentEvalRunWith([], { id: "evr_9" });
    const mock = client([], { started });
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    fireEvent.click(await screen.findByRole("checkbox", { name: "thermos" }));
    fireEvent.change(screen.getByLabelText("Allowed tools"), { target: { value: "skill" } });
    expect(screen.getByText(/'skill' is not a tool name/)).toBeDefined();
    const run = screen.getByRole("button", { name: "Run evals" }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Allowed tools"), { target: { value: "" } });
    fireEvent.click(run);
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    expect(mock.evalrun.create).toHaveBeenCalledWith(expect.objectContaining({ cases: [{ plugin: { org: "org_acme", slug: "linter" } }] }));
  });

  it("lists past evals by agent version and score, and shows an eval plugin by plugin with each try a link to its run", async () => {
    const onNavigateToRun = vi.fn();
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} onNavigateToRun={onNavigateToRun} />, {
      wrapper: wrap(client([TWO_PLUGINS])),
    });
    const list = await screen.findByRole("list", { name: "Past eval runs" });
    expect(within(list).getByRole("button").textContent).toMatch(/^Version feedc0de99 · started 2026-10-10 05:40 UTC · Completed · score 0\.75 · 1\/2 passed · \$1\.50$/);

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

  it("downloads the eval run's result document", async () => {
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, {
      wrapper: wrap(client([TWO_PLUGINS])),
    });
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
    const running = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a" }] }], {
      phase: EvalRunPhase.running,
    });
    const mock = client([running]);
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(mock) });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(mock.evalrun.cancel).toHaveBeenCalledWith("evr_1"));
  });

  it("offers no Cancel to someone who cannot edit the agent", async () => {
    const running = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a" }] }], {
      phase: EvalRunPhase.running,
    });
    const mock = client([running], { canEdit: false });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(mock) });
    expect(await screen.findByRole("table")).toBeDefined();
    await permissionSettled(mock);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("compares two evals labelled with both agent versions, saying in words that a plugin's version differs, and marking a changed case", async () => {
    const older = agentEvalRunWith(
      [
        { slug: "thermos", digest: digestOf("aaaa"), cases: [{ name: "steady", score: 1 }, { name: "better", score: 0 }] },
        { slug: "linter", digest: digestOf("cccc"), cases: [{ name: "lint", score: 1 }] },
      ],
      { id: "evr_1", version: "11111111ffff" },
    );
    const newer = agentEvalRunWith(
      [
        { slug: "thermos", digest: digestOf("bbbb"), cases: [{ name: "steady", score: 1 }, { name: "better", score: 1 }] },
        { slug: "linter", digest: digestOf("cccc"), cases: [{ name: "lint", score: 1 }] },
      ],
      { id: "evr_2", version: "22222222ffff" },
    );
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, {
      wrapper: wrap(client([newer, older]), [SONNET]),
    });
    const thermos = await screen.findByRole("region", { name: "Compare plugin thermos" });
    expect(thermos.getAttribute("data-digest-changed")).toBe("true");
    // In words and in the foreground colour, never a hash or a warning.
    const moved = within(thermos).getByText("After ran another version of the plugin");
    expect(moved.className).toContain("stg:text-foreground");
    expect(moved.className).not.toContain("stg:text-status-degraded");
    expect(within(thermos).queryByText(/aaaa00000000|bbbb00000000/)).toBeNull();
    // The model by the registry's name, never the target's key.
    expect(within(thermos).getAllByRole("cell", { name: "Claude Sonnet 4.6" }).length).toBeGreaterThan(0);
    expect(within(thermos).queryByText("stigmer/claude-sonnet-4-6")).toBeNull();
    expect(within(thermos).getByRole("columnheader", { name: "Before (version 11111111ffff)" })).toBeDefined();
    expect(within(thermos).getByRole("columnheader", { name: "After (version 22222222ffff)" })).toBeDefined();
    expect(within(thermos).getByRole("row", { name: /better/ }).getAttribute("data-changed")).toBe("true");
    expect(within(thermos).getByRole("row", { name: /steady/ }).getAttribute("data-changed")).toBeNull();

    const linter = screen.getByRole("region", { name: "Compare plugin linter" });
    expect(linter.getAttribute("data-digest-changed")).toBeNull();
    expect(within(linter).queryByText(/version of the plugin/)).toBeNull();
  });

  it("names Compare's columns by when each run started when both ran one agent version, and tells a case a run lacked from one it held but did not run", async () => {
    const target = create(EvalRunTargetSchema, {});
    const older = agentEvalRunWith(
      [{ slug: "thermos", digest: digestOf("bbbb"), cases: [{ name: "steady", score: 1 }, { name: "skipped", score: 1 }] }],
      { id: "evr_1", version: "22222222ffff", caseTargets: [target] },
    );
    // The older run held "skipped" and did not run it.
    older.status!.plugins[0]!.cases[1]!.notRunReason = "not selected";
    const newer = agentEvalRunWith(
      [
        {
          slug: "thermos",
          digest: digestOf("aaaa"),
          cases: [{ name: "steady", score: 1 }, { name: "skipped", score: 1 }, { name: "fresh", score: 1 }],
        },
      ],
      { id: "evr_2", version: "22222222ffff", caseTargets: [target] },
    );
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([newer, older])) });
    const thermos = await screen.findByRole("region", { name: "Compare plugin thermos" });
    // The fixture starts both runs in one minute, so the second tells them apart.
    expect(within(thermos).getByRole("columnheader", { name: "Before (run of 2026-10-10 05:40:01 UTC)" })).toBeDefined();
    expect(within(thermos).getByRole("columnheader", { name: "After (run of 2026-10-10 05:40:02 UTC)" })).toBeDefined();
    expect(within(thermos).getByText("After ran another version of the plugin")).toBeDefined();
    const fresh = within(thermos).getByRole("row", { name: /fresh/ });
    expect(within(fresh).getByText("Not in this run")).toBeDefined();
    const skipped = within(thermos).getByRole("row", { name: /skipped/ });
    expect(within(skipped).getByText("Not run")).toBeDefined();
    expect(within(skipped).queryByText("Not in this run")).toBeNull();
    // The platform's default model when the target names none, never "stigmer/default".
    expect(within(fresh).getByText("the platform\u2019s default model")).toBeDefined();
    expect(within(thermos).queryByText("stigmer/default")).toBeNull();
  });

  it("names one model on two harnesses apart, and each harness's default by that harness, in the results and Compare", async () => {
    const opus = (harness: Harness) => create(EvalRunTargetSchema, { harness, modelName: "claude-opus-4.8" });
    const targets = [
      opus(Harness.STIGMER),
      opus(Harness.CLAUDE),
      create(EvalRunTargetSchema, {}),
      create(EvalRunTargetSchema, { harness: Harness.CLAUDE }),
    ];
    const run = (id: string) =>
      agentEvalRunWith([{ slug: "thermos", cases: [{ name: "steady", score: 1 }] }], { id, targets });
    const models: ModelInfo[] = (["stigmer", "claude"] as const).map((harness) => ({
      ...SONNET,
      modelId: "claude-opus-4.8",
      displayName: "Claude Opus 4.8",
      harness,
    }));
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([run("evr_2"), run("evr_1")]), models) });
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

    const compare = screen.getByRole("region", { name: "Compare plugin thermos" });
    const modelCells = within(compare)
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    expect(modelCells).toEqual([
      "Claude Opus 4.8 on Stigmer",
      "Claude Opus 4.8 on Claude Agent",
      "the platform\u2019s default model",
      "Claude Agent\u2019s default model",
    ]);
  });

  it("sends every plugin once a cleared one is picked again, and the case filters and tries at once as typed", async () => {
    const started = agentEvalRunWith([], { id: "evr_9" });
    const mock = client([], { started });
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    const thermos = await screen.findByRole("checkbox", { name: "thermos" });
    fireEvent.click(thermos);
    expect((thermos as HTMLInputElement).checked).toBe(false);
    fireEvent.click(thermos);
    expect((thermos as HTMLInputElement).checked).toBe(true);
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

  it("opens a past eval picked from the list", async () => {
    const newer = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], {
      id: "evr_2",
      version: "22222222ffff",
    });
    const older = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 0 }] }], {
      id: "evr_1",
      version: "11111111ffff",
    });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([newer, older])) });
    expect(await screen.findByRole("heading", { name: /^Version 22222222ffff · started/ })).toBeDefined();
    const list = screen.getByRole("list", { name: "Past eval runs" });
    const [first, second] = within(list).getAllByRole("button");
    expect(first?.getAttribute("aria-current")).toBe("true");
    fireEvent.click(second!);
    expect(await screen.findByRole("heading", { name: /^Version 11111111ffff · started/ })).toBeDefined();
    expect(screen.queryByRole("heading", { name: /^Version 22222222ffff · started/ })).toBeNull();
    expect(second?.getAttribute("aria-current")).toBe("true");
    expect(first?.getAttribute("aria-current")).toBeNull();
  });

  it("shows the error when the eval cannot be read", async () => {
    const mock = client([TWO_PLUGINS]);
    mock.evalrun.get.mockRejectedValue(new Error("the server is unavailable"));
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    expect(await screen.findByText(/the server is unavailable/)).toBeDefined();
    expect(screen.queryByRole("region", { name: "Plugin thermos" })).toBeNull();
    expect(screen.queryByText("Loading the eval run…")).toBeNull();
  });

  it("asks for two different evals when both compare pickers name one", async () => {
    const newer = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], { id: "evr_2" });
    const older = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 0 }] }], { id: "evr_1" });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([newer, older])) });
    expect(await screen.findByRole("region", { name: "Compare plugin thermos" })).toBeDefined();
    expect(screen.queryByText("Pick two different eval runs.")).toBeNull();
    fireEvent.change(screen.getByLabelText("After"), { target: { value: "evr_1" } });
    expect(screen.getByText("Pick two different eval runs.")).toBeDefined();
    expect(screen.queryByRole("region", { name: "Compare plugin thermos" })).toBeNull();
  });

  it("shows a compare side whose read failed, never loading forever", async () => {
    const newer = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], { id: "evr_2" });
    const older = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 0 }] }], { id: "evr_1" });
    const mock = client([newer, older]);
    mock.evalrun.get.mockImplementation(async (id: string) => {
      if (id === "evr_1") throw new Error("the server is unavailable");
      return newer;
    });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(mock) });
    expect(await screen.findByText("Couldn't load the Before eval run.")).toBeDefined();
    expect(screen.queryByText("Couldn't load the After eval run.")).toBeNull();
    expect(screen.queryByText("Loading the comparison…")).toBeNull();
  });

  it("says in the comparison why a plugin's cases did not run on a side", async () => {
    const newer = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], { id: "evr_2" });
    const older = agentEvalRunWith([{ slug: "thermos", notRun: "not selected" }], { id: "evr_1" });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([newer, older])) });
    const thermos = await screen.findByRole("region", { name: "Compare plugin thermos" });
    expect(within(thermos).getByText("Not run in Before: not selected")).toBeDefined();
    expect(within(thermos).queryByText(/Not run in After/)).toBeNull();
    expect(within(thermos).getByRole("row", { name: /^a/ }).getAttribute("data-changed")).toBe("true");
  });
});

describe("EvalRunsTab on an agent, in the Quality tab's words", () => {
  const APPLIED = { seconds: BigInt(Date.UTC(2026, 11, 9, 21, 58) / 1000), nanos: 0 };

  it("names the eval run's version as the Quality tab does, and when it started in UTC", async () => {
    const mock = client([TWO_PLUGINS], { versions: [{ versionHash: "feedc0de99", tag: "", appliedAt: APPLIED }] });
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    expect(
      await screen.findByRole("heading", { name: "Version applied 2026-12-09 · started 2026-10-10 05:40 UTC" }),
    ).toBeDefined();
    const list = screen.getByRole("list", { name: "Past eval runs" });
    expect(within(list).getByRole("button").textContent).toMatch(
      /^Version applied 2026-12-09 · started 2026-10-10 05:40 UTC · Completed/,
    );
    expect(mock.agent.listVersions).toHaveBeenCalledWith(expect.objectContaining({ org: "org_acme", slug: "reviewer" }));
  });

  it("names a tagged version by its tag", async () => {
    const mock = client([TWO_PLUGINS], { versions: [{ versionHash: "feedc0de99", tag: "v3" }] });
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    expect(await screen.findByRole("heading", { name: "Version v3 · started 2026-10-10 05:40 UTC" })).toBeDefined();
  });

  it("heads the column of whether every try passed in words", async () => {
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(client([TWO_PLUGINS])) });
    const thermos = await screen.findByRole("region", { name: "Plugin thermos" });
    const table = within(thermos).getByRole("table");
    expect(within(table).getByRole("columnheader", { name: /^Passed every try/ }).textContent).toBe("Passed every try");
    expect(within(table).queryByText("PASS^k")).toBeNull();
  });

  it("opens on the newest run's results, then the past runs, the form folded under Run evals for an editor", async () => {
    const mock = client([TWO_PLUGINS]);
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    const results = await screen.findByRole("heading", { name: /^Version feedc0de99 · started/ });
    await permissionSettled(mock);
    const past = screen.getByRole("heading", { name: /^Past eval runs/ });
    const runEvals = await screen.findByRole("heading", { name: "Run evals" });
    const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(results, past)).toBe(true);
    expect(follows(past, runEvals)).toBe(true);
    // Folded: neither the form nor what an eval run is shows until asked.
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
    expect(screen.getByText(/cases were written for the plugin, not for this agent/).closest("[hidden]")).not.toBeNull();
    const show = screen.getByRole("button", { name: "Show Run evals" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(show);
    expect(screen.getByRole("button", { name: "Hide Run evals" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/cases were written for the plugin, not for this agent/).closest("[hidden]")).toBeNull();
    expect(screen.getByRole("button", { name: "Run evals" })).toBeDefined();
  });

  it("shows a viewer what an eval run is under the past runs, with no form", async () => {
    const mock = client([TWO_PLUGINS], { canEdit: false });
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    const results = await screen.findByRole("heading", { name: /^Version feedc0de99 · started/ });
    await permissionSettled(mock);
    const about = screen.getByRole("heading", { name: "About eval runs" });
    expect((results.compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(screen.queryByRole("heading", { name: "Run evals" })).toBeNull();
  });

  it("hides the form again with Hide, keeping what was typed", async () => {
    const mock = client([TWO_PLUGINS]);
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    await permissionSettled(mock);
    fireEvent.click(await screen.findByRole("button", { name: "Show Run evals" }));
    fireEvent.change(screen.getByLabelText("Allowed tools"), { target: { value: "Skill" } });
    const hide = screen.getByRole("button", { name: "Hide Run evals" });
    fireEvent.click(hide);
    expect(screen.getByRole("button", { name: "Show Run evals" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Run evals" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show Run evals" }));
    expect((screen.getByLabelText("Allowed tools") as HTMLTextAreaElement).value).toBe("Skill");
  });

  it("heads a compared eval run the server has not stamped as the current version", async () => {
    const newer = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], { id: "evr_2", version: "22222222ffff" });
    const unstamped = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 0 }] }], { id: "evr_1", version: "" });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([newer, unstamped])) });
    const thermos = await screen.findByRole("region", { name: "Compare plugin thermos" });
    expect(within(thermos).getByRole("columnheader", { name: "Before (version current)" })).toBeDefined();
    expect(within(thermos).getByRole("columnheader", { name: "After (version 22222222ffff)" })).toBeDefined();
  });

  it("draws neither order until the first read of the eval runs answers", async () => {
    const mock = client([]);
    mock.evalrun.listByAgent.mockImplementation(() => new Promise<never>(() => undefined));
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(mock) });
    await permissionSettled(mock);
    expect(screen.getByText("Loading eval runs…")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "About eval runs" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Run evals" })).toBeNull();
  });

  it("keeps an editor's form open, with what was typed, when the first run turns the tab to its result", async () => {
    const started = agentEvalRunWith([{ slug: "thermos", cases: [] }], { id: "evr_9", version: "0badcafe11" });
    const mock = client([], { started });
    mock.evalrun.listByAgent.mockImplementation(async () => ({
      entries: mock.evalrun.create.mock.calls.length > 0 ? [started] : [],
      nextPageToken: "",
    }));
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(mock) });
    const tools = (await screen.findByLabelText("Allowed tools")) as HTMLTextAreaElement;
    fireEvent.change(tools, { target: { value: "Skill" } });
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    const results = await screen.findByRole("heading", { name: /^Version 0badcafe11 · started/ });
    const past = await screen.findByRole("heading", { name: /^Past eval runs/ });
    expect((results.compareDocumentPosition(past) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(screen.getByRole("button", { name: "Hide Run evals" }).getAttribute("aria-expanded")).toBe("true");
    expect((screen.getByLabelText("Allowed tools") as HTMLTextAreaElement).value).toBe("Skill");
  });
});

describe("EvalRunsTab on an agent: the results brought into view", () => {
  const scrollIntoView = vi.fn();
  const had = Object.prototype.hasOwnProperty.call(Element.prototype, "scrollIntoView");
  const before = Element.prototype.scrollIntoView;
  beforeAll(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
  });
  afterAll(() => {
    if (had) Element.prototype.scrollIntoView = before;
    else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("brings the results into view when a past eval run is picked", async () => {
    const newer = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], { id: "evr_2", version: "22222222ffff" });
    const older = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 0 }] }], { id: "evr_1", version: "11111111ffff" });
    render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([newer, older])) });
    const list = await screen.findByRole("list", { name: "Past eval runs" });
    expect(scrollIntoView).not.toHaveBeenCalled();
    fireEvent.click(within(list).getAllByRole("button")[1]!);
    await screen.findByRole("heading", { name: /^Version 11111111ffff · started/ });
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "smooth" });
  });

  it("jumps the results into view, with no smooth scroll, for a person who asks for reduced motion", async () => {
    vi.mocked(prefersReducedMotion).mockReturnValue(true);
    try {
      const newer = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 1 }] }], { id: "evr_2", version: "22222222ffff" });
      const older = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "a", score: 0 }] }], { id: "evr_1", version: "11111111ffff" });
      render(<EvalRunsTab agent={agentWith(["thermos"])} />, { wrapper: wrap(client([newer, older])) });
      const list = await screen.findByRole("list", { name: "Past eval runs" });
      fireEvent.click(within(list).getAllByRole("button")[1]!);
      await screen.findByRole("heading", { name: /^Version 11111111ffff · started/ });
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "auto" });
    } finally {
      vi.mocked(prefersReducedMotion).mockReturnValue(false);
    }
  });

  it("brings the results into view when an editor starts an eval run under them", async () => {
    const started = agentEvalRunWith([{ slug: "thermos", cases: [] }], { id: "evr_9", version: "0badcafe11" });
    const mock = client([TWO_PLUGINS], { started });
    render(<EvalRunsTab agent={agentWith(["thermos", "linter"])} />, { wrapper: wrap(mock) });
    await permissionSettled(mock);
    fireEvent.click(await screen.findByRole("button", { name: "Show Run evals" }));
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await screen.findByRole("heading", { name: /^Version 0badcafe11 · started/ });
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("scrolls nothing when an agent with nothing to run starts a comparison", async () => {
    const started = agentEvalRunWith([], { id: "evr_9" });
    const mock = client([], { started });
    render(<EvalRunsTab agent={agentWith([])} />, { wrapper: wrap(mock) });
    const first = await firstBlock();
    fireEvent.click(within(first).getByRole("button", { name: "Try a plugin's cases without attaching it" }));
    fireEvent.change(await screen.findByLabelText("Compare with a plugin"), { target: { value: "plg_refund" } });
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await vi.waitFor(() => expect(mock.evalrun.create).toHaveBeenCalled());
    await screen.findByRole("heading", { name: /^Version .* · started/ });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
