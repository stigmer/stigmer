// Structured answers come from the folded output event, not from looking
// for JSON in a message. The same thread the console uses draws the data,
// keeps preceding work and the outcome, and leaves ordinary Markdown alone.
// The JSON replaces the closing message only when that message is the same
// data; prose stays, with the JSON under it, and Copy takes both.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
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

/** A finished turn that closed on `text` and returned the data. */
const answered = (text: string) =>
  turnsOf(user(R, "Review"), status(R, "running"), said(R, 0, text), structured, status(R, "completed"));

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

  it("shows the scores once, on the JSON answer, when the agent wrote no text message", () => {
    const never = () => new Promise<never>(() => {});
    const client = {
      score: { listBySession: never },
      session: { get: never },
      eval: { listCasesBySession: never },
      identityAccount: { whoAmI: never },
    };
    const turns = turnsOf(user(R, "Review"), status(R, "running"), structured, status(R, "completed"));
    render(
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={client as never}>
          <MessageThread turns={turns} runScores />
        </StigmerContext.Provider>
      </FetchCacheContext.Provider>,
    );
    const answer = screen.getByRole("article", { name: "AI response" });
    expect(within(answer).getByRole("region", { name: "Structured output JSON" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Good answer" })).toEqual([
      within(answer).getByRole("button", { name: "Good answer" }),
    ]);
  });

  it.each([
    ["the same data in another key order", JSON.stringify({ options: output.options, findings: output.findings })],
    ["one fenced JSON block", `\`\`\`json\n${formatted}\n\`\`\``],
  ])("draws the data once when the closing message is only %s", (_name, text) => {
    render(<MessageThread turns={answered(text)} />);
    const answer = screen.getByRole("article", { name: "AI response" });
    expect(answer.textContent).toBe(`Structured output${formatted}`);
  });

  it.each([
    ["holds the JSON in a fence", `I **skipped** the tests; two findings below.\n\n\`\`\`json\n${formatted}\n\`\`\``],
    ["is plain prose the data was extracted from", "I **skipped** the tests; `invoiceTotal` is not approved."],
    ["is JSON with other values", JSON.stringify({ ...output, options: [1], note: "**skipped**" })],
    ["is a JSON list where the data is an object", JSON.stringify(["**skipped**", output])],
  ])("keeps a closing message that %s, with the data under it, and copies both", (_name, text) => {
    const clipboard = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText: clipboard } });
    render(<MessageThread turns={answered(text)} />);

    const answer = screen.getByRole("article", { name: "AI response" });
    const prose = within(answer).getByText("skipped");
    const block = within(answer).getByRole("region", { name: "Structured output JSON" });
    expect(prose.tagName).toBe("STRONG");
    expect(block.textContent).toBe(formatted);
    expect(prose.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(within(answer).getByRole("button", { name: "Copy message" }));
    expect(clipboard).toHaveBeenCalledExactlyOnceWith(`${text}\n\n\`\`\`json\n${formatted}\n\`\`\``);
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
