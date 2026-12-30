/**
 * The Settings area's layout: the page in the wide frame under the
 * document's "Settings" heading for assistive technology, the list beside
 * it (hidden on a phone), and on every page but the landing a "Settings"
 * link back to the landing, drawn on a phone only, where the landing is the
 * list.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { RenderSidebarLink } from "../../sidebar/types";
import { SettingsArea } from "../SettingsArea";
import { SETTINGS_NAV_GROUPS } from "../settings-nav";

afterEach(cleanup);

const renderLink: RenderSidebarLink = ({
  id,
  href,
  children,
  active: _active,
  entry: _entry,
  ...rest
}) => (
  <a key={id} href={href} {...rest}>
    {children}
  </a>
);

function renderAt(path: string) {
  return render(
    <SettingsArea
      groups={SETTINGS_NAV_GROUPS}
      activePath={path}
      renderLink={renderLink}
    >
      <p>The page</p>
    </SettingsArea>,
  );
}

describe("SettingsArea", () => {
  it("holds the page in the wide frame under the document's Settings heading", () => {
    renderAt("/settings/members");
    const heading = screen.getByRole("heading", { level: 1, name: "Settings" });
    expect(heading.className).toContain("stg:sr-only");
    const frame = screen.getByText("The page").parentElement as HTMLElement;
    expect(frame.className).toContain("stg:max-w-7xl");
    expect(frame.contains(heading)).toBe(true);
  });

  it("lists the pages beside the page, hidden on a phone", () => {
    renderAt("/settings/members");
    expect(
      screen.getByRole("navigation", { name: "Settings" }).className,
    ).toContain("stg:max-sm:hidden");
  });

  it("opens a page with a way back to the list, on a phone only", () => {
    renderAt("/settings/members");
    const back = screen.getByRole("link", { name: "Settings" });
    expect(back.getAttribute("href")).toBe("/settings");
    expect(back.className).toContain("stg:sm:hidden");
  });

  it("draws no way back on the landing, which is the list", () => {
    renderAt("/settings");
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });
});
