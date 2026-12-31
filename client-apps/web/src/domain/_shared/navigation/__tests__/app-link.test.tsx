/**
 * Pins the web console's in-place link for the kit's parts: a real address,
 * so a modifier-click or a middle-click is the browser's own (a new tab),
 * and a plain click handed to the app's navigation, which draws the address
 * in place.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const navigate = vi.fn();
vi.mock("../app-navigation", () => ({ useAppNavigation: () => ({ navigate }) }));

import { useRenderAppLink } from "../app-link";

function Link() {
  const renderLink = useRenderAppLink();
  return renderLink({ href: "/sessions/ses_1", className: "the-kit-class", "aria-current": "page", children: "Open as a page" });
}

describe("useRenderAppLink", () => {
  beforeEach(() => navigate.mockClear());

  it("draws a link with the kit's address, class, current-page mark and contents", () => {
    render(<Link />);
    const link = screen.getByRole("link", { name: "Open as a page" });
    expect(link.getAttribute("href")).toBe("/sessions/ses_1");
    expect(link.className).toBe("the-kit-class");
    expect(link.getAttribute("aria-current")).toBe("page");
  });

  it("hands a plain click to the app's navigation, in place", () => {
    render(<Link />);
    const link = screen.getByRole("link", { name: "Open as a page" });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    fireEvent(link, click);
    expect(navigate).toHaveBeenCalledWith("/sessions/ses_1");
    expect(click.defaultPrevented).toBe(true);
  });

  it.each([
    ["Cmd", { metaKey: true }],
    ["Ctrl", { ctrlKey: true }],
    ["Shift", { shiftKey: true }],
    ["Alt", { altKey: true }],
    ["the middle button", { button: 1 }],
  ])("leaves a click with %s to the browser", (_, modifier) => {
    render(<Link />);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...modifier });
    fireEvent(screen.getByRole("link", { name: "Open as a page" }), click);
    expect(navigate).not.toHaveBeenCalled();
    expect(click.defaultPrevented).toBe(false);
  });
});
