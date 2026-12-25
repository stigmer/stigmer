/**
 * Pins where an agent's evals live on its page: no Evals tab, the tabs
 * Overview, Channels, Quality, Versions; Quality's Cases lists the cases
 * an attached plugin brings, read through `plugin.getByReference`; its
 * Runs lists the agent's eval runs through `evalrun.listByAgent`, a run
 * opens in a pop-up and a try opens its run through the host's
 * `onNavigateToRun`; and the Evals tab's old id (`?tab=evals`) lands on
 * Quality at its Cases.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { StigmerError } from "@stigmer/client";
import { samples } from "@stigmer/react-core/test";
import { AgentDetailView } from "../AgentDetailView";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";
import { agentEvalRunWith } from "../../eval-run/__tests__/eval-fixture.agent";
import { agentHasNoEvals } from "../../eval/__tests__/no-evals";

vi.mock("../../models/ModelSelector.js", () => ({
  ModelSelector: () => <span>model picker</span>,
}));

afterEach(cleanup);
beforeEach(() => localStorage.clear());
beforeAll(() => {
  // Base UI's positioners observe their anchors; happy-dom lacks ResizeObserver.
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

function renderView(
  plugins: readonly string[],
  onNavigateToRun = vi.fn(),
  editable = false,
  tab: { readonly defaultTab?: string } = {},
) {
  const agent = samples.agent({ name: "Reviewer", org: ACME_ID });
  agent.spec = { ...agent.spec!, plugins: plugins.map((slug) => ({ org: ACME_ID, slug })) } as typeof agent.spec;
  const latest = agentEvalRunWith([{ slug: "thermos", cases: [{ name: "review-fires", score: 1 }] }]);
  const listByAgent = vi.fn(async () => ({ entries: [latest], nextPageToken: "" }));
  const pluginRecord = create(PluginSchema, {
    metadata: { id: "plg_1", org: ACME_ID, slug: "thermos" },
    status: { evals: { caseCount: 1, cases: [{ caseName: "review-fires", path: "evals/review-fires" }] } },
  });
  render(<AgentDetailView org="acme" slug="reviewer" onNavigateToRun={onNavigateToRun} editable={editable} {...tab} />, {
    wrapper: orgWrapper(
      {
        agent: {
          getByReference: vi.fn(async () => agent),
          update: vi.fn(),
          listVersions: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
        },
        score: {
          getAgentQualityReport: vi.fn(async () => ({})),
          listFlaggedByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
        },
        evalrun: { listByAgent, get: vi.fn(async () => latest) },
        eval: {
          getByAgent: vi.fn(async () => {
            throw agentHasNoEvals();
          }),
        },
        scoringrule: {
          getByAgent: vi.fn(async () => {
            throw new StigmerError("not-found", "no scoring rule", Code.NotFound);
          }),
        },
        plugin: { getByReference: vi.fn(async () => pluginRecord) },
        platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
        grant: { checkMyPermission: vi.fn(async (input: { relation: string }) => ({ isAuthorized: input.relation === "can_edit" })) },
      },
      undefined,
      true,
    ),
  });
  return { agent, listByAgent, onNavigateToRun };
}

describe("an agent's evals, in Quality", () => {
  it("draws no Evals tab: Quality holds the evals, between Channels and Versions", async () => {
    renderView(["thermos"]);
    const tabs = (await screen.findAllByRole("tab")).map((tab) => tab.textContent);
    expect(tabs).not.toContain("Evals");
    expect(tabs.indexOf("Versions")).toBe(tabs.indexOf("Quality") + 1);
  });

  it("lists a plugin's cases under Cases, and opens an eval run under Runs, each try opening its run", async () => {
    const { agent, listByAgent, onNavigateToRun } = renderView(["thermos"]);
    fireEvent.click(await screen.findByRole("tab", { name: "Quality" }));
    const rooms = await screen.findByRole("navigation", { name: "Quality" });
    fireEvent.click(within(rooms).getByRole("button", { name: /^Cases/ }));
    const theirs = await screen.findByRole("region", { name: "Came with its plugins" });
    expect(within(theirs).getByRole("button", { name: /Review fires/ })).toBeTruthy();
    expect(within(theirs).getByText("Came with the plugin thermos")).toBeTruthy();

    fireEvent.click(within(rooms).getByRole("button", { name: /^Runs/ }));
    expect(listByAgent).toHaveBeenCalledWith(expect.objectContaining({ agentId: agent.metadata!.id }));
    fireEvent.click(await screen.findByRole("button", { name: /^1 case from thermos/ }));
    const dialog = await screen.findByRole("dialog", { name: /^Eval run of / });
    const cases = await within(dialog).findByRole("list", { name: "Its cases" });
    fireEvent.click(within(cases).getByRole("button", { name: "Review fires" }));
    const tries = within(cases).getByRole("list", { name: "Review fires, its tries" });
    expect(within(tries).getAllByRole("listitem")[0]?.textContent).toMatch(/^Try 1: (passed|failed)\./);
    fireEvent.click(within(tries).getByRole("button", { name: "Open try 1" }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_thermos_review-fires_1");
  });

  it("lands the Evals tab's old id on Quality at its Cases", async () => {
    renderView(["thermos"], vi.fn(), false, { defaultTab: "evals" });
    expect((await screen.findByRole("tab", { name: "Quality" })).getAttribute("aria-selected")).toBe("true");
    const rooms = await screen.findByRole("navigation", { name: "Quality" });
    expect(within(rooms).getByRole("button", { name: /^Cases/ }).getAttribute("aria-current")).toBe("page");
  });
});
