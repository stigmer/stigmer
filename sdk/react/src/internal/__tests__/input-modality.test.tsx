/**
 * Pins the input-modality tracker the kit's focus ring reads (#3766): a
 * pointer press marks the document (one made while a text field holds focus
 * only if it moves focus to a control), a navigation key or focus in a text
 * field clears the mark, a modifier alone or a chord leaves it, and several
 * providers share one counted set of listeners. The screen itself (no ring
 * after a click and Shift, a ring after Tab) is pinned in a real browser by
 * `src/__tests__/focus-ring.a11y.browser.test.tsx`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import type { Stigmer } from "@stigmer/client";
import { StigmerProvider } from "../../provider";
import { INPUT_MODALITY_ATTRIBUTE, installInputModality } from "../input-modality";

const mark = (): string | null => document.documentElement.getAttribute(INPUT_MODALITY_ATTRIBUTE);

function press(target: EventTarget = document.body): void {
  target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
}

function key(key: string, init: KeyboardEventInit = {}): void {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
}

function focusIn(target: Element): void {
  target.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
}

const uninstalls: Array<() => void> = [];

function install(): () => void {
  const uninstall = installInputModality();
  uninstalls.push(uninstall);
  return uninstall;
}

afterEach(() => {
  while (uninstalls.length > 0) uninstalls.pop()?.();
  document.documentElement.removeAttribute(INPUT_MODALITY_ATTRIBUTE);
  document.body.replaceChildren();
});

describe("installInputModality", () => {
  it("marks the document on a pointer press", () => {
    install();
    expect(mark()).toBeNull();
    press();
    expect(mark()).toBe("pointer");
  });

  it.each(["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", " ", "Escape", "Home", "End", "PageUp", "PageDown"])(
    "clears the mark on the navigation key %j",
    (name) => {
      install();
      press();
      key(name);
      expect(mark()).toBeNull();
    },
  );

  it("clears the mark on Shift+Tab, which moves focus back", () => {
    install();
    press();
    key("Tab", { shiftKey: true });
    expect(mark()).toBeNull();
  });

  it.each(["Shift", "Meta", "Control", "Alt", "CapsLock", "Fn", "a"])(
    "keeps the mark when %j is pressed alone",
    (name) => {
      install();
      press();
      key(name);
      expect(mark()).toBe("pointer");
    },
  );

  it.each([
    ["Cmd", { metaKey: true }],
    ["Control", { ctrlKey: true }],
    ["Alt", { altKey: true }],
  ] as const)("keeps the mark on a chord with %s, even of a navigation key", (_name, init) => {
    install();
    press();
    key("ArrowLeft", init);
    key("Tab", init);
    expect(mark()).toBe("pointer");
  });

  it("clears the mark when a text field takes focus, so a clicked field keeps its ring", () => {
    install();
    for (const make of [
      () => Object.assign(document.createElement("input"), { type: "text" }),
      () => Object.assign(document.createElement("input"), { type: "search" }),
      () => document.createElement("textarea"),
      () => document.createElement("select"),
      () => {
        const div = document.createElement("div");
        div.contentEditable = "true";
        return div;
      },
    ]) {
      const field = make();
      document.body.appendChild(field);
      press(field);
      expect(mark()).toBe("pointer");
      focusIn(field);
      expect(mark()).toBeNull();
    }
  });

  it("leaves no mark through a press made while a text field holds focus, inside it or on a combobox's option", () => {
    install();
    const field = Object.assign(document.createElement("input"), { type: "text" });
    const option = document.createElement("div");
    document.body.append(field, option);
    field.focus();
    for (const target of [field, option]) {
      press(target);
      expect(mark()).toBeNull();
      target.dispatchEvent(new Event("pointerup", { bubbles: true }));
      expect(document.activeElement).toBe(field);
      expect(mark()).toBeNull();
    }
  });

  it("clears the mark when a press ends with a text field still focused", () => {
    install();
    const field = Object.assign(document.createElement("input"), { type: "text" });
    document.body.appendChild(field);
    press();
    expect(mark()).toBe("pointer");
    field.focus();
    document.body.dispatchEvent(new Event("pointerup", { bubbles: true }));
    expect(mark()).toBeNull();
  });

  it("marks the document when a press moves focus from a text field to a control", () => {
    install();
    const field = Object.assign(document.createElement("input"), { type: "text" });
    const button = document.createElement("button");
    document.body.append(field, button);
    field.focus();
    press(button);
    expect(mark()).toBeNull();
    button.focus();
    expect(mark()).toBe("pointer");
    button.dispatchEvent(new Event("pointerup", { bubbles: true }));
    expect(mark()).toBe("pointer");
  });

  it("does not mark a control the keyboard focuses after a press whose release was never heard", () => {
    install();
    const field = Object.assign(document.createElement("input"), { type: "text" });
    const button = document.createElement("button");
    document.body.append(field, button);
    field.focus();
    press(field);
    key("a");
    focusIn(button);
    expect(mark()).toBeNull();
  });

  it("keeps the mark when a press ends on a pressed control", () => {
    install();
    const button = document.createElement("button");
    document.body.appendChild(button);
    press(button);
    button.focus();
    button.dispatchEvent(new Event("pointerup", { bubbles: true }));
    expect(mark()).toBe("pointer");
  });

  it("keeps the mark when a pressed control takes focus", () => {
    install();
    const controls = [
      document.createElement("button"),
      ...["checkbox", "radio", "button", "submit", "range", "color", "file"].map((type) =>
        Object.assign(document.createElement("input"), { type }),
      ),
    ];
    for (const control of controls) {
      document.body.appendChild(control);
      press(control);
      focusIn(control);
      expect(mark()).toBe("pointer");
    }
  });

  it("hears a press whose handler stops it from bubbling", () => {
    install();
    const button = document.createElement("button");
    button.addEventListener("pointerdown", (event) => event.stopPropagation());
    document.body.appendChild(button);
    press(button);
    expect(mark()).toBe("pointer");
  });

  it("shares one set of listeners: the last uninstall removes them and the mark", () => {
    const first = install();
    const second = install();
    press();
    first();
    expect(mark()).toBe("pointer");
    key("Tab");
    expect(mark()).toBeNull();
    press();
    expect(mark()).toBe("pointer");
    second();
    expect(mark()).toBeNull();
    press();
    expect(mark()).toBeNull();
  });

  it("counts an uninstall called twice once", () => {
    const first = install();
    install();
    first();
    first();
    press();
    expect(mark()).toBe("pointer");
  });

  it("does nothing before it is installed", () => {
    press();
    expect(mark()).toBeNull();
  });
});

describe("StigmerProvider", () => {
  // The provider fetches the model registry on mount; a null credential keeps
  // that waiting for a token, off the network (as portal-container.test.tsx).
  const client = {
    baseUrl: "https://example.test",
    getAuthCredential: async () => null,
    fetch: (async () => {
      throw new Error("network disabled in test");
    }) as unknown as typeof globalThis.fetch,
  } as unknown as Stigmer;

  it("tracks the input modality while mounted, shared by every provider on the page", () => {
    const one = render(<StigmerProvider client={client}>one</StigmerProvider>);
    const two = render(<StigmerProvider client={client}>two</StigmerProvider>);
    press();
    expect(mark()).toBe("pointer");
    one.unmount();
    key("Escape");
    press();
    expect(mark()).toBe("pointer");
    two.unmount();
    expect(mark()).toBeNull();
    press();
    expect(mark()).toBeNull();
  });
});
