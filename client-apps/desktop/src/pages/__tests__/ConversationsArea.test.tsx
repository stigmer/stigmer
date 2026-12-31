// The desktop Conversations area's wiring, as the layout route around a new
// session, a session and the conversation addresses: a session lights Yours
// and draws beside your sessions (a session running in the background
// marked), a channel conversation lights From channels and hands the column
// head to the child route, a plain address waits for the wants-a-person
// count and chooses once, a switch writes `?list=` into the address, rows
// and New session navigate the hash router drawn with the kit's own classes,
// and an open item carries a way back to Yours. The kit's parts are real; the child routes are stand-ins.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useOutletContext } from "react-router-dom";

const area = vi.hoisted(() => ({
  wantsHuman: { count: 0, isLoading: false },
  activeSessions: [] as string[],
  sessions: {
    entries: [] as Array<{ id: string; subject: string; updatedAt: Date }>,
    isLoading: false,
    error: null,
    limit: null,
    refetch: () => undefined,
  },
}));

vi.mock("../../shell/workspace-activity", async () => {
  const actual = await vi.importActual<typeof import("../../shell/workspace-activity")>("../../shell/workspace-activity");
  return {
    sessionIdOfPath: actual.sessionIdOfPath,
    useWorkspaceActivity: () => ({ sessions: area.sessions, wantsHuman: area.wantsHuman }),
  };
});
vi.mock("../../hooks/EmbeddedRunnerContext", () => ({
  useRunner: () => ({ activeSessions: area.activeSessions }),
}));

import { ConversationsArea, type ConversationsOutletContext } from "../conversations/ConversationsArea";

function ChannelsStandIn() {
  const { listHeader } = useOutletContext<ConversationsOutletContext>();
  return <section aria-label="channel workbench">{listHeader}</section>;
}

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <span data-testid="location">{pathname + search}</span>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<ConversationsArea />}>
          <Route index element={<p>launcher</p>} />
          <Route path="sessions/:id" element={<p>the session</p>} />
          <Route path="conversations" element={<ChannelsStandIn />} />
          <Route path="conversations/:channelId/:key" element={<ChannelsStandIn />} />
        </Route>
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

const location = () => screen.getByTestId("location").textContent;

beforeEach(() => {
  area.wantsHuman = { count: 0, isLoading: false };
  area.activeSessions = [];
  area.sessions = {
    entries: [
      { id: "ses_1", subject: "Is the July rent accrual on the right account?", updatedAt: new Date(Date.now() - 3_600_000) },
      { id: "ses_2", subject: "Vendor credits for July", updatedAt: new Date(Date.now() - 7_200_000) },
    ],
    isLoading: false,
    error: null,
    limit: null,
    refetch: () => undefined,
  };
});

describe("desktop ConversationsArea — which list", () => {
  it("lights Yours for a session and draws it beside your sessions, marking one running in the background", () => {
    area.activeSessions = ["ses_1", "ses_2"];
    renderAt("/sessions/ses_1");
    expect(screen.getByRole("radio", { name: "Yours" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("the session")).toBeTruthy();
    const open = screen.getByRole("button", { name: /July rent accrual/ });
    expect(open.getAttribute("aria-current")).toBe("page");
    expect(within(open).queryByRole("status")).toBeNull();
    const running = screen.getByRole("button", { name: /Vendor credits/ });
    expect(within(running).getByRole("status", { name: "Running in background" })).toBeTruthy();
  });

  it("lights From channels for a channel conversation, handing the head to the child route", () => {
    renderAt("/conversations/chn_1/k1");
    const workbench = screen.getByRole("region", { name: "channel workbench" });
    expect(within(workbench).getByRole("radio", { name: "From channels" }).getAttribute("aria-checked")).toBe("true");
  });

  it("waits for the count on a plain address, then opens From channels when a conversation wants a person", () => {
    area.wantsHuman = { count: 0, isLoading: true };
    const { unmount } = renderAt("/conversations");
    for (const half of screen.getAllByRole("radio")) expect(half.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("region", { name: "channel workbench" })).toBeNull();
    unmount();

    area.wantsHuman = { count: 1, isLoading: false };
    renderAt("/conversations");
    expect(screen.getByRole("region", { name: "channel workbench" })).toBeTruthy();
  });

  it("opens Yours on a plain address when none wants a person, without loading the channels route", () => {
    renderAt("/conversations");
    expect(screen.getByText("Choose a session")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "channel workbench" })).toBeNull();
  });

  it("writes a switch into the address", () => {
    renderAt("/conversations?list=yours");
    fireEvent.click(screen.getByRole("radio", { name: "From channels" }));
    expect(location()).toBe("/conversations?list=channels");
  });
});

describe("desktop ConversationsArea — Yours", () => {
  it("draws the launcher at /, under a second-level column heading", () => {
    renderAt("/");
    expect(screen.getByText("launcher")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Conversations" })).toBeTruthy();
  });

  it("asks for no choice when there is no session yet: the list says what a session is", () => {
    area.sessions = { ...area.sessions, entries: [] };
    renderAt("/conversations?list=yours");
    expect(screen.getByText("No sessions yet")).toBeTruthy();
    expect(screen.queryByText("Choose a session")).toBeNull();
  });

  it("opens a row's session and starts a new one", () => {
    renderAt("/conversations?list=yours");
    fireEvent.click(screen.getByRole("button", { name: /Vendor credits/ }));
    expect(location()).toBe("/sessions/ses_2");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(location()).toBe("/");
  });

  it("draws each link with the kit's own classes: New session keeps its button's width, a row spans the column", () => {
    renderAt("/conversations?list=yours");
    const width = /(^|\s)(stg:)?w-full(\s|$)/;
    expect(screen.getByRole("button", { name: "New session" }).className).not.toMatch(width);
    expect(screen.getByRole("button", { name: /Vendor credits/ }).className).toMatch(width);
  });

  it("gives an open session a way back to Yours by name", () => {
    renderAt("/sessions/ses_1");
    fireEvent.click(screen.getByRole("button", { name: "Conversations" }));
    expect(location()).toBe("/conversations?list=yours");
  });
});
