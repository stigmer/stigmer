/**
 * SCROLL_REGION, the props every scroll area on the site spreads, carries
 * all three things such an area needs: a Tab stop so a keyboard can scroll
 * it (stigmer#3384), its focus ring drawn inside the clip, and the site's
 * thin dark scrollbar rather than the browser's light one (stigmer#3701).
 */
import { describe, expect, it } from "vitest";
import { SCROLL_REGION } from "../scroll-region";

describe("SCROLL_REGION", () => {
  it("is a Tab stop", () => {
    expect(SCROLL_REGION.tabIndex).toBe(0);
  });

  it("draws its focus ring inside and the site's scrollbar", () => {
    const classes = SCROLL_REGION.className.split(" ");
    expect(classes).toContain("focus-visible:outline-offset-[-2px]");
    expect(classes).toContain("scrollbar-thin");
  });
});
