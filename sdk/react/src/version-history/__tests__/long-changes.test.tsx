/**
 * Pins how a long file's changes open: past 20 changed rows, at their first
 * 10 (a removed row kept with the added row that replaces it), with a button
 * that draws the rest and says how many; a file with 20 or fewer opens whole.
 * The same rule holds for a CSV's rows, a text's lines and a Markdown file.
 */
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FIRST_CHANGES, LONG_CHANGES, firstChanges } from "../diff-rows";
import { CsvDiff } from "../CsvDiff";
import { DiffViewer } from "../DiffViewer";
import {
  MarkdownDiff,
  firstMarkdownChanges,
  mergedMarkdown,
} from "../MarkdownDiff";

afterEach(cleanup);

const rows = (kinds: string) =>
  [...kinds].map((k) => ({
    kind: k === "+" ? "added" : k === "-" ? "removed" : "context",
  }));

describe("firstChanges", () => {
  it("keeps every row of a file with 20 changes or fewer", () => {
    const twenty = rows("+".repeat(LONG_CHANGES));
    expect(firstChanges(twenty, false)).toEqual({
      rows: twenty,
      shown: 20,
      rest: 0,
    });
  });

  it("cuts a longer one after its first 10 changes, the unchanged rows between them kept", () => {
    const long = rows(" +".repeat(23));
    const first = firstChanges(long, false);
    expect(first.rows).toHaveLength(2 * FIRST_CHANGES);
    expect(first).toMatchObject({ shown: 10, rest: 13 });
    expect(firstChanges(long, true)).toEqual({
      rows: long,
      shown: 23,
      rest: 0,
    });
  });

  it("keeps a removed row with the added row after it", () => {
    const first = firstChanges(rows("-+".repeat(12)), false);
    expect(first).toMatchObject({ shown: 10, rest: 14 });
    const paired = firstChanges(
      rows("+".repeat(9) + "-+" + "+".repeat(15)),
      false,
    );
    expect(paired.rows.at(-1)).toEqual({ kind: "added" });
    expect(paired).toMatchObject({ shown: 11, rest: 15 });
  });
});

const csv = (n: number, tag: string) =>
  [
    "number,name",
    ...Array.from({ length: n }, (_, i) => `${1000 + i},${tag} ${i}`),
  ].join("\n");

describe("a long CSV's changes", () => {
  it("open at their first changed rows, and Show draws the rest", () => {
    // 12 rows each replaced: 24 changed rows.
    render(<CsvDiff before={csv(12, "old")} after={csv(12, "new")} />);
    expect(
      screen.getAllByRole("row", { name: /^(Added|Removed) row/ }),
    ).toHaveLength(10);
    expect(
      screen.getByText(
        "The first 10 of 24 changed rows are drawn; unchanged runs stay folded.",
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Show the other 14 changed rows" }),
    );
    expect(
      screen.getAllByRole("row", { name: /^(Added|Removed) row/ }),
    ).toHaveLength(24);
    expect(
      screen.queryByRole("button", { name: /^Show the other/ }),
    ).toBeNull();
  });

  it("open whole at 20 changed rows or fewer", () => {
    render(<CsvDiff before={csv(10, "old")} after={csv(10, "new")} />);
    expect(
      screen.getAllByRole("row", { name: /^(Added|Removed) row/ }),
    ).toHaveLength(20);
    expect(
      screen.queryByRole("button", { name: /^Show the other/ }),
    ).toBeNull();
  });
});

describe("a long text's changes", () => {
  it("open at their first changed lines", () => {
    const before = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const after = Array.from({ length: 30 }, (_, i) =>
      i % 2 === 0 ? `line ${i} changed` : `line ${i}`,
    ).join("\n");
    const { container } = render(<DiffViewer source={{ before, after }} />);
    expect(container.textContent).not.toContain("line 28 changed");
    expect(
      screen.getByText(
        "The first 10 of 30 changed lines are drawn; unchanged runs stay folded.",
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Show the other 20 changed lines" }),
    );
    expect(container.textContent).toContain("line 28 changed");
  });
});

describe("a long Markdown file's changes", () => {
  const before = Array.from({ length: 24 }, (_, i) => `Paragraph ${i}.`).join(
    "\n\n",
  );
  const after = Array.from(
    { length: 24 },
    (_, i) => `Paragraph ${i}, reworded.`,
  ).join("\n\n");

  it("cut at the end of the block holding the 10th changed line", () => {
    const { text, marks } = mergedMarkdown(before, after);
    const first = firstMarkdownChanges(text, marks);
    expect(first.rest + first.shown).toBe(48);
    expect(first.shown).toBe(10);
    expect(first.text.endsWith("Paragraph 4, reworded.")).toBe(true);
  });

  it("ends the cut at the blank line after a block that runs on", () => {
    const longBefore = Array.from(
      { length: 24 },
      (_, i) => `Line ${i}.\nstill paragraph ${i}.`,
    ).join("\n\n");
    const longAfter = Array.from(
      { length: 24 },
      (_, i) => `Line ${i}, reworded.\nstill paragraph ${i}.`,
    ).join("\n\n");
    const { text, marks } = mergedMarkdown(longBefore, longAfter);
    const first = firstMarkdownChanges(text, marks);
    expect(first.shown).toBe(10);
    expect(first.text.endsWith("still paragraph 4.")).toBe(true);
  });

  it("open at their first changes, and Show draws the rest", () => {
    const { container } = render(
      <MarkdownDiff before={before} after={after} />,
    );
    expect(container.textContent).not.toContain("Paragraph 23, reworded.");
    fireEvent.click(
      screen.getByRole("button", { name: "Show the other 38 changed lines" }),
    );
    expect(container.textContent).toContain("Paragraph 23, reworded.");
  });
});
