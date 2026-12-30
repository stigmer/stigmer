// ---------------------------------------------------------------------------
// AppShell — the signed-in shell mounts the app-wide hooks
//
// The shell runs the keyboard shortcuts, the billing return, the attention
// notifications and the listener that opens a clicked one, and renders the
// session sidebar outside
// settings, inside the shell's one read of your sessions. The sidebars, the
// organization gate, that read and the hooks are stubbed; each is pinned in
// its own suite.
// ---------------------------------------------------------------------------

import type { ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const mounted = vi.hoisted(() => ({ shortcuts: 0, billing: 0, attention: 0, clicks: 0 }));
vi.mock("../../hooks/useAppShortcuts", () => ({ useAppShortcuts: () => (mounted.shortcuts += 1) }));
vi.mock("../../hooks/useDesktopBillingReturn", () => ({ useDesktopBillingReturn: () => (mounted.billing += 1) }));
vi.mock("../../hooks/useDesktopAttentionNotifications", () => ({
  useDesktopAttentionNotifications: () => (mounted.attention += 1),
  useOpenNotifiedConversation: () => (mounted.clicks += 1),
}));
vi.mock("../../org/OrgGate", () => ({ OrgGate: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("../Sidebar", () => ({ Sidebar: () => <nav>session sidebar</nav> }));
vi.mock("../ManagementSidebar", () => ({ ManagementSidebar: () => <nav>management sidebar</nav> }));
vi.mock("../workspace-activity", () => ({
  WorkspaceActivityProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import { AppShell } from "../AppShell";

describe("AppShell", () => {
  it("mounts the shortcuts, the billing return and the attention notifications, with the session sidebar", () => {
    render(
      <MemoryRouter initialEntries={["/sessions/s1"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/sessions/:id" element={<p>the conversation</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("the conversation")).toBeTruthy();
    expect(screen.getByText("session sidebar")).toBeTruthy();
    expect([mounted.shortcuts > 0, mounted.billing > 0, mounted.attention > 0, mounted.clicks > 0]).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  // jsdom lays nothing out, so the rule is pinned by its cause: a scroll
  // region that is not positioned lets a positioned descendant (every
  // screen-reader-only span) escape its overflow and make the document
  // taller than the window (stigmer#3765; the console's e2e layout spec
  // measures the same rule in a real browser).
  it("positions the page's scroll region, so nothing inside it can scroll the document", () => {
    render(
      <MemoryRouter initialEntries={["/sessions/s1"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/sessions/:id" element={<p>the conversation</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const region = screen.getByText("the conversation").parentElement;
    expect(region?.className.split(/\s+/)).toEqual(expect.arrayContaining(["relative", "overflow-y-auto"]));
  });
});
