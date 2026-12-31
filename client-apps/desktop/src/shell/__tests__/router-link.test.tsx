/**
 * Pins the desktop app's link renderer for the kit's frame parts: a
 * react-router link to the given address with the given classes, current
 * only when the kit says so. A `NavLink` would light `/library` on every
 * Library page by its own matching; the kit's word decides.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { renderRouterLink } from "../router-link";

function draw(current: "page" | undefined) {
  return render(
    <MemoryRouter initialEntries={["/library/agents"]}>
      {renderRouterLink({
        id: "library",
        href: "/library",
        active: current === "page",
        "aria-current": current,
        className: "the-area",
        children: "Library",
      })}
    </MemoryRouter>,
  );
}

describe("renderRouterLink", () => {
  it("draws a link to the address with the kit's classes", () => {
    draw(undefined);
    const link = screen.getByRole("link", { name: "Library" });
    expect(link.getAttribute("href")).toBe("/library");
    expect(link.className).toBe("the-area");
  });

  it("is current only when the kit says so, never by the router's own matching", () => {
    const { unmount } = draw(undefined);
    expect(screen.getByRole("link", { name: "Library" }).getAttribute("aria-current")).toBeNull();
    unmount();
    draw("page");
    expect(screen.getByRole("link", { name: "Library" }).getAttribute("aria-current")).toBe("page");
  });
});
