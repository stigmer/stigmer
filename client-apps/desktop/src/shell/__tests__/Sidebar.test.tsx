// The desktop workspace sidebar's data wiring: Recents and the Conversations
// badge come from the shell's one read (the same Conversations draws) and
// reach the SDK sidebar as props (the sidebar never fetches for itself). Each recents row's accessory marks a
// session the embedded runner is still running in the background (any session
// but the one on screen) with the background-run dot, and every other row with
// nothing. The footer holds the runner's status row above the user menu. The
// sidebar chrome is the SDK's, pinned by its own suite; here it is stubbed to
// read the props it is given.

import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import type { RecentActivityEntry } from "@stigmer/react-sdk";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../Sidebar";

const shell = vi.hoisted(() => ({
  sessions: { entries: [], isLoading: false, error: null, limit: null, refetch: () => undefined },
  recents: [] as unknown[],
  badge: [] as (number | undefined)[],
  activeSessions: [] as string[],
  accessory: undefined as ((entry: RecentActivityEntry) => ReactNode) | undefined,
  footer: undefined as ReactNode,
}));

vi.mock("../workspace-activity", () => ({
  useWorkspaceActivity: () => ({ sessions: shell.sessions, wantsHuman: { count: 3, isLoading: false } }),
}));
vi.mock("@stigmer/react-sdk/console", () => ({
  WorkspaceSidebar: ({
    recentActivity,
    conversationsBadgeCount,
    renderEntryAccessory,
    footer,
  }: {
    recentActivity: unknown;
    conversationsBadgeCount?: number;
    renderEntryAccessory?: (entry: RecentActivityEntry) => ReactNode;
    footer?: ReactNode;
  }) => {
    shell.recents.push(recentActivity);
    shell.badge.push(conversationsBadgeCount);
    shell.accessory = renderEntryAccessory;
    shell.footer = footer;
    return null;
  },
  HelpLink: ({ variant }: { variant?: string }) => <p>help link ({variant})</p>,
}));

vi.mock("../UserMenu", () => ({ UserMenu: () => <p>user menu</p> }));
vi.mock("../RunnerStatus", () => ({ RunnerStatus: () => <p>runner status</p> }));

vi.mock("../../hooks/EmbeddedRunnerContext", () => ({
  useRunner: () => ({ activeSessions: shell.activeSessions }),
}));

function renderSidebar(path = "/dashboard"): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/sessions/:id" element={<Sidebar />} />
        <Route path="*" element={<Sidebar />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Renders the accessory the sidebar hands the SDK for a recents row. */
function renderAccessory(id: string): void {
  const accessory = shell.accessory;
  if (accessory === undefined) throw new Error("the sidebar handed no renderEntryAccessory");
  render(<>{accessory({ id, subject: id, updatedAt: new Date(0) })}</>);
}

beforeEach(() => {
  shell.recents.length = 0;
  shell.badge.length = 0;
  shell.activeSessions = [];
  shell.accessory = undefined;
  shell.footer = undefined;
});

describe("desktop Sidebar — the shell's one read", () => {
  it("hands the SDK sidebar the shell's sessions and wants-a-person count", () => {
    renderSidebar();

    expect(shell.recents.at(-1)).toBe(shell.sessions);
    expect(shell.badge.at(-1)).toBe(3);
  });
});

describe("desktop Sidebar — the recents row accessory", () => {
  it("marks a session running in the background with the background-run dot", () => {
    shell.activeSessions = ["ses_background", "ses_viewed"];
    renderSidebar("/sessions/ses_viewed");

    renderAccessory("ses_background");
    expect(screen.getByRole("status", { name: "Running in background" })).toBeTruthy();
  });

  it("marks nothing on the session on screen or on a session with no live run", () => {
    shell.activeSessions = ["ses_background", "ses_viewed"];
    renderSidebar("/sessions/ses_viewed");

    renderAccessory("ses_viewed");
    renderAccessory("ses_idle");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("DSK-05 desktop Sidebar — the footer", () => {
  it("shows the runner's status row above the user menu", () => {
    renderSidebar();

    render(<>{shell.footer}</>);
    const lines = screen.getAllByText(/runner status|user menu/).map((node) => node.textContent);
    expect(lines).toEqual(["runner status", "user menu"]);
  });

  it("CON-13 puts the server's help row between the runner's status and the user menu", () => {
    renderSidebar();

    render(<>{shell.footer}</>);
    const lines = screen.getAllByText(/runner status|help link|user menu/).map((node) => node.textContent);
    expect(lines).toEqual(["runner status", "help link (row)", "user menu"]);
  });
});
