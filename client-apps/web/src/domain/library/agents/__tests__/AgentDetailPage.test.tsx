/**
 * Pins the web agent page's address after a rename: the agent the view
 * reads by the URL's slug answers its current one, reported on each load,
 * so a URL naming a slug the agent was renamed away from moves to the
 * current slug in place, and a rename made from the view moves it too.
 * Pins that a skill, a plugin or an agent the view names opens at its own
 * library page. Pins that the page holds no copy of the agent: the view
 * owns the actions that read it (`yamlActions`), and the page passes only
 * Copy ID and Copy slug (stigmer/stigmer#2813); Delete is the view's, and the page says only
 * where to go once the agent is deleted, the agents list. Also pins what the
 * page hands the view's Where it runs → Channels: no tab of its own (the
 * view builds Where it runs), the chat-link
 * URL builder, the channel-apps settings route and the session route, and
 * no external connect hand-off (the browser runs the Slack popup itself);
 * the journey's routes for the view's "Make it yours" tab; and the tab a
 * `?tab=` link names, read again once the address holds it and moved by a
 * same-page, query-only navigation (the journey's "Put it in your app",
 * which changes only `?tab=` on the page already open); and the eval
 * run a `?tab=quality&evalRun=` link names, which the Quality tab opens at
 * Runs; the Evals tab's old `?tab=evals&evalRun=` is handed on as it is,
 * and the view lands it on Quality.
 * The detail view itself is pinned in @stigmer/react-sdk; here it is stubbed to
 * capture its props.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { startTransition } from "react";
import { act, render } from "@testing-library/react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";

interface ViewProps {
  onResourceLoad?: (meta: { name: string; id: string; slug: string }) => void;
  onRenamed?: (agent: Agent) => void;
  onDeleted?: (agent: Agent) => void;
  onSkillClick?: (ref: { org: string; slug: string }) => void;
  onPluginClick?: (ref: { org: string; slug: string }) => void;
  onAgentClick?: (ref: { org: string; slug: string }) => void;
  yamlActions?: boolean;
  actions?: Array<{ id: string }>;
  additionalTabs?: unknown;
  buildChatLinkUrl?: (channelId: string) => string;
  channelAppsHref?: string;
  sessionHref?: (sessionId: string) => string;
  onConnectExternal?: unknown;
  initialEvalRunId?: string;
  makeItYours?: unknown;
  inApp?: unknown;
  activeTab?: string;
  listHref?: string;
  renderLink?: unknown;
}

const page = vi.hoisted(() => ({
  view: [] as ViewProps[],
  canonical: [] as string[],
  pushed: [] as string[],
  replaced: [] as string[],
  details: [] as string[],
}));

// Start session's side panel is the shell's; this page only asks for it.
vi.mock("@stigmer/react-sdk/console", async () => ({
  ...(await vi.importActual<typeof import("@stigmer/react-sdk/console")>("@stigmer/react-sdk/console")),
  useConsoleSidePanel: () => ({ tryAgent: () => undefined, close: () => undefined }),
}));

vi.mock("@stigmer/react-sdk", () => ({
  AgentDetailView: (props: ViewProps) => {
    page.view.push(props);
    return null;
  },
  useCopyResource: () => ({ copyId: () => {}, copyQualifiedSlug: () => {} }),
  useBreadcrumbOverride: () => ({ setLabel: () => {} }),
}));

/** The router's query: the address the tests set, and the listeners a query-only navigation wakes. */
const search = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let held: string | null = null;
  const pending: Array<() => void> = [];
  let rawReplaceState: History["replaceState"] | undefined;
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  const write = (url: string) => {
    (rawReplaceState ?? window.history.replaceState).call(window.history, null, "", url);
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** The router's query: the address, or the query a pending replace holds back until its transition lands. */
    snapshot: () => held ?? window.location.search,
    /** A same-page navigation that changes only the query: the address moves, and the page re-renders. */
    move: (url: string) => {
      pending.length = 0;
      held = null;
      window.history.pushState(null, "", url);
      notify();
    },
    /**
     * Next 16 runs `router.replace` inside `startTransition`: the address
     * moves now and the router's query commits later, when the transition
     * lands (`land`), so a render before that still reads the old query.
     */
    replace: (url: string) => {
      const before = held ?? window.location.search;
      write(url);
      held = before;
      pending.push(() => {
        held = null;
        notify();
      });
    },
    /**
     * Lets the page's own `window.history.replaceState` calls (the way the
     * detail pages write `?tab=`) behave as Next's patched replaceState
     * does: the address moves now and the router's query lands in a
     * transition, as `replace` above. A call made while nothing is
     * subscribed (a test's own setup) writes the address as it is.
     */
    interceptReplaceState: () => {
      rawReplaceState = window.history.replaceState.bind(window.history);
      window.history.replaceState = function (
        this: History,
        data: unknown,
        unused: string,
        url?: string | URL | null,
      ) {
        if (listeners.size === 0 || url === undefined || url === null) {
          rawReplaceState!.call(window.history, data, unused, url);
          return;
        }
        const before = held ?? window.location.search;
        rawReplaceState!.call(window.history, data, unused, url);
        held = before;
        pending.push(() => {
          held = null;
          notify();
        });
      } as History["replaceState"];
    },
    /** Lands the pending replacements in a transition, as React commits one. */
    land: () => {
      for (const commit of pending.splice(0)) startTransition(commit);
    },
    /** Drops pending replacements between tests. */
    reset: () => {
      pending.length = 0;
      held = null;
    },
  };
});

vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useRouter: () => ({
      push: (href: string) => page.pushed.push(href),
      replace: (href: string) => {
        page.replaced.push(href);
        search.replace(href);
      },
    }),
    // `useSearchParams` subscribes to the router's query, so a query-only
    // navigation re-renders the page, as Next's router does.
    useSearchParams: () =>
      new URLSearchParams(
        useSyncExternalStore(search.subscribe, search.snapshot),
      ),
  };
});

vi.mock("@/domain/library/library-navigation", () => ({
  useLibraryNavigation: () => ({
    navigateToDetail: (kind: string, org: string, slug: string) => page.details.push(`${kind}/${org}/${slug}`),
    canonicalSlug: (slug: string) => page.canonical.push(slug),
  }),
  useRouteDetailYieldsToOverlay: () => false,
}));

const JOURNEY_LINKS = vi.hoisted(() => ({ launch: () => "/?with=own" }));
const RENDER_LINK = vi.hoisted(() => () => null);
vi.mock("@/domain/journey/journey-links", () => ({
  useJourneyLinks: () => JOURNEY_LINKS,
  renderJourneyLink: RENDER_LINK,
}));

vi.mock("@/domain/runs/run-navigation", () => ({
  useRunNavigation: () => ({ navigateToRun: () => {} }),
}));

import { AgentDetailPageInner } from "../AgentDetailPage";
import { chatLinkUrlFor } from "@/domain/chat-link/chat-link-url";

search.interceptReplaceState();

beforeEach(() => {
  search.reset();
  page.view.length = 0;
  page.pushed.length = 0;
  page.replaced.length = 0;
  page.canonical.length = 0;
  page.details.length = 0;
});

/** The view's report of a load of the agent, answering `slug`. */
function loaded(slug: string): void {
  act(() => page.view.at(-1)?.onResourceLoad?.({ name: "Support bot", id: "agt_1", slug }));
}

