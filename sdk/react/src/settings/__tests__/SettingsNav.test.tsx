/**
 * The Settings area's list: it draws every group it is given under the
 * heading, each page as a link to its address, and lights the page the
 * address is or sits under; an address outside settings lights none. The
 * shared rule (`isSettingsItemActive`) is pinned beside it.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { RenderSidebarLink } from "../../sidebar/types";
import { SettingsNav } from "../SettingsNav";
import {
  SETTINGS_NAV_GROUPS,
  SINGLE_ORG_SETTINGS_NAV_GROUPS,
  isSettingsItemActive,
} from "../settings-nav";

afterEach(cleanup);

const renderLink: RenderSidebarLink = ({
  id,
  href,
  children,
  active: _active,
  entry: _entry,
  ...rest
}) => (
  <a key={id} href={href} data-row={id} {...rest}>
    {children}
  </a>
);

describe("SettingsNav", () => {
  it("lists each group's pages under the heading, in the model's order", () => {
    render(
      <SettingsNav
        groups={SETTINGS_NAV_GROUPS}
        activePath="/settings"
        renderLink={renderLink}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Settings" });
    expect(within(nav).getByRole("heading", { name: "Settings" })).toBeTruthy();
    for (const group of SETTINGS_NAV_GROUPS) {
      const links = within(
        within(nav).getByRole("group", { name: group.label }),
      ).getAllByRole("link");
      expect(
        links.map((link) => [link.textContent, link.getAttribute("href")]),
      ).toEqual(group.items.map((item) => [item.label, item.href]));
    }
  });

  it("names each row by its route's basename", () => {
    render(
      <SettingsNav
        groups={SETTINGS_NAV_GROUPS}
        activePath={null}
        renderLink={renderLink}
      />,
    );
    const first = SETTINGS_NAV_GROUPS[0]!.items[0]!;
    expect(
      screen.getByRole("link", { name: first.label }).getAttribute("data-row"),
    ).toBe(first.href.split("/").pop());
  });

  it("lights the page an address sits under, and only that one", () => {
    const item = SETTINGS_NAV_GROUPS[0]!.items[1]!;
    render(
      <SettingsNav
        groups={SETTINGS_NAV_GROUPS}
        activePath={`${item.href}/detail`}
        renderLink={renderLink}
      />,
    );
    const lit = screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(lit.map((link) => link.textContent)).toEqual([item.label]);
  });

  it("lights none for an address outside settings", () => {
    render(
      <SettingsNav
        groups={SINGLE_ORG_SETTINGS_NAV_GROUPS}
        activePath="/library"
        renderLink={renderLink}
      />,
    );
    expect(
      screen
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current")),
    ).toHaveLength(0);
  });
});

describe("isSettingsItemActive", () => {
  it.each([
    ["/settings/members", "/settings/members", true],
    ["/settings/members", "/settings/members/usr_1", true],
    ["/settings/members", "/settings/members-old", false],
    ["/settings/members", "/settings", false],
    ["/settings/members", null, false],
  ] as const)("%s at %s is %s", (href, path, expected) => {
    expect(isSettingsItemActive(href, path)).toBe(expected);
  });
});
