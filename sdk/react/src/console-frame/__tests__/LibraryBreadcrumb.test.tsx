/**
 * The Library's trail, for each kind: nothing on the home or a section's
 * list (the tab row says where you are), and "Library / <section> /
 * <the page's words>" on a thing's own page and on a new or upload page,
 * the section named as the tab row names it (Plugins included) and linked
 * to its list. Until a page sets its words, the address's last part stands.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import {
  LibraryBreadcrumbProvider,
  useBreadcrumbOverride,
} from "../../library/LibraryBreadcrumbContext";
import type { RenderSidebarLink } from "../../sidebar/types";
import { LibraryBreadcrumb } from "../LibraryBreadcrumb";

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

function PageWords({ words }: { words: string }) {
  const { setLabel } = useBreadcrumbOverride();
  useEffect(() => {
    setLabel(words);
    return () => setLabel(null);
  }, [setLabel, words]);
  return null;
}

function renderTrail(pathname: string, words?: string) {
  function Providers({ children }: { children: ReactNode }) {
    return <LibraryBreadcrumbProvider>{children}</LibraryBreadcrumbProvider>;
  }
  return render(
    <>
      {words !== undefined && <PageWords words={words} />}
      <LibraryBreadcrumb pathname={pathname} renderLink={renderLink} />
    </>,
    { wrapper: Providers },
  );
}

function trail(): string[] {
  const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
  return within(nav)
    .getAllByRole("listitem")
    .map((item) => item.textContent?.replace(/^\//, "") ?? "");
}

describe("LibraryBreadcrumb", () => {
  it.each([
    "/library",
    "/library/agents",
    "/library/skills",
    "/library/plugins",
    "/library/routines",
    "/library/environments",
    "/library/files",
    "/library/plugins?add=mcp-server",
  ])("draws nothing on %s, which the tab row names", (pathname) => {
    renderTrail(pathname);
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
  });

  it.each([
    [
      "/library/agents/acme/ledger-reviewer",
      "Ledger reviewer",
      "Agents",
      "/library/agents",
    ],
    [
      "/library/skills/acme/close-the-books",
      "Close the books",
      "Skills",
      "/library/skills",
    ],
    [
      "/library/plugins/acme/netsuite",
      "NetSuite",
      "Plugins",
      "/library/plugins",
    ],
    [
      "/library/routines/acme/month-end",
      "Month end",
      "Routines",
      "/library/routines",
    ],
    [
      "/library/environments/acme/finance",
      "Finance",
      "Environments",
      "/library/environments",
    ],
  ])(
    "trails a thing's own page, %s",
    (pathname, words, section, sectionHref) => {
      renderTrail(pathname, words);
      expect(trail()).toEqual(["Library", section, words]);
      expect(
        screen.getByRole("link", { name: "Library" }).getAttribute("href"),
      ).toBe("/library");
      expect(
        screen.getByRole("link", { name: section }).getAttribute("href"),
      ).toBe(sectionHref);
      expect(screen.getByText(words).getAttribute("aria-current")).toBe("page");
    },
  );

  it.each([
    ["/library/agents/new", "New agent", "Agents"],
    ["/library/skills/new", "Upload skill", "Skills"],
    ["/library/routines/new", "New routine", "Routines"],
    ["/library/environments/new", "New environment", "Environments"],
    ["/library/plugins/upload", "Upload plugin", "Plugins"],
  ])("trails a new page, %s", (pathname, words, section) => {
    renderTrail(pathname, words);
    expect(trail()).toEqual(["Library", section, words]);
  });

  it("shows the address's last part until the page sets its words", () => {
    renderTrail("/library/agents/acme/ledger-reviewer");
    expect(trail()).toEqual(["Library", "Agents", "ledger-reviewer"]);
  });

  it("draws nothing under an address that is no section", () => {
    renderTrail("/library/unknown/acme/thing");
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
  });
});
