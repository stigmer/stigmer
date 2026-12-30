import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

import LibraryLayout from "../LibraryLayout";
import {
  useLibraryNavigation,
  useRouteDetailYieldsToOverlay,
} from "../library-navigation";

// These tests pin the zone-overlay mount contract (oss#621):
//
// - LIST children stay mounted-but-hidden under a detail overlay — the
//   deliberate list-state preservation the zone's pushState routing exists
//   to provide.
// - DETAIL children yield to the overlay via
//   useRouteDetailYieldsToOverlay, so a cold deep-load of a detail URL
//   renders the page exactly once: no double data fetching, no second
//   live instance for document-global behavior. (The four route wrappers'
//   use of the hook is pinned end-to-end by
//   test/e2e/tests/interactive/duplicate-dom-ids.spec.ts.)

// The Next pathname is what the router last rendered; the zone's own
// pushState navigation deliberately does not go through it.
let mockPathname = "/library/agents";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

// The real detail pages drag the full SDK; markers are enough to count
// mounted instances.
// How many times the agent detail view mounted: a remount refetches and
// drops any edit in progress.
let agentDetailMounts = 0;
vi.mock("@/domain/library/agents/AgentDetailPage", async () => {
  const { useEffect } = await import("react");
  return {
    AgentDetailPageInner: () => {
      useEffect(() => {
        agentDetailMounts += 1;
      }, []);
      return <div data-testid="agent-detail" />;
    },
  };
});
vi.mock("@/domain/library/skills/SkillDetailPage", () => ({
  SkillDetailPageInner: () => <div data-testid="skill-detail" />,
}));
vi.mock("@/domain/library/routines/RoutineDetailPage", () => ({
  RoutineDetailPageInner: () => <div data-testid="routine-detail" />,
}));
vi.mock("@/domain/library/environments/EnvironmentDetailPage", () => ({
  EnvironmentDetailPageInner: () => <div data-testid="environment-detail" />,
}));

// The organizations the person belongs to, as the SDK's OrgProvider would
// answer for them: an id reads its slug in a URL, and a segment that is not
// a current slug (an id, or a slug the org was renamed away from) answers
// the slug to replace it with.
const ACME_ID = "org_01jaaaaaaaaaaaaaaaaaaaaaaa";
const slugById = new Map([[ACME_ID, "acme"]]);
const canonicalBySegment = new Map([
  [ACME_ID, "acme"],
  ["acme-old", "acme"],
]);

// A slug the org was renamed away from is not in the person's list, so the
// real hook learns its current slug from an organization.get: after the
// first render. The mock answers it the same way; the others at once.
const answeredByLookup = new Set(["acme-old"]);

vi.mock("@stigmer/react-sdk", async (importOriginal) => {
  const { useEffect, useState } = await import("react");
  return {
    ...(await importOriginal<typeof import("@stigmer/react-sdk")>()),
    useOrgSlugForId: () => (id: string) => slugById.get(id) ?? id,
    useCanonicalOrgSlug: (segment: string | null) => {
      const looked = answeredByLookup.has(segment ?? "");
      const [answer, setAnswer] = useState<string | null>(null);
      useEffect(() => {
        if (!looked) return;
        const timer = setTimeout(() => setAnswer(canonicalBySegment.get(segment ?? "") ?? null), 0);
        return () => clearTimeout(timer);
      }, [looked, segment]);
      return looked ? answer : (canonicalBySegment.get(segment ?? "") ?? null);
    },
  };
});

vi.mock("@stigmer/react-sdk/console", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stigmer/react-sdk/console")>()),
  LibraryBreadcrumb: ({ pathname }: { pathname: string }) => <nav data-testid="breadcrumb" data-path={pathname} />,
}));

/** Point both the Next router mock and the browser URL at `path`. */
function setRoute(path: string) {
  mockPathname = path;
  window.history.replaceState(null, "", path);
}

/**
 * Stand-in for a route-level detail wrapper: same yield contract as
 * AgentDetailPage and its three siblings.
 */
function YieldingDetailRouteChild() {
  const yieldsToOverlay = useRouteDetailYieldsToOverlay();
  if (yieldsToOverlay) return null;
  return <div data-testid="route-detail-copy" />;
}

function NavigateToAgentButton({ org = "acme" }: { org?: string }) {
  const { navigateToDetail } = useLibraryNavigation();
  return (
    <button onClick={() => navigateToDetail("agents", org, "support-bot")}>
      open detail
    </button>
  );
}

beforeEach(() => {
  setRoute("/library/agents");
});

afterEach(cleanup);

