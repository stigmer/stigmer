import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { TextContentRenderer } from "../TextContentRenderer";

afterEach(cleanup);

describe("TextContentRenderer — markdown", () => {
  const wrappedPlan = "```markdown\n# Plan\n\n1. First\n2. Second\n```";

  it("draws Rendered and Source as plain text tabs, the open one bright, with no rule (S50)", () => {
    render(<TextContentRenderer content={wrappedPlan} fileName="plan.md" />);
    const tablist = screen.getByRole("tablist", { name: "View mode" });
    expect(tablist.className).not.toContain("stg:bg-muted");
    expect(tablist.parentElement!.className).not.toContain("stg:border-b");
    const rendered = screen.getByRole("tab", { name: "Rendered" });
    expect(rendered.className).toContain("stg:text-foreground");
    expect(rendered.className).not.toContain("stg:shadow-sm");
    expect(screen.getByRole("tab", { name: "Source" }).className).toContain("stg:text-muted-foreground");
  });

  it("unwraps a model-wrapped ```markdown plan in the Rendered view", () => {
    const { container } = render(
      <TextContentRenderer content={wrappedPlan} fileName="plan.md" />,
    );

    // Rendered is the default tab: the heading/list render as real elements and
    // the plan is not trapped inside a single <pre>.
    expect(container.querySelector("h1")).not.toBeNull();
    expect(container.querySelector("ol")).not.toBeNull();
    expect(container.querySelector("pre")).toBeNull();
  });

  it("keeps the Source view byte-faithful to the stored file", () => {
    const { container } = render(
      <TextContentRenderer content={wrappedPlan} fileName="plan.md" />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Source" }));

    // Source shows the raw bytes — including the enclosing fence we hid in the
    // Rendered view — so a download/copy stays faithful to what the agent wrote.
    const pre = container.querySelector("pre");
    expect(pre).not.toBeNull();
    expect(pre!.textContent).toContain("```markdown");
  });

  it("leaves an already-rich markdown plan unchanged", () => {
    const { container } = render(
      <TextContentRenderer
        content={"# Plan\n\n- only step"}
        fileName="plan.md"
      />,
    );

    expect(container.querySelector("h1")).not.toBeNull();
    expect(container.querySelector("pre")).toBeNull();
  });

  it("syntax-highlights fenced code blocks via the shared seam", () => {
    const md = "# Notes\n\n```go\nfunc main() {}\n```\n";
    const { container } = render(
      <TextContentRenderer content={md} fileName="notes.md" />,
    );

    // Same shared `MARKDOWN_COMPONENTS.code` override the chat stream uses, so
    // the react-markdown file path colorizes code identically.
    const code = container.querySelector("code.hljs");
    expect(code).not.toBeNull();
    expect(
      container.querySelectorAll('span[class*="hljs-"]').length,
    ).toBeGreaterThan(0);
  });
});

describe("TextContentRenderer — truncation", () => {
  it("draws the truncation strip as the caution notice under the file", () => {
    render(<TextContentRenderer content="partial" fileName="log.txt" isTruncated />);

    const strip = screen.getByText(/Content was truncated/);
    expect(strip.className).toContain("stg:bg-status-degraded-subtle");
    expect(strip.className).toContain("stg:text-status-degraded");
    expect(strip.className).toContain("stg:border-t");
    expect(strip.className).not.toContain("warning");
  });

  it("draws no strip for a whole file", () => {
    render(<TextContentRenderer content="whole" fileName="log.txt" />);
    expect(screen.queryByText(/Content was truncated/)).toBeNull();
  });
});

describe("TextContentRenderer — JSON, YAML and code", () => {
  it("pretty-prints JSON and marks its tokens with the kit's one highlighter", () => {
    const { container } = render(<TextContentRenderer content={'{"mode": "fast", "retries": 3}'} fileName="config.json" />);
    expect(container.querySelectorAll("[data-line]").length).toBe(4);
    expect(container.querySelector(".hljs-number")?.textContent).toBe("3");
    expect(container.querySelector(".hljs-string")?.textContent).toBe('"fast"');
  });

  it("draws JSON that doesn't parse as written, still numbered", () => {
    const { container } = render(<TextContentRenderer content={'{"a": 1,'} fileName="broken.json" />);
    expect(container.querySelector("[data-line]")?.textContent).toContain('{"a": 1,');
  });

  it("marks a YAML file's keys and numbers each line", () => {
    const { container } = render(<TextContentRenderer content={"name: triage\nretries: 3"} fileName="agent.yaml" />);
    expect(container.querySelectorAll("[data-line]").length).toBe(2);
    expect(container.querySelector(".hljs-attr")?.textContent).toBe("name:");
  });

  it("highlights a script by its extension, keeping a string over two lines marked on both", () => {
    const { container } = render(
      <TextContentRenderer content={'import csv\nDOC = """one\ntwo"""'} fileName="scripts/lookup_account.py" />,
    );
    expect(screen.getByText("import").className).toContain("hljs-keyword");
    const rows = container.querySelectorAll("[data-line]");
    expect(rows.length).toBe(3);
    expect(rows[2].querySelector(".hljs-string")?.textContent).toBe('two"""');
  });

  it("draws a file with no grammar here flat, still numbered", () => {
    const { container } = render(<TextContentRenderer content={"plain words"} fileName="notes.txt" />);
    expect(container.querySelector(".hljs-keyword")).toBeNull();
    expect(container.querySelectorAll("[data-line]").length).toBe(1);
  });
});

describe("TextContentRenderer — CSV", () => {
  const CSV = ["vendor,account,name", ...Array.from({ length: 60 }, (_, i) => `Vendor ${i + 1},6410,"Travel, fares"`)].join("\n");

  it("draws a table with its header, row numbers and quoted commas kept in their cell", () => {
    render(<TextContentRenderer content={CSV} fileName="references/accounts.csv" />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Row", "vendor", "account", "name"]);
    const first = within(table).getAllByRole("row")[1]!;
    expect(within(first).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1", "Vendor 1", "6410", "Travel, fares"]);
  });

  it("shows the first 50 rows and offers the rest", () => {
    render(<TextContentRenderer content={CSV} fileName="accounts.csv" />);
    expect(screen.getByText("Showing 50 of 60 rows")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all 60" }));
    expect(screen.getAllByRole("row")).toHaveLength(61);
  });

  it("reads a doubled quote inside a quoted cell as one quote, and Windows line ends as one", () => {
    render(<TextContentRenderer content={'name,note\r\nAda,"said ""hi"""\r\nGrace,ok'} fileName="x.csv" />);
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1", "Ada", 'said "hi"']);
  });

  it("opens Source for a revealed line, and goes back to the table", () => {
    const { container } = render(<TextContentRenderer content={"a,b\n1,2"} fileName="x.csv" reveal={{ line: 2, nonce: 1 }} />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(container.querySelectorAll("[data-line]").length).toBe(2);
    fireEvent.click(screen.getByRole("tab", { name: "Table" }));
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("shows the file as written under Source", () => {
    const { container } = render(<TextContentRenderer content={"a,b\n1,2"} fileName="x.csv" />);
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    expect(screen.queryByRole("table")).toBeNull();
    expect(container.querySelectorAll("[data-line]").length).toBe(2);
  });
});

describe("TextContentRenderer — reveal (jump-to-line)", () => {
  let scrollIntoView: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    // happy-dom lacks a real scrollIntoView; the hook calls it optionally.
    scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView =
      scrollIntoView as unknown as typeof Element.prototype.scrollIntoView;
  });

  it("renders addressable lines and highlights the target row for plain text", () => {
    const { container } = render(
      <TextContentRenderer
        content={"one\ntwo\nthree"}
        fileName="notes.txt"
        reveal={{ line: 2, nonce: 1 }}
      />,
    );

    // Every line is addressable; exactly the target row carries the highlight.
    expect(container.querySelectorAll("[data-line]").length).toBe(3);
    const target = container.querySelector('[data-line="2"]');
    expect(target?.className).toContain("stg:bg-primary-subtle");
    expect(container.querySelectorAll(".stg\\:bg-primary-subtle").length).toBe(1);
  });

  it("does not highlight anything when the target line is out of range", () => {
    const { container } = render(
      <TextContentRenderer
        content={"one\ntwo"}
        fileName="notes.txt"
        reveal={{ line: 99, nonce: 1 }}
      />,
    );
    expect(container.querySelectorAll(".stg\\:bg-primary-subtle").length).toBe(0);
  });

  it("forces Markdown to its Source (line-faithful) view when revealing", () => {
    const { container } = render(
      <TextContentRenderer
        content={"# Heading\n\ntext"}
        fileName="doc.md"
        reveal={{ line: 1, nonce: 1 }}
      />,
    );
    // Source is line-numbered <pre>, not the rendered <h1>.
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector("pre")).not.toBeNull();
    expect(container.querySelector('[data-line="1"]')).not.toBeNull();
    // The Rendered/Source toggle is still offered.
    expect(screen.getByRole("tab", { name: "Source" })).toBeTruthy();
  });

  it("renders JSON raw (not reformatted) when revealing, so line numbers hold", () => {
    // Minified single-line JSON: pretty-printing would expand it to many lines
    // and shift line 1. Raw rendering keeps it one addressable row.
    const { container } = render(
      <TextContentRenderer
        content={'{"a":1,"b":2}'}
        fileName="data.json"
        reveal={{ line: 1, nonce: 1 }}
      />,
    );
    const rows = container.querySelectorAll("[data-line]");
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain('{"a":1,"b":2}');
  });

  it("scrolls the target line into view", () => {
    render(
      <TextContentRenderer
        content={"one\ntwo\nthree"}
        fileName="notes.txt"
        reveal={{ line: 3, nonce: 1 }}
      />,
    );
    expect(scrollIntoView).toHaveBeenCalled();
  });
});

describe("TextContentRenderer — a long file drawn a screen at a time", () => {
  it("draws a windowed file in one box the keyboard reaches, named by the file, and scrolls to a revealed line", async () => {
    const content = Array.from({ length: 4000 }, (_, i) => `row ${i + 1}`).join("\n");
    const { rerender } = render(<TextContentRenderer fileName="big.txt" content={content} windowed />);
    const box = await screen.findByLabelText("big.txt, its lines");
    expect(box.getAttribute("tabindex")).toBe("0");
    expect(within(box).getByText("row 1")).toBeTruthy();

    rerender(<TextContentRenderer fileName="big.txt" content={content} windowed reveal={{ line: 3200, nonce: 1 }} />);
    expect(screen.getByLabelText("big.txt, its lines")).toBeTruthy();
  });
});

describe("TextContentRenderer — a file's reading size", () => {
  const md = "# Chart of accounts\n\nHow Acme numbers its accounts.\n\n| Range | What |\n| --- | --- |\n| 1000 | Assets |\n";

  it("draws a dense file's text, tables and code at the scale's 12/16, with 28px table rows", () => {
    const { container } = render(<TextContentRenderer content={md} fileName="SKILL.md" dense />);
    expect(container.querySelector("p")!.className).toContain("stg:text-xs");
    expect(container.querySelector("h1")!.className).toContain("stg:text-sm");
    expect(container.querySelector("td")!.className).toContain("stg:py-1.5");
  });

  it("draws every block of a dense file at its reading size", () => {
    const all = "## Two\n\n### Three\n\n#### Four\n\n1. one\n2. two\n\n- a\n- b\n\n> quoted\n";
    const { container } = render(<TextContentRenderer content={all} fileName="notes.md" dense />);
    for (const tag of ["h3", "h4", "ol", "ul", "blockquote"]) {
      expect(container.querySelector(tag)!.className).toContain("stg:text-xs");
    }
    expect(container.querySelector("h2")!.className).toContain("stg:text-sm");
  });

  it("keeps chat's size when not dense", () => {
    const { container } = render(<TextContentRenderer content={md} fileName="SKILL.md" />);
    expect(container.querySelector("p")!.className).toContain("stg:text-sm");
    expect(container.querySelector("td")!.className).toContain("stg:py-2");
  });

  it("draws a dense CSV's table in the code face", () => {
    const { container } = render(<TextContentRenderer content={"number,name\n1000,Cash\n"} fileName="accounts.csv" dense />);
    expect(container.querySelector("table")!.className).toContain("stg:font-mono");
  });
});