describe("web AgentDetailPageInner", () => {
  it("leaves the address alone while the agent answers the URL's slug", () => {
    render(<AgentDetailPageInner org="acme" slug="support-bot" />);
    loaded("support-bot");

    expect(page.canonical).toEqual([]);
  });

  it("moves the address to the slug the agent answers to now, and to the one a rename gave it", () => {
    render(<AgentDetailPageInner org="acme" slug="test-bot" />);
    loaded("support-bot");
    expect(page.canonical).toEqual(["support-bot"]);

    act(() =>
      page.view
        .at(-1)
        ?.onRenamed?.({ metadata: { slug: "help-bot" } } as Agent),
    );
    act(() =>
      page.view.at(-1)?.onRenamed?.({ metadata: { slug: "" } } as Agent),
    );

    expect(page.canonical).toEqual(["support-bot", "help-bot"]);
  });

  it("moves the address to the slug a YAML apply renamed the agent to, reported by the view's next load", () => {
    render(<AgentDetailPageInner org="acme" slug="support-bot" />);
    loaded("support-bot");
    loaded("help-desk");

    expect(page.canonical).toEqual(["help-desk"]);
  });

  it("opens a skill, a plugin or an agent the view names at its own library page", () => {
    render(<AgentDetailPageInner org="acme" slug="support-bot" />);
    const view = page.view.at(-1);
    view?.onSkillClick?.({ org: "acme", slug: "variance-report" });
    view?.onPluginClick?.({ org: "acme", slug: "ledger" });
    view?.onAgentClick?.({ org: "acme", slug: "month-end-close" });
    expect(page.details).toEqual(["skills/acme/variance-report", "plugins/acme/ledger", "agents/acme/month-end-close"]);
  });

  it("leaves the actions that read the agent to the view, and passes only its own", () => {
    render(<AgentDetailPageInner org="acme" slug="support-bot" />);

    const view = page.view.at(-1);
    expect(view?.yamlActions).toBe(true);
    expect(view?.actions?.map((a) => a.id)).toEqual(["copy-id", "copy-slug"]);
  });

  it("hands the view its Delete, going to the agents list once the agent is deleted", () => {
    render(<AgentDetailPageInner org="acme" slug="support-bot" />);

    act(() => page.view.at(-1)?.onDeleted?.({} as Agent));

    expect(page.pushed).toEqual(["/library/agents"]);
  });

  it("points the not-here page's Back to agents at the agents list, drawn with the console's links", () => {
    render(<AgentDetailPageInner org="acme" slug="support-bot" />);

    const view = page.view.at(-1);
    expect(view?.listHref).toBe("/library/agents");
    expect(view?.renderLink).toBe(RENDER_LINK);
  });

  it("hands the view's Where it runs → Channels its routing seams and adds no tab of its own", () => {
    render(<AgentDetailPageInner org="acme" slug="support-bot" />);

    const view = page.view.at(-1);
    expect(view?.additionalTabs).toBeUndefined();
    expect(view?.buildChatLinkUrl).toBe(chatLinkUrlFor);
    expect(view?.channelAppsHref).toBe("/settings/channel-apps");
    expect(view?.sessionHref?.("ses_9")).toBe("/sessions/ses_9");
    // The browser runs Slack's OAuth popup in-app; only a webview host
    // hands it off.
    expect(view?.onConnectExternal).toBeUndefined();
  });

  it("moves to the tab a client-side link names once the address holds it, and keeps a tab picked since", () => {
    // A client-side arrival: the first render runs before the address moves.
    window.history.replaceState({}, "", "/sessions/ses_9");
    const { rerender } = render(<AgentDetailPageInner org="acme" slug="variance-reporter" />);
    expect(page.view.at(-1)?.activeTab).toBe("overview");

    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter?tab=make-it-yours");
    act(() => search.land());
    rerender(<AgentDetailPageInner org="acme" slug="variance-reporter" />);
    expect(page.view.at(-1)?.activeTab).toBe("make-it-yours");

    act(() => (page.view.at(-1) as { onTabChange: (tab: string) => void }).onTabChange("versions"));
    rerender(<AgentDetailPageInner org="acme" slug="variance-reporter" />);
    expect(page.view.at(-1)?.activeTab).toBe("versions");
    window.history.replaceState({}, "", "/");
  });

  it("moves to the tab a same-page ?tab= navigation names, as the journey's Put it in your app link does", () => {
    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter");
    render(<AgentDetailPageInner org="acme" slug="variance-reporter" />);
    expect(page.view.at(-1)?.activeTab).toBe("overview");

    act(() => search.move("/library/agents/acme/variance-reporter?tab=in-app"));

    expect(page.view.at(-1)?.activeTab).toBe("in-app");
    window.history.replaceState({}, "", "/");
  });

  it("follows the same ?tab= link twice and keeps address in step on tab change and Back", () => {
    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter");
    render(<AgentDetailPageInner org="acme" slug="variance-reporter" />);

    act(() => search.move("/library/agents/acme/variance-reporter?tab=in-app"));
    expect(page.view.at(-1)?.activeTab).toBe("in-app");

    // Picking Overview writes the address back (dropping ?tab=) so a second click of the same link moves again.
    act(() => (page.view.at(-1) as { onTabChange: (tab: string) => void }).onTabChange("overview"));
    act(() => search.land());
    expect(page.view.at(-1)?.activeTab).toBe("overview");
    expect(window.location.search).toBe("");

    act(() => search.move("/library/agents/acme/variance-reporter?tab=in-app"));
    expect(page.view.at(-1)?.activeTab).toBe("in-app");

    // Picking another tab updates the address, and Back to no ?tab= returns to overview.
    act(() => (page.view.at(-1) as { onTabChange: (tab: string) => void }).onTabChange("versions"));
    expect(window.location.search).toBe("?tab=versions");
    act(() => search.replace("/library/agents/acme/variance-reporter"));
    act(() => search.land());
    expect(page.view.at(-1)?.activeTab).toBe("overview");
    window.history.replaceState({}, "", "/");
  });

  it("keeps the tab the person picks while the router's query lands in a transition", () => {
    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter");
    render(<AgentDetailPageInner org="acme" slug="variance-reporter" />);
    expect(page.view.at(-1)?.activeTab).toBe("overview");

    act(() => (page.view.at(-1) as { onTabChange: (tab: string) => void }).onTabChange("versions"));

    expect(page.view.at(-1)?.activeTab, "no snap back to the old tab before the query lands").toBe("versions");
    expect(window.location.search).toBe("?tab=versions");
    act(() => search.land());
    expect(page.view.at(-1)?.activeTab).toBe("versions");
    window.history.replaceState({}, "", "/");
  });

  it("offers the view's Make it yours tab with the journey's routes, and opens the tab a link names", () => {
    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter?tab=make-it-yours");
    render(<AgentDetailPageInner org="acme" slug="variance-reporter" />);

    const view = page.view.at(-1);
    expect(view?.makeItYours).toBe(JOURNEY_LINKS);
    expect(view?.activeTab).toBe("make-it-yours");
    window.history.replaceState({}, "", "/");
  });

  it("offers the view's Where it runs → In your app with the console's settings routes, and opens it from the journey's link", () => {
    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter?tab=in-app");
    render(<AgentDetailPageInner org="acme" slug="variance-reporter" />);

    const view = page.view.at(-1);
    expect(view?.inApp).toBe(JOURNEY_LINKS);
    expect(view?.activeTab).toBe("in-app");
    window.history.replaceState({}, "", "/");
  });

  it("opens the Quality tab on the eval run a conversation's case links to", () => {
    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter?tab=quality&evalRun=evr_1");
    render(<AgentDetailPageInner org="acme" slug="variance-reporter" />);

    const view = page.view.at(-1);
    expect(view?.activeTab).toBe("quality");
    expect(view?.initialEvalRunId).toBe("evr_1");
    window.history.replaceState({}, "", "/");
  });

  it("hands on the Evals tab's old link as it is, for the view to land on Quality", () => {
    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter?tab=evals&evalRun=evr_1");
    render(<AgentDetailPageInner org="acme" slug="variance-reporter" />);

    const view = page.view.at(-1);
    expect(view?.activeTab).toBe("evals");
    expect(view?.initialEvalRunId).toBe("evr_1");
    window.history.replaceState({}, "", "/");
  });

  it("opens the eval run a link names on a client-side arrival, read once the address holds it", () => {
    // The conversation's "See the run" pushes the address: the first render runs before it moves.
    window.history.replaceState({}, "", "/sessions/ses_9");
    const { rerender } = render(<AgentDetailPageInner org="acme" slug="variance-reporter" />);
    expect(page.view.at(-1)?.initialEvalRunId).toBeUndefined();

    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter?tab=quality&evalRun=evr_1");
    act(() => search.land());
    rerender(<AgentDetailPageInner org="acme" slug="variance-reporter" />);
    expect(page.view.at(-1)?.activeTab).toBe("quality");
    expect(page.view.at(-1)?.initialEvalRunId).toBe("evr_1");

    // A later link to another run moves it again.
    window.history.replaceState({}, "", "/library/agents/acme/variance-reporter?tab=quality&evalRun=evr_2");
    act(() => search.land());
    rerender(<AgentDetailPageInner org="acme" slug="variance-reporter" />);
    expect(page.view.at(-1)?.initialEvalRunId).toBe("evr_2");
    window.history.replaceState({}, "", "/");
  });
});
