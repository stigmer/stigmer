/**
 * Pins the agent detail view's `initialEvalRunId`: the eval run a link
 * names (a conversation's case, "See the run") opens in Quality's Runs,
 * not the agent's newest, whether the link names the Quality tab or the
 * Evals tab's old id; and a link that names another eval run while the
 * view is already drawn moves Runs to it, as a client-side arrival does
 * once the address holds its `evalRun`; a link that names the Evals tab's
 * old id once the view is drawn moves Quality to Cases, and one back to
 * Quality's own id leaves it where it is.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { Code } from "@connectrpc/connect";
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

const NEWEST = agentEvalRunWith([], { id: "evr_newest", version: "ffffffffffffffff" });
const LINKED = agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 1 }] }], { id: "evr_linked", version: "1111111111111111" });
const LATER = agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 0 }] }], { id: "evr_later", version: "2222222222222222" });

function wrapper() {
  const agent = samples.agent({ name: "Support Bot", org: ACME_ID });
  const byId = new Map([NEWEST, LINKED, LATER].map((run) => [run.metadata?.id ?? "", run]));
  return orgWrapper(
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
      scoringrule: {
        getByAgent: vi.fn(async () => {
          throw new StigmerError("not-found", "no scoring rule", Code.NotFound);
        }),
      },
      evalrun: {
        listByAgent: vi.fn(async () => ({ entries: [NEWEST, LINKED, LATER], nextPageToken: "" })),
        get: vi.fn(async (id: string) => byId.get(id) ?? NEWEST),
      },
      eval: {
        getByAgent: vi.fn(async () => {
          throw agentHasNoEvals();
        }),
      },
      plugin: { getByReference: vi.fn(async () => undefined) },
      platform: { getServerInfo: vi.fn(async () => ({ singleOrg: false })) },
      identityAccount: { whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })) },
      grant: { checkMyPermission: vi.fn(async () => ({ isAuthorized: false })) },
    },
    undefined,
    true,
  );
}

/** The eval run open in Runs' pop-up: its line under the title names its version. */
async function openRun(): Promise<string> {
  const dialog = await screen.findByRole("dialog", { name: /^Eval run of / });
  let text = "";
  await waitFor(() => {
    text = dialog.textContent ?? "";
    expect(text).toMatch(/ \u00b7 [0-9a-f]{8,} \u00b7 /);
  });
  return text;
}

describe("AgentDetailView's initialEvalRunId", () => {
  it("opens Quality's Runs on the eval run a link names, and follows a link that names another", async () => {
    const Wrapper = wrapper();
    const view = (id: string) => (
      <Wrapper>
        <AgentDetailView org="acme" slug="support-bot" activeTab="quality" onTabChange={() => undefined} initialEvalRunId={id} />
      </Wrapper>
    );
    const { rerender } = render(view("evr_linked"));
    const rooms = await screen.findByRole("navigation", { name: "Quality" });
    expect(within(rooms).getByRole("button", { name: /^Runs/ }).getAttribute("aria-current")).toBe("page");
    expect(await openRun()).toContain("11111111");

    rerender(view("evr_later"));
    await waitFor(async () => expect(await openRun()).toContain("22222222"));
  });

  it("lands the Evals tab's old link on Quality, at Runs with its eval run open", async () => {
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <AgentDetailView org="acme" slug="support-bot" activeTab="evals" onTabChange={() => undefined} initialEvalRunId="evr_linked" />
      </Wrapper>,
    );
    expect((await screen.findByRole("tab", { name: /Quality/ })).getAttribute("aria-selected")).toBe("true");
    expect(await openRun()).toContain("11111111");
  });

  it("lands an old link arriving a render late, naming the Evals tab and an eval run at once, at Runs with that run open", async () => {
    const Wrapper = wrapper();
    const view = (tab: string, id?: string) => (
      <Wrapper>
        <AgentDetailView
          org="acme"
          slug="support-bot"
          activeTab={tab}
          onTabChange={() => undefined}
          {...(id !== undefined ? { initialEvalRunId: id } : {})}
        />
      </Wrapper>
    );
    const { rerender } = render(view("quality"));
    const rooms = await screen.findByRole("navigation", { name: "Quality" });
    await waitFor(() => expect(within(rooms).getByRole("button", { name: /^Overview/ }).getAttribute("aria-current")).toBe("page"));

    rerender(view("evals", "evr_linked"));
    await waitFor(() => expect(within(rooms).getByRole("button", { name: /^Runs/ }).getAttribute("aria-current")).toBe("page"));
    expect(await openRun()).toContain("11111111");
  });

  it("moves Quality to Cases when a later link names the Evals tab's old id, and leaves it there for Quality's own", async () => {
    const Wrapper = wrapper();
    const view = (tab: string) => (
      <Wrapper>
        <AgentDetailView org="acme" slug="support-bot" activeTab={tab} onTabChange={() => undefined} />
      </Wrapper>
    );
    const room = async (name: RegExp) =>
      within(await screen.findByRole("navigation", { name: "Quality" })).getByRole("button", { name }).getAttribute("aria-current");
    const { rerender } = render(view("quality"));
    await waitFor(async () => expect(await room(/^Overview/)).toBe("page"));

    rerender(view("evals"));
    await waitFor(async () => expect(await room(/^Cases/)).toBe("page"));

    rerender(view("quality"));
    await waitFor(async () => expect(await room(/^Cases/)).toBe("page"));
  });
});
