/**
 * Pins the web app shell's run zone: a /runs/<id> path shows nothing of its
 * own and hands the run off to the session it ran in, once that session is
 * resolved, without a page load. A run that resolves to no session says the
 * run was not found; a failed read offers a retry instead. Off the run zone, the page's own content renders.
 * A public route (a Connect link's page, the sign-in callback a popup returns
 * to) renders with no top bar, which would read a session it does not have,
 * and with no Desktop banner, which reads the organization's journey and would
 * seed its first-seen key before the person ever signed in (stigmer#3194).
 * A new session, a session and every `/conversations…` address draw the
 * Conversations area, which the shell hands its one read of your sessions.
 * The Library draws its sections' tab row under the bar, and no other area
 * does. Conversations and Settings own their scroll (each keeps a column
 * beside its page); every other page scrolls in the shell's region. The
 * side panel docks after the page region, in one positioned row, with the
 * conversation in the active organization and Open as a page's addresses.
 * The kit's run view, tab row and side panel, the top bar, the banner and
 * the area are stubbed; their wiring is pinned in their own suites.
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
  panel: [] as Array<{
    pathname: string;
    org: string;
    sessionHref: (id: string) => string;
    newSessionHref: (agent: { org: string; slug: string }) => string;
  }>,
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
  return {
    Button: kit.Button,
    IconButton: kit.IconButton,
    LinkButton: kit.LinkButton,
    useActiveOrgId: () => "org_acme",
  };
});

// The run view is the kit's (its states pinned in @stigmer/react-sdk); this
// stand-in resolves the run the way it does, so the test holds what the
// shell hands it and where the resolved session goes. The areas' model is
// the kit's own.
vi.mock("@stigmer/react-sdk/console", async () => {
  const { useEffect } = await import("react");
  const kit = await vi.importActual<typeof import("@stigmer/react-sdk/console")>("@stigmer/react-sdk/console");
  return {
    CONSOLE_AREAS: kit.CONSOLE_AREAS,
    activeConsoleArea: kit.activeConsoleArea,
    ConsoleSidePanelProvider: ({ children }: { children: ReactNode }) => <div data-testid="side-panel-state">{children}</div>,
    ConsoleSidePanel: (props: (typeof shell.panel)[number]) => {
      shell.panel.push(props);
      return <aside>side panel</aside>;
    },
    ConsoleAreaTabs: ({ ariaLabel, tabs }: { ariaLabel: string; tabs: readonly { label: string }[] }) => (
      <nav aria-label={ariaLabel}>{tabs.map((tab) => tab.label).join(" ")}</nav>
    ),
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
vi.mock("../TopBar", () => ({ TopBar: () => <header>top bar</header> }));
vi.mock("../DesktopAppBanner", () => ({
  ShellDesktopBanner: () => {
    shell.bannerMounts += 1;
    return null;
  },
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
  shell.panel.length = 0;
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
    "renders %s with no top bar and no Desktop banner",
    (path) => {
      renderShell(path);
      expect(screen.getByText("page content")).toBeTruthy();
      expect(screen.queryByText("top bar")).toBeNull();
      expect(shell.bannerMounts).toBe(0);
    },
  );

  it("renders the top bar and mounts the Desktop banner on a signed-in route", () => {
    renderShell("/dashboard");
    expect(screen.getByText("top bar")).toBeTruthy();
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

  it("draws the top bar and the area inside the shell's one read of your sessions", () => {
    renderShell("/conversations");
    const activity = screen.getByTestId("activity");
    expect(activity.contains(screen.getByText("top bar"))).toBe(true);
    expect(activity.contains(screen.getByText("conversations area"))).toBe(true);
  });

  it("leaves a run's address to the run zone", () => {
    renderShell("/runs/run_missing");
    expect(screen.queryByText("conversations area")).toBeNull();
  });
});

describe("web AppShell — the area's tab row", () => {
  it.each(["/library", "/library/agents", "/library/plugins/acme/netsuite"])("draws the Library's sections under the bar at %s", (path) => {
    renderShell(path);
    expect(screen.getByRole("navigation", { name: "Library sections" }).textContent).toBe(
      "Agents Skills Plugins Routines Environments Files",
    );
  });

  it.each(["/dashboard", "/models", "/settings/members", "/conversations"])("draws no tab row at %s", (path) => {
    renderShell(path);
    expect(screen.queryByRole("navigation", { name: /sections$/ })).toBeNull();
  });
});

describe("web AppShell — the side panel", () => {
  it("docks it after the page region, in one positioned row inside its state, for the conversation in the active organization", () => {
    renderShell("/library/agents/acme/ledger-reviewer");
    const panel = screen.getByText("side panel");
    const row = panel.parentElement!;
    expect(row.className).toContain("relative");
    expect(Array.from(row.children).map((child) => child.tagName)).toEqual(["MAIN", "ASIDE"]);
    expect(screen.getByTestId("side-panel-state").contains(row)).toBe(true);
    const props = shell.panel.at(-1)!;
    expect(props).toMatchObject({ pathname: "/library/agents/acme/ledger-reviewer", org: "org_acme" });
    expect(props.sessionHref("ses_7")).toBe("/sessions/ses_7");
    expect(props.newSessionHref({ org: "acme", slug: "ledger-reviewer" })).toBe("/?agent=acme%2Fledger-reviewer");
  });

  it("draws none on a public route", () => {
    renderShell("/login");
    expect(screen.queryByText("side panel")).toBeNull();
  });
});

describe("web AppShell — who scrolls", () => {
  const region = () => screen.getByRole("main").firstElementChild as HTMLElement;

  it.each(["/settings", "/settings/members", "/conversations", "/sessions/ses_1"])("lets %s own its scroll", (path) => {
    renderShell(path);
    expect(region().className).toContain("overflow-hidden");
  });

  it.each(["/dashboard", "/library/agents", "/models", "/runs/run_missing"])("scrolls %s in the shell's region", (path) => {
    renderShell(path);
    expect(region().className).toContain("overflow-y-auto");
  });
});
