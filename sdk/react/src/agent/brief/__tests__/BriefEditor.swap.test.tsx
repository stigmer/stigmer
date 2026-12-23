// Tests for the moment the plain box gives way to CodeMirror while a person
// is using it (stigmer#4080): the editor takes the focus, the cursor and the
// text the box held, and takes none of them when the box didn't have them.
// The editor's import is held until each test lets it finish, and the module
// is loaded afresh for each, because the loaded editor is shared state.

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, render, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { EditorView } from "@codemirror/view";
import type { BriefEditorProps } from "../BriefEditor";

let BriefEditor: typeof import("../BriefEditor").BriefEditor;
let finishImport: () => void;

beforeEach(async () => {
  vi.resetModules();
  const held = new Promise<void>((resolve) => (finishImport = resolve));
  vi.doMock("../CodeMirrorBriefEditor.js", async (importOriginal) => {
    await held;
    return importOriginal();
  });
  ({ BriefEditor } = await import("../BriefEditor"));
});

afterEach(cleanup);

/** A page holding the brief's text, as every caller of the box does. */
function renderPage(
  initial: string,
  props: Partial<BriefEditorProps> = {},
  strict = false,
) {
  const onChange = vi.fn<(value: string) => void>();
  function Page() {
    const [value, setValue] = useState(initial);
    return (
      <BriefEditor
        {...props}
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  const view = render(<Page />, strict ? { wrapper: StrictMode } : undefined);
  return { ...view, onChange, box: view.container.querySelector("textarea")! };
}

/** Lets the held import finish and waits for the editor to take the box's place. */
async function arrive(container: HTMLElement): Promise<void> {
  await act(async () => finishImport());
  await waitFor(() =>
    expect(container.querySelector(".cm-editor")).not.toBeNull(),
  );
}

/** The editor that has the focus: keys typed now go to it, at its cursor. */
function focusedEditor(): EditorView {
  const focused = document.activeElement as HTMLElement;
  expect(focused.classList.contains("cm-content")).toBe(true);
  return EditorView.findFromDOM(focused)!;
}

function type(text: string): void {
  const view = focusedEditor();
  act(() => view.dispatch(view.state.replaceSelection(text)));
}

describe("BriefEditor — the editor arrives while the plain box is in use", () => {
  it.each([false, true])(
    "keeps the focus, the cursor's place and every key (StrictMode: %s)",
    async (strict) => {
      const { container, box, onChange } = renderPage("Review.", {}, strict);
      box.focus();
      fireEvent.change(box, { target: { value: "Review the." } });
      box.setSelectionRange(10, 10);

      await arrive(container);
      type(" ledger");

      expect(onChange).toHaveBeenLastCalledWith("Review the ledger.");
    },
  );

  it("replaces what was selected, as Playwright's fill does after it selects the box's text", async () => {
    const { container, box, onChange } = renderPage("Old text");
    box.focus();
    box.select();

    await arrive(container);
    expect(onChange).not.toHaveBeenCalled();
    type("New text");

    expect(onChange).toHaveBeenLastCalledWith("New text");
  });

  it("keeps the direction of a selection made backwards", async () => {
    const { container, box } = renderPage("Review");
    // Unfocused: happy-dom says "selectionchange" in the middle of the
    // editor's own update, which a browser never does, and a focused
    // backward selection trips over that.
    box.setSelectionRange(1, 4, "backward");

    await arrive(container);

    const content = container.querySelector<HTMLElement>(".cm-content")!;
    const { anchor, head } =
      EditorView.findFromDOM(content)!.state.selection.main;
    expect([anchor, head]).toEqual([4, 1]);
  });

  it("reports text the box holds that the page was never told of", async () => {
    const { container, box, onChange } = renderPage("Review");
    box.focus();
    // Written past React, as before a server-rendered page has hydrated.
    box.value = "Review the ledger";

    await arrive(container);

    expect(onChange).toHaveBeenCalledExactlyOnceWith("Review the ledger");
    expect(focusedEditor().state.doc.toString()).toBe("Review the ledger");
  });

  it("does not count a Windows line ending as an edit", async () => {
    const { container, onChange } = renderPage("One\r\nTwo");

    await arrive(container);

    expect(onChange).not.toHaveBeenCalled();
  });

  it("leaves the focus where it is when the box didn't have it", async () => {
    const { container } = renderPage("Review");

    await arrive(container);

    expect(document.activeElement).toBe(document.body);
  });

  it("leaves the cursor where the person has it, not back at a line picked earlier", async () => {
    const text = "Intro\n## Rules\nRound.";
    const { container, box } = renderPage(text, {
      reveal: { line: 1, turn: 1 },
    });
    box.focus();
    box.setSelectionRange(2, 2);

    await arrive(container);

    expect(focusedEditor().state.selection.main.head).toBe(2);
  });
});
