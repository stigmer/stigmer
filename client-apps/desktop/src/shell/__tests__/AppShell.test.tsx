// ---------------------------------------------------------------------------
// AppShell — the desktop app's frame
//
// The shell runs the keyboard shortcuts, the billing return, the attention
// notifications and the listener that opens a clicked one. It draws the top
// bar over every page inside the shell's one read of your sessions, the
// Library's sections under the bar on a Library page, and a region that
// scrolls the page, except in Conversations and Settings, which keep a column
// beside their page and own their scroll. The side panel docks after the page
// region, in one positioned row, with the conversation in the active
// organization and Open as a page's addresses. The bar, the organization
// gate, that read, the side panel and the hooks are stubbed; each is pinned
// in its own suite.
// ---------------------------------------------------------------------------

import type { ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const mounted = vi.hoisted(() => ({ shortcuts: 0, billing: 0, attention: 0, clicks: 0 }));
vi.mock("../../hooks/useAppShortcuts", () => ({ useAppShortcuts: () => (mounted.shortcuts += 1) }));
vi.mock("../../hooks/useDesktopBillingReturn", () => ({ useDesktopBillingReturn: () => (mounted.billing += 1) }));
vi.mock("../../hooks/useDesktopAttentionNotifications", () => ({
  useDesktopAttentionNotifications: () => (mounted.attention += 1),
  useOpenNotifiedConversation: () => (mounted.clicks += 1),
}));
vi.mock("../../org/OrgGate", () => ({ OrgGate: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("../TopBar", () => ({ TopBar: () => <header>top bar</header> }));
const panel = vi.hoisted(() => ({
  props: [] as Array<{
    pathname: string;
    org: string;
    sessionHref: (id: string) => string;
    newSessionHref: (agent: { org: string; slug: string }) => string;
  }>,
}));
vi.mock("@stigmer/react-sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stigmer/react-sdk")>()),
  useActiveOrgId: () => "org_acme",
}));
vi.mock("@stigmer/react-sdk/console", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stigmer/react-sdk/console")>()),
  ConsoleSidePanelProvider: ({ children }: { children: ReactNode }) => <div data-testid="side-panel-state">{children}</div>,
  ConsoleSidePanel: (props: (typeof panel.props)[number]) => {
    panel.props.push(props);
    return <aside>side panel</aside>;
  },
}));
vi.mock("../workspace-activity", () => ({
  WorkspaceActivityProvider: ({ children }: { children: ReactNode }) => <div data-testid="activity">{children}</div>,
}));

import { AppShell } from "../AppShell";

function renderShell(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="*" element={<p>the page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("AppShell", () => {
  it("mounts the shortcuts, the billing return and the attention notifications", () => {
    renderShell("/sessions/s1");
    expect(screen.getByText("the page")).toBeTruthy();
    expect([mounted.shortcuts > 0, mounted.billing > 0, mounted.attention > 0, mounted.clicks > 0]).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it("draws the top bar and the page inside the shell's one read of your sessions", () => {
    renderShell("/dashboard");
    const activity = screen.getByTestId("activity");
    expect(activity.contains(screen.getByText("top bar"))).toBe(true);
    expect(activity.contains(screen.getByText("the page"))).toBe(true);
  });

  // jsdom lays nothing out, so the rule is pinned by its cause: a scroll
  // region that is not positioned lets a positioned descendant (every
  // screen-reader-only span) escape its overflow and make the document
  // taller than the window (stigmer#3765; the console's e2e layout spec
  // measures the same rule in a real browser).
  it("positions the page's scroll region, so nothing inside it can scroll the document", () => {
    renderShell("/dashboard");
    const region = screen.getByText("the page").parentElement;
    expect(region?.className.split(/\s+/)).toEqual(expect.arrayContaining(["relative", "overflow-y-auto"]));
  });
});

describe("AppShell — the area's tab row", () => {
  it.each(["/library", "/library/agents", "/library/plugins/acme/netsuite"])("draws the Library's sections under the bar at %s", (path) => {
    renderShell(path);
    const row = screen.getByRole("navigation", { name: "Library sections" });
    expect(within(row).getAllByRole("link").map((tab) => tab.textContent)).toEqual([
      "Agents",
      "Skills",
      "Plugins",
      "Routines",
      "Environments",
      "Files",
    ]);
  });

  it.each(["/dashboard", "/models", "/settings/members", "/conversations"])("draws no tab row at %s", (path) => {
    renderShell(path);
    expect(screen.queryByRole("navigation", { name: /sections$/ })).toBeNull();
  });
});

describe("AppShell — the side panel", () => {
  it("docks it after the page region, in one positioned row inside its state, for the conversation in the active organization", () => {
    renderShell("/library/agents/acme/ledger-reviewer");
    const row = screen.getByText("side panel").parentElement!;
    expect(row.className.split(/\s+/)).toContain("relative");
    expect(Array.from(row.children).map((child) => child.tagName)).toEqual(["MAIN", "ASIDE"]);
    expect(screen.getByTestId("side-panel-state").contains(row)).toBe(true);
    const props = panel.props.at(-1)!;
    expect(props).toMatchObject({ pathname: "/library/agents/acme/ledger-reviewer", org: "org_acme" });
    expect(props.sessionHref("ses_7")).toBe("/sessions/ses_7");
    expect(props.newSessionHref({ org: "acme", slug: "ledger-reviewer" })).toBe("/?agent=acme%2Fledger-reviewer");
  });
});

describe("AppShell — who scrolls", () => {
  const region = () => screen.getByRole("main").firstElementChild as HTMLElement;

  it.each(["/", "/settings", "/settings/members", "/conversations", "/sessions/ses_1"])("lets %s own its scroll", (path) => {
    renderShell(path);
    expect(region().className).toContain("overflow-hidden");
  });

  it.each(["/dashboard", "/library/agents", "/models", "/runs/run_1"])("scrolls %s in the shell's region", (path) => {
    renderShell(path);
    expect(region().className).toContain("overflow-y-auto");
  });
});
