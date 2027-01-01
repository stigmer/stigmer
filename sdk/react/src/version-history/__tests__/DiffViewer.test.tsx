import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { DiffViewer } from "../DiffViewer";
import type { DiffHunk } from "../types";

afterEach(cleanup);

// A hunk exercising all three line types: an unchanged line, a removal, and an
// addition — so the single-gutter numbering can be checked per type.
const hunk: DiffHunk = {
  oldStart: 1,
  oldLines: 2,
  newStart: 1,
  newLines: 2,
  lines: [
    { type: "context", content: "keep", oldLineNumber: 1, newLineNumber: 1 },
    { type: "removed", content: "gone", oldLineNumber: 2 },
    { type: "added", content: "fresh", newLineNumber: 2 },
  ],
};

/** The first cell of a row is the (single) line-number gutter. */
function gutter(row: Element): string {
  return row.querySelectorAll("td")[0]?.textContent ?? "";
}

describe("DiffViewer — single-column gutter (Cursor-style)", () => {
  it("renders exactly one line-number column (3 cells per row, not 4)", () => {
    const { container } = render(<DiffViewer hunks={[hunk]} />);
    const firstRow = container.querySelector("tbody tr")!;
    // gutter + marker + content — the old+new pair is collapsed to one.
    expect(firstRow.querySelectorAll("td")).toHaveLength(3);
  });

  it("numbers each line from the side it belongs to (new for added/context, old for removed)", () => {
    const { container } = render(<DiffViewer hunks={[hunk]} />);
    const rows = Array.from(container.querySelectorAll("tbody tr"));

    // context "keep" → its new-file number
    expect(gutter(rows[0])).toBe("1");
    expect(rows[0].textContent).toContain("keep");

    // removed "gone" → its old-file number (it has no new-side number)
    expect(gutter(rows[1])).toBe("2");
    expect(rows[1].textContent).toContain("gone");

    // added "fresh" → its new-file number
    expect(gutter(rows[2])).toBe("2");
    expect(rows[2].textContent).toContain("fresh");
  });

  it("renders a 'No changes' status (no table) for empty hunks", () => {
    const { container } = render(<DiffViewer hunks={[]} />);
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).toContain("No changes");
  });
});

describe("DiffViewer — a whole-text diff", () => {
  const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
  const after = before.replace("line 10", "line 10 now").replace("line 12", "line twelve\nline twelve and a half");

  it("marks the changed words of a hunk's paired lines, in every host", () => {
    const { container } = render(
      <DiffViewer
        hunks={[
          {
            oldStart: 1,
            oldLines: 1,
            newStart: 1,
            newLines: 1,
            lines: [
              { type: "removed", content: "total is 12 items", oldLineNumber: 1 },
              { type: "added", content: "total is 14 items", newLineNumber: 1 },
            ],
          },
        ]}
      />,
    );
    expect([...container.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["12", "14"]);
  });

  it("numbers both sides, folds the long unchanged runs, and opens a fold on a click", () => {
    const { container, getByRole, queryByRole } = render(<DiffViewer source={{ before, after }} />);
    const firstRow = container.querySelector("tbody tr:not(:has(button))");
    expect(firstRow?.querySelectorAll("td")).toHaveLength(4);
    expect(getByRole("button", { name: "6 unchanged lines" })).toBeTruthy();
    expect(getByRole("button", { name: "5 unchanged lines" })).toBeTruthy();
    getByRole("button", { name: "6 unchanged lines" }).click();
    return Promise.resolve().then(() => {
      expect(queryByRole("button", { name: "6 unchanged lines" })).toBeNull();
      expect(container.textContent).toContain("line 1");
    });
  });

  it("draws the texts side by side, a changed line beside its partner and a filler beside a new one", () => {
    const { container } = render(<DiffViewer source={{ before, after }} layout="split" wrap={false} />);
    const changedRow = container.querySelector('td[aria-label="Removed line 10: line 10"]')?.closest("tr");
    expect(changedRow?.querySelector('td[aria-label="Added line 10: line 10 now"]')).toBeTruthy();
    const newRow = container.querySelector('td[aria-label="Added line 13: line twelve and a half"]')?.closest("tr");
    expect(newRow?.querySelector('td[aria-hidden="true"]')).toBeTruthy();
    expect(container.querySelector(".stg\\:whitespace-pre")).toBeTruthy();
  });

  it("opens a fold side by side, and highlights lines by their language", () => {
    const { container, getAllByRole } = render(
      <DiffViewer source={{ before: "# Title\n\na\nb\nc\nd\ne\nf\ng\nh", after: "# Title\n\na\nb\nc\nd\ne\nf\ng\nhh" }} layout="split" language="md" />,
    );
    getAllByRole("button")[0]!.click();
    return Promise.resolve().then(() => {
      expect(container.querySelector(".hljs-section")?.textContent).toBe("# Title");
    });
  });

  it("draws every line of two equal texts folded, with no 'No changes' status", () => {
    const text = Array.from({ length: 9 }, (_, i) => `same ${i}`).join("\n");
    const { getByRole, queryByRole } = render(<DiffViewer source={{ before: text, after: text }} lineNumbers={false} />);
    expect(getByRole("button", { name: "9 unchanged lines" })).toBeTruthy();
    expect(queryByRole("status")).toBeNull();
  });
});
