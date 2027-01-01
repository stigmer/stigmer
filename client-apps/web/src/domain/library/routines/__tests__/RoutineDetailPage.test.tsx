/**
 * Pins the web routine page's seams around the SDK's RoutineDetailView: a
 * run picked on the routine opens through run navigation, the agent it
 * targets opens as a library detail, a deleted routine lands on the
 * routines list, the loaded routine names the breadcrumb, a `?tab=` deep
 * link picks the first tab and a same-page `?tab=` navigation moves it,
 * and the routine is read from the address the static export serves. The
 * detail view itself is pinned in
 * @stigmer/react-sdk; here it is stubbed to capture its props.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { startTransition } from "react";
import { act, render } from "@testing-library/react";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";

interface ViewProps {
  org: string;
  slug: string;
  activeTab: string;
  onTabChange?: (tab: string) => void;
  onResourceLoad: (routine: Routine) => void;
  onNavigateToAgent: (org: string, slug: string) => void;
  onNavigateToRun: (id: string) => void;
  onDeleted: () => void;
  onRenamed?: (routine: Routine) => void;
}

const page = vi.hoisted(() => ({
  view: [] as ViewProps[],
  labels: [] as Array<string | null>,
  openedRuns: [] as string[],
  openedDetails: [] as Array<[string, string, string]>,
  pushed: [] as string[],
  replaced: [] as string[],
  canonical: [] as string[],
}));

vi.mock("@stigmer/react-sdk", () => ({
  RoutineDetailView: (props: ViewProps) => {
    page.view.push(props);
    return null;
  },
  useBreadcrumbOverride: () => ({ setLabel: (label: string | null) => page.labels.push(label) }),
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
      push: (url: string) => page.pushed.push(url),
      replace: (url: string) => {
        page.replaced.push(url);
        search.replace(url);
      },
    }),
    // The static export prerenders one placeholder page; the address names the routine.
    useParams: () => ({ org: "__placeholder__", slug: "__placeholder__" }),
    // The router's path, as the address the test sets.
    usePathname: () => window.location.pathname,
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
    navigateToDetail: (type: string, org: string, slug: string) =>
      page.openedDetails.push([type, org, slug]),
    canonicalSlug: (slug: string) => page.canonical.push(slug),
  }),
  useRouteDetailYieldsToOverlay: () => false,
}));

vi.mock("@/domain/runs/run-navigation", () => ({
  useRunNavigation: () => ({ navigateToRun: (id: string) => page.openedRuns.push(id) }),
}));

import { RoutineDetailPage, RoutineDetailPageInner } from "../RoutineDetailPage";


function view(): ViewProps | undefined {
  return page.view.at(-1);
}

search.interceptReplaceState();

beforeEach(() => {
  search.reset();
  page.view.length = 0;
  page.labels.length = 0;
  page.openedRuns.length = 0;
  page.openedDetails.length = 0;
  page.pushed.length = 0;
  page.replaced.length = 0;
  page.canonical.length = 0;
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("web RoutineDetailPageInner", () => {
  it("shows the routine where it lives, on the overview tab by default", () => {
    render(<RoutineDetailPageInner org="acme" slug="nightly" />);

    expect(view()).toMatchObject({ org: "acme", slug: "nightly", activeTab: "overview" });
  });

  it("lands on the tab a ?tab= deep link names", () => {
    window.history.replaceState(null, "", "/library/routines/acme/nightly?tab=history");
    render(<RoutineDetailPageInner org="acme" slug="nightly" />);

    expect(view()?.activeTab).toBe("history");
  });

  it("moves to the tab a same-page ?tab= navigation names", () => {
    window.history.replaceState(null, "", "/library/routines/acme/nightly");
    render(<RoutineDetailPageInner org="acme" slug="nightly" />);
    expect(view()?.activeTab).toBe("overview");

    act(() => search.move("/library/routines/acme/nightly?tab=history"));

    expect(view()?.activeTab).toBe("history");
  });

  it("keeps a tab picked since a ?tab= deep link, and syncs it into the address", () => {
    window.history.replaceState(null, "", "/library/routines/acme/nightly?tab=history");
    const { rerender } = render(<RoutineDetailPageInner org="acme" slug="nightly" />);
    expect(view()?.activeTab).toBe("history");

    act(() => view()?.onTabChange?.("overview"));
    act(() => search.land());
    rerender(<RoutineDetailPageInner org="acme" slug="nightly" />);

    expect(view()?.activeTab).toBe("overview");
    expect(window.location.search).toBe("");

    // Picking a non-overview tab writes ?tab= into the address too.
    act(() => view()?.onTabChange?.("history"));
    act(() => search.land());
    expect(window.location.search).toBe("?tab=history");
    expect(view()?.activeTab).toBe("history");

    // Clicking a same ?tab= link after switching back still moves to it.
    act(() => view()?.onTabChange?.("overview"));
    act(() => search.land());
    act(() => search.move("/library/routines/acme/nightly?tab=history"));
    expect(view()?.activeTab).toBe("history");
    window.history.replaceState(null, "", "/");
  });

  it("keeps the tab the person picks while the router's query lands in a transition", () => {
    window.history.replaceState(null, "", "/library/routines/acme/nightly");
    render(<RoutineDetailPageInner org="acme" slug="nightly" />);
    expect(view()?.activeTab).toBe("overview");

    act(() => view()?.onTabChange?.("history"));

    expect(view()?.activeTab, "no snap back to the old tab before the query lands").toBe("history");
    expect(window.location.search).toBe("?tab=history");
    act(() => search.land());
    expect(view()?.activeTab).toBe("history");
    window.history.replaceState(null, "", "/");
  });

  it("opens a run picked on the routine through run navigation", () => {
    render(<RoutineDetailPageInner org="acme" slug="nightly" />);

    act(() => view()?.onNavigateToRun("run_1"));

    expect(page.openedRuns).toEqual(["run_1"]);
  });

  it("opens the targeted agent as a library detail and lands on the list after a delete", () => {
    render(<RoutineDetailPageInner org="acme" slug="nightly" />);

    act(() => view()?.onNavigateToAgent("acme", "digest-bot"));
    act(() => view()?.onDeleted());

    expect(page.openedDetails).toEqual([["agents", "acme", "digest-bot"]]);
    expect(page.pushed).toEqual(["/library/routines"]);
  });

  it("names the breadcrumb after the loaded routine, falling back to its slug", () => {
    render(<RoutineDetailPageInner org="acme" slug="nightly" />);

    act(() => view()?.onResourceLoad({ metadata: { name: "Nightly digest" } } as Routine));
    act(() => view()?.onResourceLoad({ metadata: { name: "", slug: "nightly" } } as Routine));

    expect(page.labels.slice(-2)).toEqual(["Nightly digest", "nightly"]);
  });

  it("moves the address to the slug the routine answers to now, and to the one a rename gave it", () => {
    render(<RoutineDetailPageInner org="acme" slug="nightly" />);

    act(() => view()?.onResourceLoad({ metadata: { name: "Nightly", slug: "nightly-digest" } } as Routine));
    act(() => view()?.onRenamed?.({ metadata: { name: "Nightly", slug: "digest" } } as Routine));

    expect(page.canonical).toEqual(["nightly-digest", "digest"]);
  });

  it("reads the routine from the address the static export serves", () => {
    window.history.replaceState(null, "", "/library/routines/acme/nightly");
    render(<RoutineDetailPage />);
    expect([view()?.org, view()?.slug]).toEqual(["acme", "nightly"]);
  });
});
