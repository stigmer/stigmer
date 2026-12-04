// What a stack's children look like once the stack is a flex column
// (stigmer/stigmer#3581), in a real Chromium against the shipped stylesheet:
// a column stretches its children, so a control drawn at its own width (a
// segmented choice, a file link) keeps that width, and a box whose browser
// margin a block parent used to collapse (a step's <pre>, a command, a
// connected app's fields) keeps the room it had: 12px from a part, 12px
// between two boxes, and at an edge 12px a host's own margin still swallows.
// Only a real layout engine resolves stretch, line boxes and margins.

import "../../dist/styles.css";

import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import type { ReactElement } from "react";
import { CadenceField } from "../routine/CadenceField.js";
import { ChoiceGroup } from "../internal/form/index.js";
import { ResultView } from "../run/ResultView.js";
import { FilePathLink } from "../run/FilePathLink.js";
import { ToolCallDetail } from "../run/ToolCallDetail.js";
import { ToolArgsView } from "../run/ToolArgsView.js";
import { McpToolDetail } from "../run/McpToolDetail.js";
import { toolUse } from "../run/__tests__/__fixtures__/fold-values.js";

afterEach(() => {
  cleanup();
  document.querySelectorAll(".stgm").forEach((node) => node.remove());
});

/** A 600px kit pane in the page, the width a settings form gives a field. */
function pane(): HTMLDivElement {
  const node = document.createElement("div");
  node.className = "stgm";
  node.style.width = "600px";
  document.body.appendChild(node);
  return node;
}

const width = (node: Element) => node.getBoundingClientRect().width;

/** Where each box sits in a step's opened body, a block that holds its margins (its own formatting context). */
function inStepBody(part: ReactElement) {
  const { container } = render(<div style={{ contain: "layout" }}>{part}</div>, { container: pane() });
  const body = container.firstElementChild as HTMLElement;
  const boxes = [...body.querySelectorAll("pre, dl")].map((box) => box.getBoundingClientRect());
  return { body: body.getBoundingClientRect(), boxes, root: body };
}

/** A part between two of a host's paragraphs whose margins are `margin`px. */
function betweenHostLines(part: ReactElement, margin: number) {
  const line = { margin: `${margin}px 0` };
  const { container } = render(
    <div style={{ contain: "layout" }}>
      <p style={line}>Above</p>
      {part}
      <p style={line}>Below</p>
    </div>,
    { container: pane() },
  );
  const [above, below] = [...container.querySelectorAll("p")].filter((p) => p.textContent === "Above" || p.textContent === "Below");
  const boxes = [...container.querySelectorAll("pre, dl")];
  const first = boxes[0].getBoundingClientRect();
  const last = boxes[boxes.length - 1].getBoundingClientRect();
  return { above: first.top - above.getBoundingClientRect().bottom, below: below.getBoundingClientRect().top - last.bottom };
}

const command = { command: "npm test -- --run" };

describe("a stack's children keep their own width", () => {
  it("draws the cadence's segmented choice at its own width, not the field's", () => {
    const own = render(
      <ChoiceGroup
        aria-label="Alone"
        value="daily"
        onChange={() => {}}
        options={[
          { value: "hourly", label: "Hourly" },
          { value: "daily", label: "Daily" },
          { value: "weekly", label: "Weekly" },
          { value: "monthly", label: "Monthly" },
          { value: "custom", label: "Custom cron" },
        ]}
      />,
      { container: pane() },
    );
    const alone = width(own.getByRole("radiogroup", { name: "Alone" }));
    const { getByRole } = render(
      <CadenceField value={{ kind: "daily", hour: 9, minute: 0 }} onChange={() => {}} timeZone="Asia/Kolkata" />,
      { container: pane() },
    );
    expect(alone).toBeLessThan(500);
    expect(width(getByRole("radiogroup", { name: "Cadence" }))).toBe(alone);
  });

  it("draws a read's file link at its own width, not the result's", () => {
    const own = render(<FilePathLink path="src/billing/invoice.ts" className="stg:text-xs" />, { container: pane() });
    const alone = width(own.getByRole("button"));
    const { getByRole } = render(
      <ResultView view={{ type: "file", path: "src/billing/invoice.ts", content: "export const total = 1;\n", truncated: false }} />,
      { container: pane() },
    );
    expect(alone).toBeLessThan(300);
    expect(width(getByRole("button", { name: /invoice\.ts/ }))).toBe(alone);
  });
});

describe("a step's box keeps the room its margin gave it", () => {
  it("draws a shell call that failed to start 12px from the body's edges and 12px from its command", () => {
    const { body, boxes } = inStepBody(
      <ToolCallDetail toolUse={toolUse({ name: "execute", input: command, result: "spawn npm ENOENT", isError: true, background: { state: "failed_to_start", output: "spawn npm ENOENT" } })} />,
    );
    const [commandBox, error] = boxes;
    expect(commandBox.top - body.top).toBe(12);
    expect(error.top - commandBox.bottom).toBe(12);
    expect(body.bottom - error.bottom).toBe(12);
  });

  it("draws a search's matches 12px under the query its line had to cut", () => {
    const { root, boxes } = inStepBody(
      <ToolCallDetail
        primaryArgTruncated
        toolUse={toolUse({ name: "Glob", input: { pattern: "a-very-long-search-pattern-that-the-line-cut" }, result: "src/a.ts\nsrc/b.ts" })}
      />,
    );
    const query = root.querySelector("code")!.getBoundingClientRect();
    expect(boxes[0].top - query.bottom).toBe(12);
  });

  it("draws a command alone 12px from what is beside it, and lets a host's own margin swallow that room", () => {
    const part = <ToolArgsView toolName="execute" args={command} />;
    expect(betweenHostLines(part, 0)).toEqual({ above: 12, below: 12 });
    expect(betweenHostLines(part, 16)).toEqual({ above: 16, below: 16 });
  });

  it("draws a connected app's fields 12px from what is beside them, and lets a host's own margin swallow that room", () => {
    const part = <McpToolDetail toolUse={toolUse({ name: "create_issue", mcpServerName: "linear", input: { title: "Rounding" }, result: "Created BILL-219" })} />;
    expect(betweenHostLines(part, 0)).toEqual({ above: 12, below: 12 });
    expect(betweenHostLines(part, 16)).toEqual({ above: 16, below: 16 });
  });
});
