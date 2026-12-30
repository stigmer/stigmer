/**
 * An area's tab row: the Library's six sections in order, each to its list,
 * the section the address sits in lit (a thing's own page lights its
 * section), and none lit on the Library's home.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { RenderSidebarLink } from "../../sidebar/types";
import { LIBRARY_SECTIONS } from "../areas";
import { ConsoleAreaTabs } from "../ConsoleAreaTabs";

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

function renderTabs(pathname: string) {
  render(
    <ConsoleAreaTabs
      tabs={LIBRARY_SECTIONS}
      pathname={pathname}
      ariaLabel="Library sections"
      renderLink={renderLink}
    />,
  );
  return within(
    screen.getByRole("navigation", { name: "Library sections" }),
  ).getAllByRole("link");
}

describe("ConsoleAreaTabs", () => {
  it("draws the Library's sections in order, each to its list", () => {
    expect(
      renderTabs("/library").map((tab) => [
        tab.textContent,
        tab.getAttribute("href"),
      ]),
    ).toEqual([
      ["Agents", "/library/agents"],
      ["Skills", "/library/skills"],
      ["Plugins", "/library/plugins"],
      ["Routines", "/library/routines"],
      ["Environments", "/library/environments"],
      ["Files", "/library/files"],
    ]);
  });

  it.each([
    ["/library/agents", "Agents"],
    ["/library/agents/acme/ledger-reviewer", "Agents"],
    ["/library/plugins/upload", "Plugins"],
    ["/library/files?folder=reports", "Files"],
  ])("lights the section %s sits in", (pathname, label) => {
    const lit = renderTabs(pathname).filter(
      (tab) => tab.getAttribute("aria-current") === "page",
    );
    expect(lit.map((tab) => tab.textContent)).toEqual([label]);
  });

  it("lights none on the Library's home", () => {
    expect(
      renderTabs("/library").filter((tab) => tab.getAttribute("aria-current")),
    ).toHaveLength(0);
  });
});
