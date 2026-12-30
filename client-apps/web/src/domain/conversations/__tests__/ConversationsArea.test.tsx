/**
 * Pins the web Conversations area's wiring: the list an address names is
 * shown (a session lights Yours, a channel conversation From channels), a
 * plain address waits for the wants-a-person count and chooses once, a
 * switch writes `?list=` into the address, From channels hands the column
 * head to the workbench's list column, and Yours draws your sessions beside
 * the open session, the launcher at `/` (kept mounted under a session, so a
 * draft survives) or a prompt to choose. Rows and New session move in place
 * on a plain click. The kit's parts are real; the session views and the
 * workbench are stubbed and pinned in their own suites.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const area = vi.hoisted(() => ({
  path: "/conversations",
  search: "",
  navigated: [] as string[],
  openedSessions: [] as string[],
  homes: 0,
  wantsHuman: { count: 0, isLoading: false },
  sessions: {
    entries: [] as Array<{ id: string; subject: string; updatedAt: Date }>,
    isLoading: false,
    error: null,
    limit: null as number | null,
    refetch: () => undefined,
  },
}));

vi.mock("@/domain/_shared/navigation/app-navigation", () => ({
  useAppNavigation: () => ({
    currentPath: area.path,
    currentSearch: area.search,
    navigate: (to: string) => area.navigated.push(to),
  }),
}));

vi.mock("@/domain/session/session-navigation", () => {
  const sessionId = () => area.path.match(/^\/sessions\/(.+)/)?.[1] ?? null;
  return {
    useSessionNavigation: () => ({
      activeSessionId: sessionId(),
      isSessionZone: area.path === "/" || sessionId() !== null,
      navigateToSession: (id: string) => area.openedSessions.push(id),
      navigateToHome: () => (area.homes += 1),
    }),
  };
});

vi.mock("@/domain/_shared/layout/workspace-activity", () => ({
  useWorkspaceActivity: () => ({ sessions: area.sessions, wantsHuman: area.wantsHuman }),
}));

vi.mock("@/domain/session/SessionLauncher", () => ({ SessionLauncher: () => <p>launcher</p> }));
vi.mock("@/domain/session/SessionPage", () => ({
  SessionPageInner: ({ id }: { id: string }) => <p>session {id}</p>,
}));
vi.mock("../ChannelConversations", () => ({
  ChannelConversations: ({ listHeader }: { listHeader?: ReactNode }) => (
    <section aria-label="channel workbench">{listHeader}</section>
  ),
}));

import { ConversationsArea } from "../ConversationsArea";

const NOW = Date.now();

beforeEach(() => {
  area.path = "/conversations";
  area.search = "";
  area.navigated.length = 0;
  area.openedSessions.length = 0;
  area.homes = 0;
  area.wantsHuman = { count: 0, isLoading: false };
  area.sessions = {
    entries: [{ id: "ses_1", subject: "Is the July rent accrual on the right account?", updatedAt: new Date(NOW - 3_600_000) }],
    isLoading: false,
    error: null,
    limit: null,
    refetch: () => undefined,
  };
});

describe("web ConversationsArea — which list", () => {
  it("lights Yours for a session, and draws it beside your sessions", () => {
    area.path = "/sessions/ses_1";
    render(<ConversationsArea />);
    expect(screen.getByRole("radio", { name: "Yours" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("session ses_1")).toBeTruthy();
    expect(screen.getByRole("link", { name: /July rent accrual/ }).getAttribute("aria-current")).toBe("page");
  });

  it("lights From channels for a channel conversation, the head inside the workbench's column", () => {
    area.path = "/conversations/chn_1/1712.0001";
    area.wantsHuman = { count: 0, isLoading: false };
    render(<ConversationsArea />);
    const workbench = screen.getByRole("region", { name: "channel workbench" });
    expect(within(workbench).getByRole("radio", { name: "From channels" }).getAttribute("aria-checked")).toBe("true");
  });

  it("waits for the count on a plain address, drawing no list it has not chosen", () => {
    area.wantsHuman = { count: 0, isLoading: true };
    render(<ConversationsArea />);
    for (const half of screen.getAllByRole("radio")) expect(half.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(/July rent accrual/)).toBeNull();
  });

  it("opens From channels on a plain address when a conversation wants a person", () => {
    area.wantsHuman = { count: 2, isLoading: false };
    render(<ConversationsArea />);
    expect(screen.getByRole("region", { name: "channel workbench" })).toBeTruthy();
  });

  it("opens Yours on a plain address when none does, and follows ?list= over the count", () => {
    render(<ConversationsArea />);
    expect(screen.getByText("Choose a session")).toBeTruthy();
    cleanup();
    area.search = "?list=yours";
    area.wantsHuman = { count: 4, isLoading: false };
    render(<ConversationsArea />);
    expect(screen.getByText("Choose a session")).toBeTruthy();
  });

  it("writes a switch into the address", () => {
    render(<ConversationsArea />);
    fireEvent.click(screen.getByRole("radio", { name: "From channels" }));
    expect(area.navigated).toEqual(["/conversations?list=channels"]);
  });
});

describe("web ConversationsArea — Yours", () => {
  it("draws the launcher at /, with the column's heading one level under the launcher's own", () => {
    area.path = "/";
    render(<ConversationsArea />);
    expect(screen.getByText("launcher")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Conversations" })).toBeTruthy();
  });

  it("keeps the launcher mounted, hidden, under an open session", () => {
    area.path = "/sessions/ses_1";
    render(<ConversationsArea />);
    const launcher = screen.getByText("launcher").parentElement!;
    expect(launcher.getAttribute("aria-hidden")).toBe("true");
    expect(launcher.className).toContain("hidden");
  });

  it("heads the page with Conversations and prompts for a session when none is open", () => {
    area.search = "?list=yours";
    render(<ConversationsArea />);
    expect(screen.getByRole("heading", { level: 1, name: "Conversations" })).toBeTruthy();
    expect(screen.getByText("Choose a session")).toBeTruthy();
    expect(screen.queryByText("launcher")).toBeNull();
  });

  it("asks for no choice when there is no session yet: the list says what a session is", () => {
    area.search = "?list=yours";
    area.sessions = { ...area.sessions, entries: [] };
    render(<ConversationsArea />);
    expect(screen.getByText("No sessions yet")).toBeTruthy();
    expect(screen.queryByText("Choose a session")).toBeNull();
  });

  it("opens a row's session and starts a new one in place, leaving modifier-clicks to the browser", () => {
    area.search = "?list=yours";
    render(<ConversationsArea />);
    const row = screen.getByRole("link", { name: /July rent accrual/ });
    fireEvent.click(row, { metaKey: true });
    expect(area.openedSessions).toEqual([]);
    fireEvent.click(row);
    expect(area.openedSessions).toEqual(["ses_1"]);
    fireEvent.click(screen.getByRole("link", { name: "New session" }));
    expect(area.homes).toBe(1);
  });

  it("gives an open session a way back to the list, to Yours by name", () => {
    area.path = "/sessions/ses_1";
    render(<ConversationsArea />);
    const back = screen.getByRole("link", { name: "Conversations" });
    expect(back.getAttribute("href")).toBe("/conversations?list=yours");
    fireEvent.click(back);
    expect(area.navigated).toEqual(["/conversations?list=yours"]);
  });

  it("ends the list with a line when only the newest sessions came back", () => {
    area.search = "?list=yours";
    area.sessions = { ...area.sessions, limit: 30 };
    render(<ConversationsArea />);
    expect(screen.getByText("Your 30 newest sessions are listed; older ones are not shown.")).toBeTruthy();
  });
});
