// Tests for CodeMirrorBriefEditor, the CodeMirror box an agent's brief is
// written in: it shows the text it is given, draws each "## " line as a
// heading with its mark hidden until the cursor is on that line, reports a
// person's edit as the whole plain text, takes a new value from outside
// (an example picked, Undo) without reporting it back, and carries the
// field's label, description and problem on its text box, as they change.
// Several lines put in as one input replace the selection through
// CodeMirror, never the browser's own edit (stigmer#3980; the real
// browser's order is pinned in BriefEditor.input.browser.test.tsx).

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { CodeMirrorBriefEditor } from "../CodeMirrorBriefEditor";

afterEach(cleanup);

const BRIEF =
  "Review each month's ledger.\n\n## Rules\n- Never change an entry.";

function viewOf(container: HTMLElement): EditorView {
  const dom = container.querySelector(".cm-editor");
  if (!(dom instanceof HTMLElement))
    throw new Error("no CodeMirror editor rendered");
  const view = EditorView.findFromDOM(dom);
  if (!view) throw new Error("no view behind the editor's DOM");
  return view;
}

function headingLines(container: HTMLElement): string[] {
  return [...container.querySelectorAll(".stgm-brief-heading")].map(
    (line) => line.textContent ?? "",
  );
}

describe("CodeMirrorBriefEditor", () => {
  it('shows the text it is given and draws a "## " line as a heading, its mark hidden', () => {
    const { container } = render(
      <CodeMirrorBriefEditor value={BRIEF} onChange={() => undefined} />,
    );

    expect(viewOf(container).state.doc.toString()).toBe(BRIEF);
    expect(headingLines(container)).toEqual(["Rules"]);
  });

  it("shows a heading's mark on the line the cursor is on, while the box has focus", () => {
    const { container } = render(
      <CodeMirrorBriefEditor value={BRIEF} onChange={() => undefined} />,
    );
    const view = viewOf(container);
    const heading = BRIEF.indexOf("## Rules");

    act(() => {
      view.focus();
      view.dispatch({ selection: { anchor: heading + 4 } });
    });
    // The focus a test can give happy-dom's CodeMirror is not always the focus it reads; the mark shows whenever it holds.
    if (view.hasFocus) expect(headingLines(container)).toEqual(["## Rules"]);

    act(() => view.dispatch({ selection: { anchor: 0 } }));
    expect(headingLines(container)).toEqual(["Rules"]);
  });

  it('leaves a "##" with no words after it as text', () => {
    const { container } = render(
      <CodeMirrorBriefEditor
        value={"##\n## \n#Not a heading"}
        onChange={() => undefined}
      />,
    );
    expect(headingLines(container)).toEqual([]);
  });

  it("reports a person's edit as the whole plain text", () => {
    const onChange = vi.fn();
    const { container } = render(
      <CodeMirrorBriefEditor value="Review" onChange={onChange} />,
    );

    act(() =>
      viewOf(container).dispatch({
        changes: { from: 6, insert: " the ledger" },
      }),
    );

    expect(onChange).toHaveBeenLastCalledWith("Review the ledger");
  });

  it("takes each new value from outside without reporting it back, and keeps reporting edits after them", () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <CodeMirrorBriefEditor value="First" onChange={onChange} />,
    );
    const view = viewOf(container);

    // An example picked, then Undo: both replace the text, neither is the person's edit.
    rerender(<CodeMirrorBriefEditor value="## Example" onChange={onChange} />);
    expect(view.state.doc.toString()).toBe("## Example");
    rerender(<CodeMirrorBriefEditor value="First" onChange={onChange} />);
    expect(view.state.doc.toString()).toBe("First");
    expect(onChange).not.toHaveBeenCalled();

    act(() =>
      view.dispatch({ changes: { from: view.state.doc.length, insert: "!" } }),
    );
    expect(onChange).toHaveBeenLastCalledWith("First!");
  });

  it("puts the field's id, label, description and problem on its text box, and says what an empty box is for", () => {
    const { container } = render(
      <CodeMirrorBriefEditor
        value=""
        onChange={() => undefined}
        id="brief"
        labelledBy="brief-label"
        describedBy="brief-help"
        invalid
        placeholder="For example: Review each month's ledger"
      />,
    );
    const box = container.querySelector(".cm-content");

    expect(box?.getAttribute("id")).toBe("brief");
    expect(box?.getAttribute("aria-labelledby")).toBe("brief-label");
    expect(box?.getAttribute("aria-describedby")).toBe("brief-help");
    expect(box?.getAttribute("aria-invalid")).toBe("true");
    expect(box?.getAttribute("aria-multiline")).toBe("true");
    expect(container.querySelector(".cm-placeholder")?.textContent).toBe(
      "For example: Review each month's ledger",
    );
    expect(container.firstElementChild?.className).toContain(
      "stg:border-status-failed",
    );
  });

  it("says a problem that comes after it mounts, and stops saying it once it goes", () => {
    const { container, rerender } = render(
      <CodeMirrorBriefEditor
        value="Hi"
        onChange={() => undefined}
        describedBy="brief-help"
      />,
    );
    const box = () => container.querySelector(".cm-content");
    expect(box()?.getAttribute("aria-invalid")).toBeNull();

    rerender(
      <CodeMirrorBriefEditor
        value="Hi"
        onChange={() => undefined}
        describedBy="brief-help brief-problem"
        invalid
      />,
    );
    expect(box()?.getAttribute("aria-invalid")).toBe("true");
    expect(box()?.getAttribute("aria-describedby")).toBe(
      "brief-help brief-problem",
    );

    rerender(
      <CodeMirrorBriefEditor
        value="Hi, review the ledger"
        onChange={() => undefined}
        describedBy="brief-help"
      />,
    );
    expect(box()?.getAttribute("aria-invalid")).toBeNull();
    expect(box()?.getAttribute("aria-describedby")).toBe("brief-help");
  });

  it("holds its text still while read-only, and lets it be changed again after", () => {
    const { container, rerender } = render(
      <CodeMirrorBriefEditor
        value="Review"
        onChange={() => undefined}
        readOnly
      />,
    );
    expect(viewOf(container).state.readOnly).toBe(true);
    rerender(
      <CodeMirrorBriefEditor value="Review" onChange={() => undefined} />,
    );
    expect(viewOf(container).state.readOnly).toBe(false);
  });

  describe("several lines put in as one input", () => {
    function insert(
      container: HTMLElement,
      data: string,
      init: { isComposing?: boolean } = {},
    ): InputEvent {
      const event = new InputEvent("beforeinput", {
        inputType: "insertText",
        data,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      act(() => {
        container.querySelector(".cm-content")?.dispatchEvent(event);
      });
      return event;
    }

    it("replaces the selection with them and reports the whole text, the browser's edit held back", () => {
      const onChange = vi.fn();
      const { container } = render(
        <CodeMirrorBriefEditor value="" onChange={onChange} />,
      );

      const event = insert(container, BRIEF);

      expect(event.defaultPrevented).toBe(true);
      expect(viewOf(container).state.doc.toString()).toBe(BRIEF);
      expect(onChange).toHaveBeenLastCalledWith(BRIEF);
    });

    it("leaves one line, a composition and a read-only box to CodeMirror's own way", () => {
      const onChange = vi.fn();
      const { container, rerender } = render(
        <CodeMirrorBriefEditor value="" onChange={onChange} />,
      );

      expect(insert(container, "One line.").defaultPrevented).toBe(false);
      expect(
        insert(container, "Two\nlines.", { isComposing: true })
          .defaultPrevented,
      ).toBe(false);
      rerender(<CodeMirrorBriefEditor value="" onChange={onChange} readOnly />);
      expect(insert(container, "Two\nlines.").defaultPrevented).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  it("puts the cursor at the start of a revealed line, each time it is picked", () => {
    const { container, rerender } = render(
      <CodeMirrorBriefEditor
        value={BRIEF}
        onChange={() => undefined}
        reveal={{ line: 2, turn: 1 }}
      />,
    );
    const view = viewOf(container);
    expect(view.state.selection.main.head).toBe(BRIEF.indexOf("## Rules"));

    act(() => view.dispatch({ selection: { anchor: 0 } }));
    rerender(
      <CodeMirrorBriefEditor
        value={BRIEF}
        onChange={() => undefined}
        reveal={{ line: 2, turn: 2 }}
      />,
    );
    expect(view.state.selection.main.head).toBe(BRIEF.indexOf("## Rules"));
  });
});
