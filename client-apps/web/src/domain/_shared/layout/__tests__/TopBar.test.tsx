/**
 * Pins the web console's top bar bridge: the kit's bar is handed the app's
 * current path (which follows a session's or a Library detail's in-place
 * moves), the shell's one count of conversations wanting a person, the
 * account menu, and links that are Next.js links carrying the kit's class
 * and current-page mark. Switching the organization lands on Home, the
 * organization-neutral page. The kit's bar is stubbed; its drawing is
 * pinned in the kit's own suite.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { SidebarLinkRenderProps } from "@stigmer/react-sdk/console";

const bar = vi.hoisted(() => ({
  path: "/sessions/ses_1",
  waiting: 3,
  pushed: [] as string[],
  props: null as null | {
    pathname: string;
    wantsHumanCount: number;
    onOrgChanged: () => void;
    renderLink: (props: SidebarLinkRenderProps) => ReactNode;
    account: ReactNode;
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (href: string) => bar.pushed.push(href) }),
}));

vi.mock("@/domain/_shared/navigation/app-navigation", () => ({
  useAppNavigation: () => ({
    currentPath: bar.path,
    navigate: () => undefined,
  }),
}));

vi.mock("../workspace-activity", () => ({
  useWorkspaceActivity: () => ({ wantsHuman: { count: bar.waiting } }),
}));

vi.mock("../UserMenu", () => ({
  UserMenu: () => <span>the account menu</span>,
}));

vi.mock("@stigmer/react-sdk/console", () => ({
  ConsoleTopBar: (props: NonNullable<typeof bar.props>) => {
    bar.props = props;
    return <header>{props.account}</header>;
  },
}));

import { TopBar } from "../TopBar";

beforeEach(() => {
  bar.path = "/sessions/ses_1";
  bar.waiting = 3;
  bar.pushed = [];
  bar.props = null;
});

describe("TopBar", () => {
  it("hands the kit's bar the app's current path and the count of conversations wanting a person", () => {
    render(<TopBar />);
    expect(bar.props?.pathname).toBe("/sessions/ses_1");
    expect(bar.props?.wantsHumanCount).toBe(3);
  });

  it("puts the account menu at the bar's end", () => {
    render(<TopBar />);
    expect(screen.getByText("the account menu")).toBeTruthy();
  });

  it("lands on Home when the organization switches", () => {
    render(<TopBar />);
    bar.props?.onOrgChanged();
    expect(bar.pushed).toEqual(["/dashboard"]);
  });

  it("draws each link as a Next.js link with the kit's class and current-page mark", () => {
    render(<TopBar />);
    render(
      <>
        {bar.props?.renderLink({
          id: "library",
          href: "/library",
          active: true,
          "aria-current": "page",
          className: "the-kit-class",
          children: "Library",
        })}
      </>,
    );
    const link = screen.getByRole("link", { name: "Library" });
    expect(link.getAttribute("href")).toBe("/library");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(link.className).toBe("the-kit-class");
  });
});
