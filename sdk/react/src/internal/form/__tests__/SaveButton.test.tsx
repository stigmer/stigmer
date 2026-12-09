/**
 * Pins the kit's one "Saved": Save reads "Saving…" and is held while the
 * write is in flight; once it lands a check and "Saved" stand in a status
 * region that was mounted before the words came, for SAVED_NOTICE_MS, then
 * Save comes back; a change takes "Saved" away at once.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { SAVED_NOTICE_MS, SaveButton, SavedNotice, useSavedNotice } from "../SaveButton";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SaveButton", () => {
  it("reads Save, then Saving… held while the write is in flight", () => {
    const onClick = vi.fn();
    const { rerender } = render(<SaveButton type="button" saving={false} saved={false} onClick={onClick} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(<SaveButton type="button" saving saved={false} onClick={onClick} />);
    const saving = screen.getByRole("button", { name: "Saving…" });
    expect((saving as HTMLButtonElement).disabled).toBe(true);
    expect(saving.getAttribute("aria-busy")).toBe("true");
  });

  it("puts Saved where the button was, in a status region mounted before the words", () => {
    const { rerender } = render(<SaveButton saving={false} saved={false} />);
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    rerender(<SaveButton saving={false} saved />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("Saved");
  });

  it("hands focus to Saved as the focused button leaves, and back to Save when it returns", () => {
    const { rerender } = render(<SaveButton type="button" saving={false} saved={false} />);
    screen.getByRole("button", { name: "Save" }).focus();
    rerender(<SaveButton type="button" saving={false} saved />);
    expect(document.activeElement).toBe(screen.getByRole("status"));
    rerender(<SaveButton type="button" saving={false} saved={false} />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" }));
  });

  it("leaves focus where the person moved it while Saved stood", () => {
    const { rerender } = render(
      <>
        <SaveButton type="button" saving={false} saved={false} />
        <input aria-label="elsewhere" />
      </>,
    );
    screen.getByRole("button", { name: "Save" }).focus();
    rerender(
      <>
        <SaveButton type="button" saving={false} saved />
        <input aria-label="elsewhere" />
      </>,
    );
    screen.getByRole("textbox", { name: "elsewhere" }).focus();
    rerender(
      <>
        <SaveButton type="button" saving={false} saved={false} />
        <input aria-label="elsewhere" />
      </>,
    );
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "elsewhere" }));
  });

  it("takes no focus when the button did not hold it, unless the form asks", () => {
    const { rerender } = render(<SaveButton type="button" saving={false} saved={false} />);
    rerender(<SaveButton type="button" saving={false} saved />);
    expect(document.activeElement).toBe(document.body);
    rerender(<SaveButton type="button" saving={false} saved focusSaved />);
    expect(document.activeElement).toBe(screen.getByRole("status"));
  });

  it("names its own act", () => {
    render(<SaveButton saving={false} saved={false} label="Save settings" />);
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDefined();
  });
});

describe("SavedNotice", () => {
  it("is an empty status region until saved", () => {
    const { rerender } = render(<SavedNotice saved={false} />);
    expect(screen.getByRole("status").textContent).toBe("");
    rerender(<SavedNotice saved />);
    expect(screen.getByRole("status").textContent).toBe("Saved");
  });
});

describe("useSavedNotice", () => {
  it("holds Saved for a few seconds, and a change takes it away at once", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSavedNotice());
    act(() => result.current.showSaved());
    expect(result.current.saved).toBe(true);
    act(() => vi.advanceTimersByTime(SAVED_NOTICE_MS - 1));
    expect(result.current.saved).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.saved).toBe(false);

    act(() => result.current.showSaved());
    act(() => result.current.clearSaved());
    expect(result.current.saved).toBe(false);
  });
});
