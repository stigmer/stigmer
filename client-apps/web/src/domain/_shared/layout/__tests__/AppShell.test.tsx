/**
 * Pins the web app shell's run zone: a /runs/<id> path shows nothing of its
 * own and hands the run off to the session it ran in, once that session is
 * resolved, without a page load. A run that resolves to no session says the
 * run was not found; a failed read offers a retry instead. Off the run zone, the page's own content renders.
 * A public route (a Connect link's page, the sign-in callback a popup returns
 * to) renders with no sidebar, which would read a session it does not have,
 * and with no Desktop banner, which reads the organization's journey and would
 * seed its first-seen key before the person ever signed in (stigmer#3194).
 * A new session, a session and every `/conversations…` address draw the
 * Conversations area, which the shell hands its one read of your sessions.
 * The kit's run view, the sidebars, the banner and the area are stubbed;
 * their wiring is pinned in their own suites.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

const shell = vi.hoisted(() => ({
  path: "/",
  resolving: [] as Array<string | null>,
  sessionFor: new Map<string, string>(),
  pending: new Set<string>(),
  failing: new Set<string>(),
  retries: 0,
  openedSessions: [] as string[],
  bannerMounts: 0,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => shell.path,
}));

vi.mock("@/domain/_shared/navigation/app-navigation", () => ({
  useAppNavigation: () => ({ currentPath: shell.path, navigate: () => undefined }),
}));

vi.mock("@/domain/session/session-navigation", () => ({
  useSessionNavigation: () => ({
    activeSessionId: null,
    isSessionZone: shell.path === "/" || shell.path.startsWith("/sessions/"),
    navigateToSession: (id: string) => shell.openedSessions.push(id),
  }),
}));

vi.mock("@stigmer/react-sdk", async () => {
  const kit = await vi.importActual<typeof import("@stigmer/react-sdk")>("@stigmer/react-sdk");
  return { Button: kit.Button, IconButton: kit.IconButton, LinkButton: kit.LinkButton };
});

// The run view is the kit's (its states pinned in @stigmer/react-sdk); this
// stand-in resolves the run the way it does, so the test holds what the
// shell hands it and where the resolved session goes.
vi.mock("@stigmer/react-sdk/console", async () => {
  const { useEffect } = await import("react");
  return {
    RunResolveView: ({ runId, onResolved }: { runId: string; onResolved: (sessionId: string) => void }) => {
      shell.resolving.push(runId);
      const sessionId = shell.sessionFor.get(runId) ?? null;
      useEffect(() => {
        if (sessionId) onResolved(sessionId);
      }, [sessionId, onResolved]);
      if (shell.pending.has(runId) || sessionId) return null;
      if (shell.failing.has(runId)) {
        return (
          <button type="button" onClick={() => (shell.retries += 1)}>
            load failed: connection refused
          </button>
        );
      }
      return <p>not found</p>;
    },
  };
});

vi.mock("@/domain/session/AttentionNotifier", () => ({ AttentionNotifier: () => null }));
vi.mock("@/domain/conversations/ConversationsArea", () => ({
  ConversationsArea: () => <p>conversations area</p>,
}));
vi.mock("../workspace-activity", () => ({
  WorkspaceActivityProvider: ({ children }: { children: ReactNode }) => <div data-testid="activity">{children}</div>,
}));
vi.mock("../Sidebar", () => ({ Sidebar: () => <nav>sidebar</nav> }));
vi.mock("../ManagementSidebar", () => ({ ManagementSidebar: () => null }));
vi.mock("../DesktopAppBanner", () => ({
  ShellDesktopBanner: () => {
    shell.bannerMounts += 1;
    return null;
  },
}));
vi.mock("../use-layout-state", () => ({
  LG_BREAKPOINT: 1024,
  useSidebarOpen: () => ({ isOpen: true, open: () => undefined, close: () => undefined }),
}));

import { AppShell } from "../AppShell";

function renderShell(path: string, children: ReactNode = <p>page content</p>) {
  shell.path = path;
  return render(<AppShell>{children}</AppShell>);
}

beforeEach(() => {
  shell.resolving.length = 0;
  shell.sessionFor.clear();
  shell.pending.clear();
  shell.failing.clear();
  shell.retries = 0;
  shell.openedSessions.length = 0;
  shell.bannerMounts = 0;
});

describe("web AppShell — the run zone", () => {
  it("hands a run off to the session it ran in, showing nothing of its own", () => {
    shell.sessionFor.set("run_1", "ses_1");
    renderShell("/runs/run_1");

    expect(shell.resolving.at(-1)).toBe("run_1");
    expect(shell.openedSessions).toEqual(["ses_1"]);
    expect(screen.queryByText("not found")).toBeNull();
    expect(screen.queryByText("page content")).toBeNull();
  });

  it("waits on a run whose session is not resolved yet", () => {
    shell.pending.add("run_2");
    renderShell("/runs/run_2");

    expect(shell.openedSessions).toEqual([]);
    expect(screen.queryByText("not found")).toBeNull();
    expect(screen.queryByText("page content")).toBeNull();
  });

  it("says the run was not found when no run resolves", () => {
    renderShell("/runs/run_missing");

    expect(shell.resolving.at(-1)).toBe("run_missing");
    expect(shell.openedSessions).toEqual([]);
    expect(screen.getByText("not found")).toBeTruthy();
    expect(screen.queryByText("page content")).toBeNull();
  });

  it("offers a retry, not a missing run, when reading the run failed", () => {
    shell.failing.add("run_flaky");
    renderShell("/runs/run_flaky");

    expect(screen.queryByText("not found")).toBeNull();
    screen.getByRole("button", { name: "load failed: connection refused" }).click();
    expect(shell.retries).toBe(1);
  });

  it("renders the page's own content off the run zone", () => {
    renderShell("/dashboard");

    expect(screen.getByText("page content")).toBeTruthy();
    expect(screen.queryByText("not found")).toBeNull();
    expect(shell.resolving).toEqual([]);
  });
});

describe("web AppShell — the public routes", () => {
  it.each(["/connect/a-link-secret", "/auth/oauth/callback", "/invite/abc", "/login", "/chat/a-share"])(
    "renders %s with no sidebar and no Desktop banner",
    (path) => {
      renderShell(path);
      expect(screen.getByText("page content")).toBeTruthy();
      expect(screen.queryByText("sidebar")).toBeNull();
      expect(shell.bannerMounts).toBe(0);
    },
  );

  it("renders the sidebar and mounts the Desktop banner on a signed-in route", () => {
    renderShell("/dashboard");
    expect(screen.getByText("sidebar")).toBeTruthy();
    expect(shell.bannerMounts).toBeGreaterThan(0);
  });
});

describe("web AppShell — Conversations", () => {
  it.each(["/", "/sessions/ses_1", "/conversations", "/conversations/chn_1/1712.0001"])(
    "draws the Conversations area for %s, in place of the route's own content",
    (path) => {
      renderShell(path);
      expect(screen.getByText("conversations area")).toBeTruthy();
      expect(screen.queryByText("page content")).toBeNull();
    },
  );

  it("draws the sidebar and the area inside the shell's one read of your sessions", () => {
    renderShell("/conversations");
    const activity = screen.getByTestId("activity");
    expect(activity.contains(screen.getByText("sidebar"))).toBe(true);
    expect(activity.contains(screen.getByText("conversations area"))).toBe(true);
  });

  it("leaves a run's address to the run zone", () => {
    renderShell("/runs/run_missing");
    expect(screen.queryByText("conversations area")).toBeNull();
  });
});
