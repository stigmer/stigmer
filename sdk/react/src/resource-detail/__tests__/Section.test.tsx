/**
 * A section's content sits 16px inside its card, in line with its title,
 * so no section's words sit on its border: the body is wrapped in one
 * padded block under the header bar. `flush` hands the card's whole width
 * to content that draws its own edge (a table, a divided list, a box that
 * scrolls), rendered with no wrapper. The browser gallery's layout audit
 * (KIT-15) measures the result on every detail page; this pins the two
 * shapes it measures.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Section } from "../Section";

afterEach(cleanup);

describe("Section", () => {
  it("pads its content under the header bar by default", () => {
    render(
      <Section title="How runs went">
        <p>No graded runs in the last 30 days.</p>
      </Section>,
    );
    const words = screen.getByText("No graded runs in the last 30 days.");
    const body = words.parentElement;
    expect(body?.tagName).toBe("DIV");
    expect(body?.className).toBe("stg:p-4");
    expect(body?.parentElement?.tagName).toBe("SECTION");
  });

  it("renders flush content straight under the header bar, with no padding", () => {
    render(
      <Section title="Flagged runs" flush>
        <ul aria-label="Flagged runs">
          <li>acted-only-as-asked</li>
        </ul>
      </Section>,
    );
    const list = screen.getByRole("list", { name: "Flagged runs" });
    expect(list.parentElement?.tagName).toBe("SECTION");
    expect(list.parentElement?.querySelector(".stg\\:p-4")).toBeNull();
  });
});
