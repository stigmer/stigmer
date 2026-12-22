// KIT-15's half for long text on a detail page, in a real layout engine: an
// agent's instructions (the owner's editable field and the reader's view) and
// any long field bounded the same way stop at their height with a fade and
// "Show more" under them, instead of running into the card's border; no line
// of the text meets the card's edge; and the fade ends in the card's own
// colour, light and dark, so it never reads as a darker band at the card's
// foot. Only a real browser measures overflow (`useIsOverflowing` reads 0
// under happy-dom), so only one can pin this.

import "../../../dist/styles.css";

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@vitest/browser/context";
import type { ReactNode } from "react";
import { InstructionsRead } from "../../agent/overview/AgentAnatomy.js";
import { Section } from "../../resource-detail/Section.js";
import { InlineEditTextarea } from "../InlineEditTextarea.js";

const LONG = Array.from(
  { length: 30 },
  (_, i) =>
    `${i + 1}. When a customer asks about an order, look it up by its number first, then answer with its status, its carrier and the date it should arrive.`,
).join("\n");

function inCard(mode: "light" | "dark", body: ReactNode): HTMLElement {
  const pane = document.createElement("div");
  pane.className = "stgm";
  pane.dataset["stgmColorMode"] = mode;
  pane.style.width = "720px";
  document.body.appendChild(pane);
  render(
    <Section title="Instructions" flush>
      <div className="stg:p-4">{body}</div>
    </Section>,
    { container: pane },
  );
  return pane;
}

/** A text line's rectangle cut to what its clipping ancestors (the clamp) let show; null when none of it shows. */
function shown(rect: DOMRect, node: Node, root: Element): DOMRect | null {
  let { top, bottom } = rect;
  for (let el = node.parentElement; el !== null && el !== root.parentElement; el = el.parentElement) {
    if (getComputedStyle(el).overflowY === "visible") continue;
    const clip = el.getBoundingClientRect();
    top = Math.max(top, clip.top);
    bottom = Math.min(bottom, clip.bottom);
  }
  return bottom - top > 0.5 ? new DOMRect(rect.left, top, rect.width, bottom - top) : null;
}

/** Every text line's visible rectangle under `element`. */
function textLines(element: Element): DOMRect[] {
  const lines: DOMRect[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if ((node.textContent ?? "").trim() === "") continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.width === 0 || rect.height === 0) continue;
      const visible = shown(rect, node, element);
      if (visible !== null) lines.push(visible);
    }
  }
  return lines;
}

/** The card the field sits in: the nearest ancestor with a border and a background. */
function card(pane: HTMLElement): HTMLElement {
  const text = pane.querySelector("pre, code, p");
  let node = text?.parentElement ?? null;
  while (node !== null && node !== pane) {
    const style = getComputedStyle(node);
    if (style.borderTopWidth !== "0px" && style.backgroundColor !== "rgba(0, 0, 0, 0)") return node;
    node = node.parentElement;
  }
  throw new Error("the field is not in a card");
}

/** The colour a `bg-gradient-to-t` starts from (its bottom). */
function fadeStart(fade: Element): string {
  const image = getComputedStyle(fade).backgroundImage;
  const start = /(oklch\([^)]*\)|rgba?\([^)]*\)|color\([^)]*\))/.exec(image)?.[1];
  if (start === undefined) throw new Error(`no gradient on the fade: ${image}`);
  return start;
}

async function expectBounded(pane: HTMLElement, what: string): Promise<void> {
  const more = await screen.findByRole("button", { name: "Show more" });
  expect(more, `${what}: "Show more" under the text`).toBeTruthy();

  // The last line that shows stops well inside the card: a clamp that cuts
  // text at the card's own edge is the fault, not a bound.
  const box = card(pane).getBoundingClientRect();
  const lowest = Math.max(...textLines(pane).map((line) => line.bottom));
  expect(box.bottom - lowest, `${what}: the last line shown is ${box.bottom - lowest}px from the card's border`).toBeGreaterThanOrEqual(12);

  const fade = pane.querySelector("[data-bounded-fade]");
  if (fade === null) throw new Error(`${what}: no fade at the bottom of the text`);
  expect(fadeStart(fade), `${what}: the fade ends in the card's colour`).toBe(getComputedStyle(card(pane)).backgroundColor);

  await userEvent.click(more);
  await screen.findByRole("button", { name: "Show less" });
  expect(pane.querySelector("[data-bounded-fade]"), `${what}: opened, the fade is gone`).toBeNull();
}

afterEach(() => {
  cleanup();
  document.querySelectorAll(".stgm").forEach((node) => node.remove());
});

describe("KIT-15 long text on a detail page fades with Show more inside its card", () => {
  for (const mode of ["light", "dark"] as const) {
    it(`the owner's editable field (${mode})`, async () => {
      const pane = inCard(
        mode,
        <InlineEditTextarea value={LONG} onSave={async () => true} collapsedHeight="stg:max-h-48" />,
      );
      await expectBounded(pane, `the editable field, ${mode}`);
    });

    it(`the reader's view of the instructions (${mode})`, async () => {
      const pane = inCard(mode, <InstructionsRead text={LONG} />);
      await expectBounded(pane, `the reader's view, ${mode}`);
    });
  }

  it("opens the editor from the bounded text, with the toggle outside the field's button", async () => {
    const pane = inCard("light", <InlineEditTextarea value={LONG} onSave={async () => true} collapsedHeight="stg:max-h-48" />);
    const more = await screen.findByRole("button", { name: "Show more" });
    expect(more.closest("button")?.parentElement?.closest("button")).toBeNull();
    const field = pane.querySelector("button[type='button']");
    if (!(field instanceof HTMLElement)) throw new Error("no field");
    await userEvent.click(field);
    expect(await screen.findByRole("textbox")).toBeTruthy();
  });
});