describe("LibraryLayout route-children mounting", () => {
  it("renders list children normally when no detail is active", () => {
    render(
      <LibraryLayout>
        <div data-testid="route-child" />
      </LibraryLayout>,
    );

    const child = screen.getByTestId("route-child");
    expect(child.parentElement?.classList.contains("hidden")).toBe(false);
    expect(screen.queryByTestId("agent-detail")).toBeNull();
  });

  it("keeps list children mounted but hidden under a soft-navigated overlay", () => {
    render(
      <LibraryLayout>
        <div data-testid="route-child" />
        <NavigateToAgentButton />
      </LibraryLayout>,
    );

    fireEvent.click(screen.getByRole("button", { name: "open detail" }));

    // The overlay renders the detail…
    expect(screen.getByTestId("agent-detail")).not.toBeNull();
    // …and the list children survive underneath, hidden from view and
    // from assistive tech — their state is the point of keeping them.
    const child = screen.getByTestId("route-child");
    expect(child.parentElement?.classList.contains("hidden")).toBe(true);
    expect(child.parentElement?.getAttribute("aria-hidden")).toBe("true");
    expect(window.location.pathname).toBe(
      "/library/agents/acme/support-bot",
    );
  });

  it("hands the trail the Library's own path, which follows a detail opened in place", () => {
    render(
      <LibraryLayout>
        <NavigateToAgentButton />
      </LibraryLayout>,
    );
    expect(screen.getByTestId("breadcrumb").getAttribute("data-path")).toBe("/library/agents");
    fireEvent.click(screen.getByRole("button", { name: "open detail" }));
    expect(screen.getByTestId("breadcrumb").getAttribute("data-path")).toBe("/library/agents/acme/support-bot");
  });

  it("renders a deep-loaded detail exactly once: the route copy yields to the overlay", () => {
    setRoute("/library/agents/acme/support-bot");

    render(
      <LibraryLayout>
        <YieldingDetailRouteChild />
      </LibraryLayout>,
    );

    // Exactly one copy of the page: the overlay. The route copy — the
    // same page — must render nothing (oss#621's double-mount).
    expect(screen.getAllByTestId("agent-detail")).toHaveLength(1);
    expect(screen.queryByTestId("route-detail-copy")).toBeNull();
  });
});

describe("LibraryLayout routine detail", () => {
  it("renders a deep-loaded routine's detail", () => {
    setRoute("/library/routines/acme/nightly");
    render(<LibraryLayout>{null}</LibraryLayout>);
    expect(screen.getByTestId("routine-detail")).toBeTruthy();
  });
});

describe("LibraryLayout environment detail", () => {
  it("renders a deep-loaded environment's detail", () => {
    setRoute("/library/environments/acme/data-science");
    render(<LibraryLayout>{null}</LibraryLayout>);
    expect(screen.getByTestId("environment-detail")).toBeTruthy();
  });
});

describe("LibraryLayout org segment", () => {
  it("puts the org's slug in the URL when navigating with its id", () => {
    render(
      <LibraryLayout>
        <NavigateToAgentButton org={ACME_ID} />
      </LibraryLayout>,
    );

    fireEvent.click(screen.getByRole("button", { name: "open detail" }));

    expect(window.location.pathname).toBe("/library/agents/acme/support-bot");
  });

  it("replaces an id in a deep-loaded URL with the org's slug, adding no history entry", async () => {
    setRoute(`/library/agents/${ACME_ID}/support-bot?tab=channels`);
    const entries = window.history.length;

    render(
      <LibraryLayout>
        <YieldingDetailRouteChild />
      </LibraryLayout>,
    );

    await waitFor(() =>
      expect(window.location.pathname).toBe("/library/agents/acme/support-bot"),
    );
    expect(window.location.search).toBe("?tab=channels");
    expect(window.history.length).toBe(entries);
    expect(screen.getAllByTestId("agent-detail")).toHaveLength(1);
  });

  it("replaces a slug the org was renamed away from, without remounting the detail it shows", async () => {
    setRoute("/library/agents/acme-old/support-bot");
    agentDetailMounts = 0;

    render(
      <LibraryLayout>
        <YieldingDetailRouteChild />
      </LibraryLayout>,
    );

    await waitFor(() =>
      expect(window.location.pathname).toBe("/library/agents/acme/support-bot"),
    );
    expect(agentDetailMounts).toBe(1);
  });

  it("leaves a current slug alone", () => {
    setRoute("/library/agents/acme/support-bot");

    render(
      <LibraryLayout>
        <YieldingDetailRouteChild />
      </LibraryLayout>,
    );

    expect(window.location.pathname).toBe("/library/agents/acme/support-bot");
  });
});

/**
 * Stand-in for a detail view that read its resource and learned its
 * current slug. It renders as a route child, hidden under the overlay.
 */
function CanonicalSlugButton({ slug }: { slug: string }) {
  const { canonicalSlug } = useLibraryNavigation();
  return <button onClick={() => canonicalSlug(slug)}>current slug</button>;
}

describe("LibraryLayout resource segment", () => {
  it("replaces a slug the resource was renamed away from, adding no history entry and without remounting the detail", async () => {
    setRoute("/library/agents/acme/test-bot?tab=channels");
    agentDetailMounts = 0;
    const entries = window.history.length;

    render(
      <LibraryLayout>
        <CanonicalSlugButton slug="support-bot" />
      </LibraryLayout>,
    );
    fireEvent.click(screen.getByRole("button", { name: "current slug", hidden: true }));

    await waitFor(() =>
      expect(window.location.pathname).toBe("/library/agents/acme/support-bot"),
    );
    expect(window.location.search).toBe("?tab=channels");
    expect(window.history.length).toBe(entries);
    expect(agentDetailMounts).toBe(1);
  });

  it("corrects the org and the resource segments together", async () => {
    setRoute("/library/agents/acme-old/test-bot");

    render(
      <LibraryLayout>
        <CanonicalSlugButton slug="support-bot" />
      </LibraryLayout>,
    );
    fireEvent.click(screen.getByRole("button", { name: "current slug", hidden: true }));

    await waitFor(() =>
      expect(window.location.pathname).toBe("/library/agents/acme/support-bot"),
    );
  });

  it("leaves the URL alone when the slug is already the current one", () => {
    setRoute("/library/agents/acme/support-bot");
    const entries = window.history.length;

    render(
      <LibraryLayout>
        <CanonicalSlugButton slug="support-bot" />
      </LibraryLayout>,
    );
    fireEvent.click(screen.getByRole("button", { name: "current slug", hidden: true }));

    expect(window.location.pathname).toBe("/library/agents/acme/support-bot");
    expect(window.history.length).toBe(entries);
  });
});
