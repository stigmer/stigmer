/**
 * Pins the web agent page's own actions. Start session tries the agent in
 * the console's side panel beside its page, open while the person stays on
 * the agent's page; nothing leaves the page. Delete is the view's own now (its confirm, the
 * act and the refusal, pinned in @stigmer/react-sdk), and where the page
 * goes after it is pinned in `agents/__tests__/AgentDetailPage.test.tsx`;
 * this file pins only the page's wiring. A listed subagent opens the agents
 * detail for its org and slug, and an eval try's run, from Quality's Runs,
 * opens through run navigation. Start session and the copies declare no
 * relation (CON-01; the view's own Edit YAML and Delete declare theirs,
 * pinned in @stigmer/react-sdk).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render } from "@testing-library/react";

interface Action {
  id: string;
  requires?: string;
  onAction: () => void | Promise<void>;
}

interface ResourceRef {
  org: string;
  slug: string;
}

const page = vi.hoisted(() => ({
  primary: [] as Action[],
  actions: [] as Action[][],
  pushed: [] as string[],
  agentClicks: [] as ((ref: ResourceRef) => void)[],
  runOpeners: [] as ((runId: string) => void)[],
  openedRuns: [] as string[],
  details: [] as string[][],
  tried: [] as [ResourceRef, { scope: string }][],
}));

vi.mock("@stigmer/react-sdk", () => {
  const none = () => null;
  return {
    ConfirmDialog: none,
    EditResourceYamlDialog: none,
    ChannelsPanel: none,
    // The journey's routes, which the agent page hands its Make it yours tab.
    useOrgSlugForId: () => (id: string) => id,
    AgentDetailView: (props: {
      primaryAction: Action;
      actions: Action[];
      onAgentClick: (ref: ResourceRef) => void;
      onNavigateToRun: (runId: string) => void;
    }) => {
      page.primary.push(props.primaryAction);
      page.actions.push(props.actions);
      page.agentClicks.push(props.onAgentClick);
      page.runOpeners.push(props.onNavigateToRun);
      return null;
    },
    useAgent: () => ({ agent: null, refetch: () => undefined }),
    useCopyResource: () => ({
      copyId: () => undefined,
      copyQualifiedSlug: () => undefined,
    }),
    useExportResource: () => ({
      copyYaml: () => undefined,
      copyJson: () => undefined,
      downloadYaml: () => undefined,
    }),
    useBreadcrumbOverride: () => ({ setLabel: () => undefined }),
  };
});

vi.mock("@stigmer/react-sdk/console", () => ({
  useConsoleSidePanel: () => ({
    tryAgent: (agent: ResourceRef, options: { scope: string }) => {
      page.tried.push([agent, options]);
    },
    close: () => undefined,
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: (url: string) => {
      page.pushed.push(url);
    },
  }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("@/domain/library/library-navigation", () => ({
  useLibraryNavigation: () => ({
    navigateToDetail: (kind: string, org: string, slug: string) => {
      page.details.push([kind, org, slug]);
    },
  }),
  useRouteDetailYieldsToOverlay: () => false,
}));

vi.mock("@/domain/runs/run-navigation", () => ({
  useRunNavigation: () => ({
    navigateToRun: (id: string) => {
      page.openedRuns.push(id);
    },
  }),
}));

vi.mock("@/config/env", () => ({
  getAppBaseUrl: () => "https://console.test",
}));

import { AgentDetailPageInner } from "../agents/AgentDetailPage";

beforeEach(() => {
  page.primary.length = 0;
  page.actions.length = 0;
  page.pushed.length = 0;
  page.agentClicks.length = 0;
  page.runOpeners.length = 0;
  page.openedRuns.length = 0;
  page.details.length = 0;
  page.tried.length = 0;
});

describe("web AgentDetailPage actions", () => {
  it("tries the agent in the side panel beside its page, which stays", () => {
    render(<AgentDetailPageInner org="acme" slug="helper" />);

    act(() => {
      void page.primary.at(-1)?.onAction();
    });

    expect(page.tried).toEqual([[{ org: "acme", slug: "helper" }, { scope: "/library/agents/acme/helper" }]]);
    expect(page.pushed).toEqual([]);
  });
});

describe("web AgentDetailPage: who is offered each act", () => {
  it("CON-01 declares nothing on Start session or the copies, and leaves Delete to the view", () => {
    render(<AgentDetailPageInner org="acme" slug="helper" />);

    const declared = Object.fromEntries((page.actions.at(-1) ?? []).map((a) => [a.id, a.requires ?? null]));
    expect(declared).toEqual({ "copy-id": null, "copy-slug": null });
    expect(page.primary.at(-1)?.requires).toBeUndefined();
  });
});

describe("web AgentDetailPage subagents", () => {
  it("opens a listed subagent's agents detail by its org and slug", () => {
    render(<AgentDetailPageInner org="acme" slug="helper" />);

    act(() => page.agentClicks.at(-1)?.({ org: "org_01jaaaaaaaaaaaaaaaaaaaaaaa", slug: "researcher" }));

    expect(page.details).toEqual([["agents", "org_01jaaaaaaaaaaaaaaaaaaaaaaa", "researcher"]]);
  });
});

describe("web AgentDetailPage evals", () => {
  it("opens an eval try's run through run navigation", () => {
    render(<AgentDetailPageInner org="acme" slug="helper" />);

    act(() => page.runOpeners.at(-1)?.("run_1"));

    expect(page.openedRuns).toEqual(["run_1"]);
    expect(page.pushed).toEqual([]);
  });
});
