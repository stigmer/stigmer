/**
 * The brief box keeps exactly the text a single input puts in it. Dictation,
 * a text expander, an input method's commit and Playwright's `fill` each put
 * several lines in as one `insertText`; arriving in the empty box after
 * CodeMirror has placed its cursor ahead of the placeholder, the browser's
 * own edit leaves the placeholder line's break behind the text, which
 * CodeMirror reads as one more, empty line (stigmer#3980: the New agent
 * page's box drawn a line too tall). Pinned in a real browser, through
 * Chromium's own `Input.insertText`, at the order that left the line.
 */
import "../../../../dist/styles.css";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { commands } from "@vitest/browser/context";
import { useState } from "react";
import { CodeMirrorBriefEditor } from "../CodeMirrorBriefEditor.js";

declare module "@vitest/browser/context" {
  interface BrowserCommands {
    /** Puts text into the focused element as one input (`vitest.a11y.config.ts`). */
    insertText: (text: string) => Promise<void>;
  }
}

afterEach(cleanup);

const BRIEF =
  "Review each month's ledger.\n\n## Rules\n- Never change an entry. Ask first.\n\n## What you hand back\nA short list, largest first.";

/** Each frame CodeMirror needs to have read the selection and drawn its own. */
async function frames(n: number): Promise<void> {
  for (let i = 0; i < n; i += 1)
    await new Promise((resolve) => requestAnimationFrame(resolve));
}

function renderBox(): {
  readonly value: () => string;
  readonly content: HTMLElement;
} {
  let latest = "";
  function Box() {
    const [value, setValue] = useState("");
    latest = value;
    return (
      <CodeMirrorBriefEditor
        value={value}
        onChange={setValue}
        labelledBy="brief"
        placeholder="For example: Review each month's ledger."
      />
    );
  }
  render(<Box />);
  return {
    value: () => latest,
    content: document.querySelector<HTMLElement>(".cm-content")!,
  };
}

describe("CodeMirrorBriefEditor: several lines put in as one input", () => {
  it("keeps exactly the text when it arrives after the box has placed its cursor", async () => {
    const box = renderBox();
    await frames(3);
    // As Playwright's fill selects it: every child of the box, then focus.
    const range = document.createRange();
    range.selectNodeContents(box.content);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    box.content.focus();
    await frames(5);

    await commands.insertText(BRIEF);
    await frames(3);

    expect(box.value()).toBe(BRIEF);
    expect(box.content.querySelectorAll(".cm-line")).toHaveLength(
      BRIEF.split("\n").length,
    );
  });

  it("puts the text where the cursor is in a box that already holds some", async () => {
    const box = renderBox();
    await frames(3);
    box.content.focus();
    await commands.insertText("First line.");
    await frames(3);
    await commands.insertText("\nSecond line.\nThird line.");
    await frames(3);

    expect(box.value()).toBe("First line.\nSecond line.\nThird line.");
  });
});
