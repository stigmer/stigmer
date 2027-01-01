/**
 * Pins the desktop app's top bar bridge: the kit's bar is handed the
 * router's current path, the shell's one count of conversations wanting a
 * person, the agents' status in the bar's status slot, the account menu, the
 * app's one react-router link renderer, and the desktop's narrow shape
 * (three areas and More). Switching the organization lands on Home, the
 * organization-neutral page. The kit's bar is stubbed; its drawing is
 * pinned in the kit's own suite.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { NavLinkRenderProps } from "@stigmer/react-sdk/console";
import { renderRouterLink } from "../router-link";

const bar = vi.hoisted(() => ({
  waiting: 3,
  props: null as null | {
    pathname: string;
    wantsHumanCount: number;
    narrow: "menu" | "more";
    onOrgChanged: () => void;
    renderLink: (props: NavLinkRenderProps) => ReactNode;
    status: ReactNode;
    account: ReactNode;
  },
}));

vi.mock("../workspace-activity", () => ({
  useWorkspaceActivity: () => ({ wantsHuman: { count: bar.waiting } }),
}));
vi.mock("../UserMenu", () => ({ UserMenu: () => <span>the account menu</span> }));
vi.mock("../RunnerStatus", () => ({ RunnerStatus: () => <span>the agents' status</span> }));
vi.mock("@stigmer/react-sdk/console", () => ({
  ConsoleTopBar: (props: NonNullable<typeof bar.props>) => {
    bar.props = props;
    return (
      <header>
        {props.status}
        {props.account}
      </header>
    );
  },
}));

import { TopBar } from "../TopBar";

function Location() {
  return <output aria-label="location">{useLocation().pathname}</output>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<TopBar />} />
      </Routes>
      <Location />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  bar.waiting = 3;
  bar.props = null;
});

describe("desktop TopBar", () => {
  it("hands the kit's bar the router's current path and the count of conversations wanting a person", () => {
    renderAt("/sessions/ses_1");
    expect(bar.props?.pathname).toBe("/sessions/ses_1");
    expect(bar.props?.wantsHumanCount).toBe(3);
  });

  it("keeps three areas and More when the window is narrow", () => {
    renderAt("/dashboard");
    expect(bar.props?.narrow).toBe("more");
  });

  it("puts the agents' status and the account menu in the bar", () => {
    renderAt("/dashboard");
    expect(screen.getByText("the agents' status")).toBeTruthy();
    expect(screen.getByText("the account menu")).toBeTruthy();
  });

  it("lands on Home when the organization switches", async () => {
    renderAt("/library/agents/acme/ledger-reviewer");
    bar.props?.onOrgChanged();
    await waitFor(() =>
      expect(screen.getByLabelText("location").textContent).toBe("/dashboard"),
    );
  });

  it("draws the bar's links with the app's one react-router link renderer", () => {
    renderAt("/dashboard");
    expect(bar.props?.renderLink).toBe(renderRouterLink);
  });
});
