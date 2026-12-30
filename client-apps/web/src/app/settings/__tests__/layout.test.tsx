// ---------------------------------------------------------------------------
// The Settings area the web console draws around every settings page, and
// the loading state it shows between them
//
// The layout gives the document its "Settings" heading for assistive
// technology (each page draws its own visible heading through the kit), the
// area's list of pages beside the page, lit on the page open, and a column
// wide enough for a settings page's tables, the same frame as the desktop
// app's. On a phone the list hides; every page but the landing then opens
// with a "Settings" link back to the landing, which is the list. While the
// next settings page loads, the route shows the kit's settings skeleton: one
// busy region, named, as every settings page draws while it reads.
// ---------------------------------------------------------------------------

import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

const route = vi.hoisted(() => ({ path: "/settings/members" }));

vi.mock("next/navigation", () => ({ usePathname: () => route.path }));
vi.mock("@stigmer/react-sdk/console", async () => {
  const kit = await vi.importActual<typeof import("@stigmer/react-sdk/console")>("@stigmer/react-sdk/console");
  return { ...kit, useSettingsNavGroups: () => kit.SETTINGS_NAV_GROUPS };
});

import SettingsLayout from "../layout";
import SettingsLoading from "../loading";

describe("the settings layout", () => {
  function renderAt(path: string) {
    route.path = path;
    return render(
      <SettingsLayout>
        <p>The page</p>
      </SettingsLayout>,
    );
  }

  it("heads the document Settings for assistive technology and holds the page in the wide column", () => {
    renderAt("/settings/members");
    const heading = screen.getByRole("heading", { level: 1, name: "Settings" });
    expect(heading.className).toContain("stg:sr-only");
    const column = screen.getByText("The page").parentElement as HTMLElement;
    expect(column.className).toContain("stg:max-w-7xl");
    expect(column.contains(heading)).toBe(true);
  });

  it("lists the settings pages beside the page, the open one lit, hidden on a phone", () => {
    renderAt("/settings/members");
    const list = screen.getByRole("navigation", { name: "Settings" });
    expect(list.className).toContain("stg:max-sm:hidden");
    const lit = within(list)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(lit.map((link) => link.getAttribute("href"))).toEqual(["/settings/members"]);
  });

  it("opens a page with a link back to the list, drawn on a phone only", () => {
    renderAt("/settings/members");
    const back = screen.getByRole("link", { name: "Settings" });
    expect(back.getAttribute("href")).toBe("/settings");
    expect(back.className).toContain("stg:sm:hidden");
  });

  it("draws no link back on the landing, which is the list", () => {
    renderAt("/settings");
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });
});

describe("the settings loading state", () => {
  it("draws the settings skeleton: one busy region named for what loads", () => {
    const { container } = render(<SettingsLoading />);
    expect(container.querySelectorAll("[aria-busy='true']")).toHaveLength(1);
    expect(screen.getByText("Loading settings")).toBeTruthy();
  });
});
