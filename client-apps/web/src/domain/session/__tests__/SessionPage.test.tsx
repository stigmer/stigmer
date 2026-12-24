/**
 * Pins the web session page's wiring (stigmer/stigmer#1580): the page
 * reads the session it shows and hands it to useFollowSessionOrganization,
 * so the shell follows a conversation opened from another organization,
 * and the viewer, the share dialog and the GitHub connection act in the
 * active organization the hook aligns; the share button is offered only
 * where a session can be shared with people (not the open-source edition);
 * and the viewer's next step is the journey's line, for the session's agent
 * in the active organization, with the console's routes. A test made from
 * an answer opens its eval run on the conversation's agent's Quality tab, at Runs
 * (`?tab=quality&evalRun=`), and each try its run. The hook's own behaviour is
 * pinned in @stigmer/react-sdk.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, cleanup } from "@testing-library/react";

const page = vi.hoisted(() => ({
  next: [] as Array<Record<string, unknown>>,
  followed: [] as unknown[],
  viewer: [] as Array<Record<string, unknown>>,
  access: [] as Array<Record<string, unknown>>,
  github: [] as string[],
  mode: "cloud" as string,
  pushed: [] as string[],
  runs: [] as string[],
}));

const SESSION = { metadata: { id: "ses_1", org: "org_acme" }, spec: { agentRef: { org: "org_acme", slug: "variance-reporter" } } };

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (href: string) => page.pushed.push(href) }),
}));

vi.mock("@/domain/runs/run-navigation", () => ({
  useRunNavigation: () => ({ navigateToRun: (id: string) => page.runs.push(id), activeRunId: null, isExecutionZone: false }),
}));

vi.mock("@stigmer/react-sdk", () => ({
  SessionInspector: () => null,
  useOrgSlugForId: () => (id: string) => (id === "org_acme" ? "acme" : id),
  JourneyNextLine: (props: Record<string, unknown>) => {
    page.next.push(props);
    return null;
  },
  SessionViewer: (props: Record<string, unknown>) => {
    page.viewer.push(props);
    return <>{props.accessSlot as React.ReactNode}</>;
  },
  ManageAccessButton: (props: Record<string, unknown>) => {
    page.access.push(props);
    return null;
  },
  ThreadSkeleton: () => null,
  useSession: (id: string) => ({ session: id === "ses_1" ? SESSION : null }),
  useFollowSessionOrganization: (session: unknown) => {
    page.followed.push(session);
  },
  useActiveOrgId: () => "org_acme",
  useAccountExecutionDefaults: () => undefined,
  useGitHubConnection: (org: string) => {
    page.github.push(org);
    return { token: null };
  },
  useGitHubTreeLister: () => undefined,
  useGitHubFileReader: () => undefined,
  useWorkspaceSources: () => ({ enableGitHub: true, enableLocal: false }),
  useDeploymentMode: () => page.mode,
}));

vi.mock("@/domain/_shared/hooks/useStaticRouteParam", () => ({
  useStaticRouteParam: () => "ses_1",
}));

import { SessionPageInner } from "../SessionPage";

beforeEach(() => {
  page.followed.length = 0;
  page.viewer.length = 0;
  page.access.length = 0;
  page.github.length = 0;
  page.mode = "cloud";
  page.pushed.length = 0;
  page.runs.length = 0;
  cleanup();
});

describe("web SessionPage", () => {
  it("draws the journey's next line as the viewer's next step, for the session's agent", () => {
    render(<SessionPageInner id="ses_1" />);
    const nextStep = page.viewer.at(-1)?.nextStep as (session: { agentRef: { org: string; slug: string } }) => React.ReactElement;
    render(nextStep({ agentRef: { org: "org_acme", slug: "variance-reporter" } }));

    const line = page.next.at(-1) as { org: string; agentRef: unknown; links: { makeItYours: (agent: { org: string; slug: string }) => string } };
    expect(line.org).toBe(page.viewer.at(-1)?.org);
    expect(line.agentRef).toEqual({ org: "org_acme", slug: "variance-reporter" });
    expect(line.links.makeItYours({ org: "org_acme", slug: "variance-reporter" })).toBe("/library/agents/acme/variance-reporter?tab=make-it-yours");
  });

  it("offers no Manage access on the open-source edition, where a session is shared with no one", () => {
    page.mode = "local";
    render(<SessionPageInner id="ses_1" />);

    expect(page.viewer.at(-1)?.accessSlot).toBeUndefined();
    expect(page.access).toHaveLength(0);
  });

  it("hands the session it shows to useFollowSessionOrganization", () => {
    render(<SessionPageInner id="ses_1" />);

    expect(page.followed).toContain(SESSION);
  });

  it("gives the viewer, the share dialog and the GitHub connection the active organization", () => {
    render(<SessionPageInner id="ses_1" />);

    expect(page.viewer.at(-1)?.org).toBe("org_acme");
    expect((page.access.at(-1)?.resource as { org: string }).org).toBe("org_acme");
    expect(page.github).toContain("org_acme");
  });

  it("turns on the builder mode and links a routine by its organization's slug", () => {
    render(<SessionPageInner id="ses_1" />);

    const props = page.viewer.at(-1)!;
    expect(props.inspector).toBeDefined();
    const routineHref = props.routineHref as (routine: { metadata: { org: string; slug: string } }) => string;
    expect(routineHref({ metadata: { org: "org_acme", slug: "nightly" } })).toBe("/library/routines/acme/nightly");
    const agentHref = props.agentHref as (agent: { org: string; slug: string }) => string;
    expect(agentHref({ org: "org_acme", slug: "fixer" })).toBe("/library/agents/acme/fixer");
  });

  it("opens a case's eval run on the conversation's agent's Quality tab, and a try on its run", () => {
    render(<SessionPageInner id="ses_1" />);

    const props = page.viewer.at(-1)!;
    (props.onOpenEvalRun as (agentId: string, evalRunId: string) => void)("agt_1", "evr_1");
    expect(page.pushed).toEqual(["/library/agents/acme/variance-reporter?tab=quality&evalRun=evr_1"]);
    (props.onNavigateToRun as (runId: string) => void)("run_try_1");
    expect(page.runs).toEqual(["run_try_1"]);
  });
});
