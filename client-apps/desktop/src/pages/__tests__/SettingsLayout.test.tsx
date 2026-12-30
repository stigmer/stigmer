/**
 * The Settings area the desktop app draws around every settings page: the
 * document's "Settings" heading for assistive technology (each page draws
 * its own visible heading through the kit), the area's list of pages beside
 * the page, lit on the page open, and a column wide enough for a settings
 * page's tables, the same frame as the web console's. In a phone-sized
 * window the list hides; every page but the landing then opens with a
 * "Settings" link back to the landing, which is the list.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@stigmer/react-sdk/console", async () => {
  const kit = await vi.importActual<typeof import("@stigmer/react-sdk/console")>("@stigmer/react-sdk/console");
  return { ...kit, useSettingsNavGroups: () => kit.SETTINGS_NAV_GROUPS };
});

import SettingsLayout from "../settings/SettingsLayout";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings" element={<SettingsLayout />}>
          <Route index element={<p>The landing</p>} />
          <Route path="members" element={<p>The members page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("SettingsLayout", () => {
  it("heads the document Settings for assistive technology and holds the matched page in the wide column", () => {
    renderAt("/settings/members");
    const heading = screen.getByRole("heading", { level: 1, name: "Settings" });
    expect(heading.className).toContain("stg:sr-only");
    const column = screen.getByText("The members page").parentElement as HTMLElement;
    expect(column.className).toContain("stg:max-w-7xl");
  });

  it("lists the settings pages beside the page, the open one lit, as router links", () => {
    renderAt("/settings/members");
    const list = screen.getByRole("navigation", { name: "Settings" });
    const lit = within(list)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(lit.map((link) => link.getAttribute("href"))).toEqual(["/settings/members"]);
  });

  it("opens a page with a link back to the list, and the landing with none", () => {
    const { unmount } = renderAt("/settings/members");
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
    unmount();
    renderAt("/settings");
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });
});
