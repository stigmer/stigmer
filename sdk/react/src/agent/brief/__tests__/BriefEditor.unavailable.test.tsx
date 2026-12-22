// Tests for BriefEditor when CodeMirror can't load (a chunk that fails to
// download): the box stays the kit's plain text box, so the person can
// still write, and the next box tries the import again. Its own file,
// because the editor's import is shared module state.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";

const tries = vi.hoisted(() => ({ count: 0 }));

vi.mock("../CodeMirrorBriefEditor.js", () => {
  tries.count += 1;
  throw new Error("the editor's chunk did not download");
});

import { BriefEditor, lineStart } from "../BriefEditor";

afterEach(cleanup);

/** Lets the rejected import settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("BriefEditor — CodeMirror can't load", () => {
  it("stays a plain text box the person can write in, and the next box tries again", async () => {
    const onChange = vi.fn();
    const first = render(<BriefEditor value="Review" onChange={onChange} />);
    await settle();

    const box = first.container.querySelector("textarea");
    expect(box?.value).toBe("Review");
    fireEvent.change(box!, { target: { value: "Review the ledger" } });
    expect(onChange).toHaveBeenLastCalledWith("Review the ledger");
    expect(first.container.querySelector(".cm-editor")).toBeNull();
    first.unmount();

    const triedBefore = tries.count;
    const second = render(
      <BriefEditor value="Review" onChange={() => undefined} />,
    );
    await settle();
    expect(second.container.querySelector("textarea")).not.toBeNull();
    expect(tries.count).toBeGreaterThan(triedBefore);
  });

  it("puts the cursor at the start of a revealed line in the plain box", async () => {
    const text = "Intro\n## Rules\nRound.";
    const view = render(
      <BriefEditor
        value={text}
        onChange={() => undefined}
        reveal={{ line: 1, turn: 1 }}
      />,
    );
    await settle();
    const box = view.container.querySelector("textarea")!;
    view.rerender(
      <BriefEditor
        value={text}
        onChange={() => undefined}
        reveal={{ line: 1, turn: 2 }}
      />,
    );
    expect(box.selectionStart).toBe(text.indexOf("## Rules"));
    expect(lineStart(text, 9)).toBe(text.length);
  });
});
