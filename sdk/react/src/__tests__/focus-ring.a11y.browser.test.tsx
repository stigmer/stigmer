// The kit's focus ring follows the keyboard, not every key (#3766), held in a
// real Chromium with real presses: a browser matches `:focus-visible` after a
// click as soon as any key is pressed, so clicking a switch and then pressing
// Shift, Cmd or a dictation hotkey drew a ring around it. With the provider's
// input-modality mark (`internal/input-modality.ts`) and the stylesheet's
// `focus-visible` variant and base rule (`styles.css`), a click followed by a
// modifier shows no ring, the kit's or the browser's; Tab or an arrow brings
// it back; a clicked text field keeps its ring, since it marks where the
// typing goes, and keeps it while a press inside it is held; a host's own
// control inside the provider keeps the browser's outline. The tracker's
// rules themselves are pinned in happy-dom by
// `internal/__tests__/input-modality.test.tsx`.

import "../../dist/styles.css";

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { userEvent } from "@vitest/browser/context";
import { useState } from "react";
import type { Stigmer } from "@stigmer/client";
import { StigmerProvider } from "../provider";
import { Switch } from "../switch/Switch";
import { TextInput } from "../internal/form/controls";

// The provider fetches the model registry on mount; a null credential keeps
// that waiting for a token, off the network.
const client = {
  baseUrl: "https://example.test",
  getAuthCredential: async () => null,
  fetch: (async () => {
    throw new Error("network disabled in test");
  }) as unknown as typeof globalThis.fetch,
} as unknown as Stigmer;

function Screen() {
  const [first, setFirst] = useState(false);
  const [second, setSecond] = useState(false);
  return (
    <div style={{ display: "flex", gap: 24, padding: 32 }}>
      <Switch checked={first} onCheckedChange={setFirst} aria-label="First" />
      <Switch checked={second} onCheckedChange={setSecond} aria-label="Second" />
      {/* A kit control with no ring classes of its own: only the browser draws its focus. */}
      <button type="button" className="stg:px-2">
        Plain
      </button>
      {/* The host's own control: no kit class, so the kit never styles its focus. */}
      <button type="button">Host</button>
      <TextInput aria-label="Name" />
      {/* Pressed without taking focus, as a combobox's option is. */}
      <button type="button" onMouseDown={(event) => event.preventDefault()}>
        Keeps focus
      </button>
    </div>
  );
}

function renderScreen() {
  return render(
    <StigmerProvider client={client}>
      <Screen />
    </StigmerProvider>,
  );
}

/** The kit's ring is a box shadow; the browser's own focus mark is an outline. */
function ringOf(element: Element): { shadow: string; outline: string } {
  const style = getComputedStyle(element);
  return { shadow: style.boxShadow, outline: style.outlineStyle };
}

const NO_RING = { shadow: "none", outline: "none" };

afterEach(() => {
  cleanup();
  (document.activeElement as HTMLElement | null)?.blur();
});

describe("the focus ring", () => {
  it("shows no ring on a clicked switch after Shift, though the browser now calls its focus visible", async () => {
    const { getByRole } = renderScreen();
    const toggle = getByRole("switch", { name: "First" });
    await userEvent.click(toggle);
    await userEvent.keyboard("{Shift}");
    expect(document.activeElement).toBe(toggle);
    expect(toggle.matches(":focus-visible")).toBe(true);
    expect(ringOf(toggle)).toEqual(NO_RING);
  });

  // Headless Chromium does not count Cmd or Control alone as keyboard use
  // (measured 2026-12-11, red only on Shift without the fix); a browser that
  // does is covered by the same mark, which these keys never clear.
  it.each(["{Meta}", "{Control}"])("shows no ring on a clicked switch after %s", async (key) => {
    const { getByRole } = renderScreen();
    const toggle = getByRole("switch", { name: "First" });
    await userEvent.click(toggle);
    await userEvent.keyboard(key);
    expect(document.activeElement).toBe(toggle);
    expect(document.documentElement.getAttribute("data-stgm-input")).toBe("pointer");
    expect(ringOf(toggle)).toEqual(NO_RING);
  });

  it("shows no browser outline on a clicked control with no ring of its own after Shift", async () => {
    const { getByRole } = renderScreen();
    const plain = getByRole("button", { name: "Plain" });
    await userEvent.click(plain);
    await userEvent.keyboard("{Shift}");
    expect(document.activeElement).toBe(plain);
    expect(plain.matches(":focus-visible")).toBe(true);
    expect(ringOf(plain).outline).toBe("none");
  });

  it("shows the ring after Tab", async () => {
    const { getByRole } = renderScreen();
    const first = getByRole("switch", { name: "First" });
    const second = getByRole("switch", { name: "Second" });
    await userEvent.click(first);
    await userEvent.keyboard("{Shift}");
    await userEvent.tab();
    expect(document.activeElement).toBe(second);
    expect(ringOf(second).shadow).not.toBe("none");
  });

  it("shows the ring after a click followed by an arrow key", async () => {
    const { getByRole } = renderScreen();
    const toggle = getByRole("switch", { name: "First" });
    await userEvent.click(toggle);
    expect(ringOf(toggle)).toEqual(NO_RING);
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(toggle);
    expect(ringOf(toggle).shadow).not.toBe("none");
  });

  it("shows the ring on a clicked text field", async () => {
    const { getByRole } = renderScreen();
    await userEvent.click(getByRole("switch", { name: "First" }));
    const field = getByRole("textbox", { name: "Name" });
    await userEvent.click(field);
    expect(document.activeElement).toBe(field);
    expect(ringOf(field).shadow).not.toBe("none");
  });

  it("keeps the ring on a focused text field while a press inside it is held", async () => {
    const { getByRole } = renderScreen();
    const field = getByRole("textbox", { name: "Name" });
    await userEvent.click(field);
    field.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(document.documentElement.getAttribute("data-stgm-input")).toBeNull();
    expect(ringOf(field).shadow).not.toBe("none");
    field.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(ringOf(field).shadow).not.toBe("none");
  });

  it("leaves the browser's outline on the host's own control, though pointer mode is on", async () => {
    const { getByRole } = renderScreen();
    await userEvent.click(getByRole("switch", { name: "First" }));
    await userEvent.keyboard("{Shift}");
    expect(document.documentElement.getAttribute("data-stgm-input")).toBe("pointer");
    // A host shortcut moving focus with no navigation key.
    const host = getByRole("button", { name: "Host" });
    host.focus();
    expect(host.matches(":focus-visible")).toBe(true);
    expect(ringOf(host).outline).not.toBe("none");
  });

  it("keeps the ring on a text field while something pressed beside it leaves its focus where it is", async () => {
    const { getByRole } = renderScreen();
    const field = getByRole("textbox", { name: "Name" });
    await userEvent.click(field);
    await userEvent.click(getByRole("button", { name: "Keeps focus" }));
    expect(document.activeElement).toBe(field);
    expect(ringOf(field).shadow).not.toBe("none");
  });
});
