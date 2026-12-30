/**
 * Pins the web console's one renderer for the kit frame's links: a Next.js
 * link with the kit's address, class and current-page mark around the kit's
 * contents.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderNextLink } from "../next-link";

describe("renderNextLink", () => {
  it("draws a link with the kit's address, class, current-page mark and contents", () => {
    render(
      <>
        {renderNextLink({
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

  it("marks no link current when the kit says it is not", () => {
    render(
      <>
        {renderNextLink({
          id: "models",
          href: "/models",
          active: false,
          "aria-current": undefined,
          className: "the-kit-class",
          children: "Models",
        })}
      </>,
    );
    expect(
      screen.getByRole("link", { name: "Models" }).hasAttribute("aria-current"),
    ).toBe(false);
  });
});
