// InlineEditTextarea's bounded read view (`collapsedHeight`): long text is
// clamped to the given height with a fade into the card and a "Show more"
// toggle beside the field, never inside its button (a button in a button);
// without the prop, or while editing, nothing is bounded. Overflow is mocked
// here because happy-dom measures no layout; the real clamp, the fade's colour
// and the card's border are pinned in a browser by
// long-text.layout.browser.test.tsx.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

let mockOverflowing = false;
vi.mock("../../internal/useIsOverflowing", () => ({
  useIsOverflowing: () => ({ ref: { current: null }, isOverflowing: mockOverflowing }),
}));

const { InlineEditTextarea } = await import("../InlineEditTextarea");

beforeEach(() => {
  mockOverflowing = false;
});
afterEach(cleanup);

const LONG = "A long set of instructions.\n".repeat(40);

describe("InlineEditTextarea bounded read view", () => {
  it("clamps long text with a fade into the card and Show more beside the field", () => {
    mockOverflowing = true;
    const { container } = render(
      <InlineEditTextarea value={LONG} onSave={async () => true} collapsedHeight="stg:max-h-48" />,
    );
    expect(container.querySelector(".stg\\:max-h-48.stg\\:overflow-hidden")).not.toBeNull();
    expect(container.querySelector("[data-bounded-fade='card']")).not.toBeNull();
    const more = screen.getByRole("button", { name: /Show more/ });
    expect(more.parentElement?.closest("button")).toBeNull();

    fireEvent.click(more);
    expect(screen.getByRole("button", { name: /Show less/ })).toBeTruthy();
    expect(container.querySelector(".stg\\:max-h-48")).toBeNull();
  });

  it("shows no toggle when the text fits", () => {
    render(<InlineEditTextarea value="Short." onSave={async () => true} collapsedHeight="stg:max-h-48" />);
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
  });

  it("bounds nothing without collapsedHeight", () => {
    mockOverflowing = true;
    const { container } = render(<InlineEditTextarea value={LONG} onSave={async () => true} />);
    expect(container.querySelector("[data-bounded-fade]")).toBeNull();
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
  });

  it("opens the editor unbounded when the bounded text is clicked", () => {
    mockOverflowing = true;
    const { container } = render(
      <InlineEditTextarea value={LONG} onSave={async () => true} collapsedHeight="stg:max-h-48" />,
    );
    const field = container.querySelector("button[type='button']");
    if (!(field instanceof HTMLElement)) throw new Error("no field");
    fireEvent.click(field);
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(container.querySelector(".stg\\:max-h-48")).toBeNull();
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
  });
});
