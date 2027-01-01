/**
 * Pins a CSV's changes by rows (the header once, a replaced row beside its
 * replacement with the changed cells marked, unchanged runs folded and
 * opened) and a Markdown file's changes rendered (added blocks and removed
 * ones marked, the rest as written).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { CsvDiff, csvHeadersMatch, csvRows } from "../CsvDiff";
import { MarkdownDiff, mergedMarkdown } from "../MarkdownDiff";

afterEach(cleanup);

const vendors = (travel: string) =>
  ["vendor,account,name", ...Array.from({ length: 12 }, (_, i) => `Vendor ${i + 1},5110,Materials`), `CityCab,${travel}`, "Zeta,5120,Subcontractors"].join("\n");

describe("CsvDiff", () => {
  it("pairs a replaced row with the one sharing its first cell and marks the cells that changed", () => {
    const { head, rows } = csvRows(vendors("6400,Travel and meals"), vendors("6410,Travel"));
    expect(head).toEqual(["vendor", "account", "name"]);
    const changed = rows.filter((row) => row.kind !== "context");
    expect(changed.map((row) => [row.kind, row.row, row.mate?.[1]])).toEqual([
      ["removed", 13, "6410"],
      ["added", 13, "6400"],
    ]);
  });

  it("draws each replaced row just above its replacement, an unpaired added row keeping its place", () => {
    const { rows } = csvRows("a,b\nx,1\ny,1", "a,b\nw,0\nx,2\ny,2");
    expect(rows.map((row) => `${row.kind === "added" ? "+" : "-"}${row.cells[0]}`)).toEqual(["+w", "-x", "+x", "-y", "+y"]);
  });

  it("leaves a row with no row of the same first cell unpaired", () => {
    const { rows } = csvRows("a,b\nx,1", "a,b\ny,2");
    expect(rows.every((row) => row.mate === undefined)).toBe(true);
  });

  it("draws the header once, marks the changed cells, folds the unchanged rows and opens them", () => {
    const { container } = render(<CsvDiff before={vendors("6400,Travel and meals")} after={vendors("6410,Travel")} />);
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Change", "Row", "vendor", "account", "name"]);
    expect([...container.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["6400", "Travel and meals", "6410", "Travel"]);
    expect(screen.getByRole("row", { name: "Removed row 13" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "9 unchanged rows" }));
    expect(screen.getByText("Vendor 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /unchanged row/ })).toBeNull();
  });

  it("draws a single unchanged row outside the context rather than folding it", () => {
    render(<CsvDiff before={"a,b\n1,x\n2,x\n3,x\n4,x\n5,x"} after={"a,b\n1,x\n2,x\n3,x\n4,x\n5,y"} />);
    expect(screen.queryByRole("button", { name: /unchanged row/ })).toBeNull();
    // The header, the five rows' unchanged four and the changed one drawn twice.
    expect(screen.getAllByRole("row")).toHaveLength(7);
  });

  it("says whether two versions' headers match, so a changed header is drawn as lines", () => {
    expect(csvHeadersMatch("id,name\n1,a", "id,name\n1,b")).toBe(true);
    expect(csvHeadersMatch("id,name\n1,a", "id,title\n1,a")).toBe(false);
    expect(csvHeadersMatch("id,name\n1,a", "id,age,name\n1,30,a")).toBe(false);
  });
});

describe("MarkdownDiff", () => {
  const before = "---\nname: x\n---\n\n# Finding an account\n\n1. Look it up.\n2. If two fit, ask.\n";
  const after = "---\nname: x\n---\n\n# Finding an account\n\n1. Look it up.\n2. Run the script.\n3. If two fit, ask.\n";

  it("merges both versions' lines without their front matter, marking each changed line", () => {
    const { text, marks } = mergedMarkdown(before, after);
    expect(text).not.toContain("name: x");
    expect(text.trimStart().startsWith("# Finding an account")).toBe(true);
    expect([...marks.values()]).toEqual(["del", "ins", "ins"]);
  });

  it("tints the blocks that hold an added line, strikes the ones only removed, and leaves the rest as written", () => {
    const { container } = render(<MarkdownDiff before={before} after={after} />);
    const items = [...container.querySelectorAll("li")];
    expect(items.map((item) => [item.textContent, item.getAttribute("data-diff")])).toEqual([
      ["Look it up.", null],
      ["If two fit, ask.", "del"],
      ["Run the script.", "ins"],
      ["If two fit, ask.", "ins"],
    ]);
    expect(screen.getByRole("heading", { name: "Finding an account" }).getAttribute("data-diff")).toBeNull();
  });

  it("marks a table row and a paragraph the version added", () => {
    const { container } = render(
      <MarkdownDiff before={"| a | b |\n| - | - |\n| 1 | 2 |\n"} after={"| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n\nA new line.\n"} />,
    );
    expect(container.querySelector('tr[data-diff="ins"]')?.textContent).toBe("34");
    expect(container.querySelector('p[data-diff="ins"]')?.textContent).toBe("A new line.");
  });
});
