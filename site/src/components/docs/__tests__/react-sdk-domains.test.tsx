/**
 * `<ReactSdkDomains>`, the React SDK reference's table of domains, scrolls
 * sideways on a phone, so it is a scroll area like every other the site
 * draws: a Tab stop a keyboard can scroll to reach the right-hand columns,
 * with the site's scrollbar (lib/scroll-region.ts; stigmer#3701).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { SCROLL_REGION } from "@/lib/scroll-region";
import { ReactSdkDomains } from "../ReactSdkDomains";

afterEach(cleanup);

describe("ReactSdkDomains", () => {
  it("wraps its table in a scroll area: a Tab stop with the site's scrollbar", () => {
    const { container } = render(<ReactSdkDomains />);
    const area = container.querySelector("table")!.parentElement!;
    expect(area.getAttribute("tabindex")).toBe("0");
    expect(area.className).toContain("overflow-x-auto");
    expect(area.className).toContain(SCROLL_REGION.className);
  });
});
