// Structured answers come from the folded output event, not from looking
// for JSON in a message. The same thread the console uses draws the data,
// keeps preceding work and the outcome, and leaves ordinary Markdown alone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MessageThread } from "../MessageThread.js";
import { ev, result, said, status, turnsOf, use, user } from "./__fixtures__/thread-events.js";

const R = "run_structured";
const output = {
  findings: [{ link: "https://example.com/review", name: "`invoiceTotal`", approved: false }],
  options: [1, null],
};
const formatted = JSON.stringify(output, null, 2);
const structured = ev(R, {
  case: "stigmerAgentStructuredOutput",
  value: { id: `${R}.output`, output },
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("structured answers in MessageThread", () => {
  it("shows the validated answer as open, highlighted, copyable JSON while keeping work and outcome", async () => {
    const clipboard = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText: clipboard } });
    const turns = turnsOf(
      user(R, "Review this design"),
      status(R, "running"),
      said(R, 0, "**Reviewing** the file"),
      use(R, "c1", "read_file", { path: "invoice.ts" }),
      result(R, "c1", "read"),
      said(R, 1, JSON.stringify(output)),
      structured,
      status(R, "completed"),
    );
    render(<MessageThread turns={turns} turnOutcome={() => <div>Made: report.json</div>} />);

    const toggle = screen.getByRole("button", { name: "Structured output" });
    const block = screen.getByRole("region", { name: "Structured output JSON" });
    const answer = screen.getByRole("article", { name: "AI response" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(block.textContent).toBe(formatted);
    expect(block.querySelector(".hljs-attr")).toBeTruthy();
    expect(within(answer).queryByRole("link")).toBeNull();
    expect(within(answer).queryByText(JSON.stringify(output))).toBeNull();
    expect(answer.compareDocumentPosition(screen.getByText("Made: report.json")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "Structured output JSON" })).toBeNull();
    fireEvent.click(within(answer).getByRole("button", { name: "Copy message" }));
    expect(clipboard).toHaveBeenCalledExactlyOnceWith(formatted);
    expect(await within(answer).findByRole("button", { name: "Copied" })).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.getByRole("region", { name: "Structured output JSON" }).textContent).toBe(formatted);

    fireEvent.click(screen.getByRole("button", { name: /^How it got there/ }));
    expect(screen.getByText("Reviewing").tagName).toBe("STRONG");
    expect(screen.getByText("invoice.ts")).toBeTruthy();
  });

  it("draws a structured answer even when the agent wrote no text message", () => {
    const turns = turnsOf(user(R, "Review"), status(R, "running"), structured, status(R, "completed"));
    render(<MessageThread turns={turns} />);
    expect(screen.getByRole("region", { name: "Structured output JSON" }).textContent).toBe(formatted);
    expect(screen.queryByRole("button", { name: /^How it got there/ })).toBeNull();
  });

  it("does not infer structured output from JSON-looking ordinary messages", () => {
    const turns = turnsOf(
      user(R, "Show an example"),
      status(R, "running"),
      said(R, 0, '**Example**: {"name":"`invoiceTotal`"}'),
      status(R, "completed"),
    );
    render(<MessageThread turns={turns} />);
    expect(screen.queryByRole("button", { name: "Structured output" })).toBeNull();
    expect(screen.getByText("Example").tagName).toBe("STRONG");
    expect(screen.getByText("invoiceTotal").tagName).toBe("CODE");
  });
});
