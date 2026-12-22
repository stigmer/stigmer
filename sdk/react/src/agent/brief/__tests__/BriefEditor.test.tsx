// Tests for BriefEditor, the box an agent's brief is written in: until
// CodeMirror arrives it is the kit's plain text box with the same text, so
// the person can write at once and their words carry over; then it is the
// CodeMirror box, and a later box draws CodeMirror at once.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { BriefEditor } from "../BriefEditor";

afterEach(cleanup);

describe("BriefEditor", () => {
  it("is a plain text box holding the text until CodeMirror loads, then CodeMirror with the same text", async () => {
    const onChange = vi.fn();
    const { container } = render(<BriefEditor value="Review" onChange={onChange} placeholder="For example" invalid />);

    const box = container.querySelector("textarea");
    expect(box?.value).toBe("Review");
    expect(box?.getAttribute("placeholder")).toBe("For example");
    expect(box?.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(box!, { target: { value: "Review the ledger" } });
    expect(onChange).toHaveBeenLastCalledWith("Review the ledger");

    await waitFor(() => expect(container.querySelector(".cm-editor")).not.toBeNull());
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.querySelector(".cm-content")?.textContent).toBe("Review");
  });

  it("draws CodeMirror at once once it has loaded", () => {
    const { container } = render(<BriefEditor value="Review" onChange={() => undefined} />);
    expect(container.querySelector(".cm-editor")).not.toBeNull();
  });
});
