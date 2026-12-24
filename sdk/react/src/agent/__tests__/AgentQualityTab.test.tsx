/**
 * Pins `AgentQualityTab`, the public part, as the rooms frame it became:
 * its rooms menu is a navigation landmark named "Quality" opening on the
 * Overview; a host that gives `place` holds where it is open, hearing each
 * move through `onPlaceChange`; `initialEvalRunId` opens it at Runs with
 * that eval run's results in a pop-up, and `onOpenEval` hears an eval run
 * opened there. What each room draws is pinned by its own tests in
 * `../quality/__tests__/` (the whole tab as a person meets it by
 * `QualityRooms.test.tsx`), the report by
 * `score/__tests__/AgentQualityReportView.test.tsx`.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";
import { emptyReport } from "../../score/__tests__/quality-fixture";
import { agentEvalRunWith } from "../../eval-run/__tests__/eval-fixture.agent";
import { AgentQualityTab } from "../AgentQualityTab";

vi.mock("../../models/ModelSelector.js", () => ({
  ModelSelector: () => <span>model picker</span>,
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
    const dialog = await screen.findByRole("dialog", { name: "Eval run" });
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Eval run" })).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: /All 1 case/ }));
    await vi.waitFor(() => expect(onOpenEval).toHaveBeenCalledWith("evr_7"));
  });
});
