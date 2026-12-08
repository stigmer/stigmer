/**
 * The home page's code samples. The app excerpt (DropItIn) scrolls sideways
 * when a line is longer than the box, so it is a scroll area: a Tab stop a
 * keyboard can scroll, drawn with the site's scrollbar, as the docs' code
 * blocks are (lib/scroll-region.ts; stigmer#3384, stigmer#3701). The closing
 * terminal (FinalCTA) wraps a long command under itself instead, so it has
 * nothing to scroll and is no Tab stop, and it wraps only between words, so
 * a flag like `-m` is never split at its hyphen (stigmer#3704). jsdom has no layout: these hold the
 * classes and attributes; the built-site audit (test/site) holds that
 * nothing scrolls without the site's scrollbar on the built page.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { SCROLL_REGION } from "@/lib/scroll-region";
import { DropItIn } from "../DropItIn";
import { FinalCTA } from "../FinalCTA";

afterEach(cleanup);

function onlyPre(container: HTMLElement): HTMLPreElement {
  const areas = [...container.querySelectorAll("pre")];
  expect(areas).toHaveLength(1);
  return areas[0]!;
}

describe("the home page's code samples", () => {
  it("make the app excerpt a scroll area: a Tab stop with the site's scrollbar", () => {
    const pre = onlyPre(render(<DropItIn />).container);
    expect(pre.getAttribute("tabindex")).toBe("0");
    expect(pre.className).toContain("overflow-x-auto");
    expect(pre.className).toContain(SCROLL_REGION.className);
  });

  it("wrap the closing terminal's commands under themselves, with nothing to scroll and no Tab stop", () => {
    const pre = onlyPre(render(<FinalCTA />).container);
    expect(pre.getAttribute("tabindex")).toBeNull();
    expect(pre.className).not.toContain("overflow-x-auto");
    expect(pre.className).toContain("whitespace-pre-wrap");
    expect(pre.className).toContain("break-words");
    const rows = [...pre.querySelectorAll("code > div")];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.className).toContain("pl-[2ch]");
      expect(row.className).toContain("-indent-[2ch]");
      const prompt = row.querySelector('[aria-hidden="true"]');
      expect(prompt?.className).toContain("select-none");
    }
  });

  it("break the closing terminal's commands only between words, never inside a flag", () => {
    const pre = onlyPre(render(<FinalCTA />).container);
    for (const line of pre.querySelectorAll("[data-code-line]")) {
      const words = [...line.children];
      expect(words.map((word) => word.textContent).join(" ")).toBe(line.textContent);
      for (const word of words) {
        expect(word.className).toContain("whitespace-nowrap");
        expect(word.textContent).not.toContain(" ");
      }
    }
    expect([...pre.querySelectorAll("span.whitespace-nowrap")].map((word) => word.textContent)).toContain("-m");
  });
});
