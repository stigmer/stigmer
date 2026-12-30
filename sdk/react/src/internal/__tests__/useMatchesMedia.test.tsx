/**
 * Pins `useMatchesMedia`: it reads whether the query matches the window,
 * follows the window as it changes, and on a server render (no window)
 * answers false, so the first paint draws the wide form.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { useMatchesMedia } from "../useMatchesMedia";

const PHONE = "(max-width: 639.98px)";

function Probe() {
  return <span>{useMatchesMedia(PHONE) ? "phone" : "wide"}</span>;
}

/** A window whose one query matches as `matches` says, with a change it can announce. */
function stubWindow(initial: boolean) {
  let matches = initial;
  const listeners = new Set<() => void>();
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      get matches() {
        return query === PHONE && matches;
      },
      addEventListener: (_: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        listeners.delete(listener),
    })),
  );
  return {
    resize(next: boolean) {
      matches = next;
      for (const listener of listeners) listener();
    },
    listening: () => listeners.size,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useMatchesMedia", () => {
  it("answers whether the query matches the window now", () => {
    stubWindow(true);
    render(<Probe />);
    expect(screen.getByText("phone")).toBeTruthy();
  });

  it("follows the window as it changes, and stops listening when unmounted", () => {
    const window = stubWindow(false);
    const { unmount } = render(<Probe />);
    expect(screen.getByText("wide")).toBeTruthy();
    act(() => window.resize(true));
    expect(screen.getByText("phone")).toBeTruthy();
    unmount();
    expect(window.listening()).toBe(0);
  });

  it("draws the wide form on a server render, where there is no window", () => {
    stubWindow(true);
    expect(renderToString(<Probe />)).toContain("wide");
  });
});
