// KIT-15's half for the row under an answer, in a real layout engine: what
// the scores open there (the "Make a test case" panel, the note a thumb
// asks for, a flagged run's reasons) opens in its own room under the chip
// line and pushes the next message down, so no text line of the answer or
// of the message after it meets what opened; and the row stays shown once
// the pointer and the focus leave it, since what opened is being read.
// Only a real browser lays the row out, so only one can pin it.

import "../../../dist/styles.css";

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@vitest/browser/context";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ScoreSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { CriterionResult, ScoreSource, ScoreState } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { ScoreListSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { buildScoreProto, type ScoreInput, type Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { RunScores } from "../../score/RunScores.js";
import { RunScoresProvider } from "../../score/RunScoresContext.js";
import { MessageEntry } from "../MessageEntry.js";

const RUN = create(RunSchema, {
  metadata: { id: "run_1", org: "org_acme" },
  spec: { message: "Fix the invoice rounding.", target: { case: "sessionId", value: "ses_1" } },
  status: { phase: RunPhase.RUN_COMPLETED },
});

/** The run's health score, flagged once: the chip reads "1 flag" and opens to its reason. */
const FLAGGED = create(ScoreSchema, {
  spec: {
    runId: "run_1",
    metric: "run-health",
    source: ScoreSource.check,
    value: { case: "passed", value: false },
    criteria: [{ name: "no-repeated-calls", result: CriterionResult.failed, reason: "post_adjustment was called 3 times in a row" }],
  },
  status: { state: ScoreState.graded },
});

function client() {
  return {
    score: {
      listBySession: vi.fn().mockResolvedValue(create(ScoreListSchema, { entries: [FLAGGED], nextPageToken: "" })),
      create: vi.fn().mockImplementation(async (input: ScoreInput) => buildScoreProto(input)),
    },
    identityAccount: { whoAmI: vi.fn().mockResolvedValue({ metadata: { id: "ida_me" }, spec: { idpId: "" } }) },
    eval: { list: vi.fn().mockResolvedValue({ entries: [], nextPageToken: "" }) },
  };
}

const ANSWER = "Fourteen invoices were a cent off, all from rounding each line before the total.";
const NEXT = "Thanks, that fixed it. Can you check last month's credit notes too?";

/** A settled answer with its scores under it, then the person's next message, as the thread stacks them. */
function renderThread(): HTMLElement {
  const pane = document.createElement("div");
  pane.className = "stgm";
  pane.dataset["stgmColorMode"] = "light";
  pane.style.width = "640px";
  document.body.appendChild(pane);
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <FetchCacheContext.Provider value={null}>
      <StigmerContext.Provider value={client() as unknown as Stigmer}>{children}</StigmerContext.Provider>
    </FetchCacheContext.Provider>
  );
  render(
    <Wrapper>
      <RunScoresProvider runs={[RUN]}>
        <div className="stg:flex stg:flex-col">
          <div data-testid="answer">
            <MessageEntry message={{ kind: "message", id: "m1", text: ANSWER, live: false, processedAt: "" }} actions={<RunScores runId="run_1" />} />
          </div>
          <div data-testid="next">
            <MessageEntry message={{ kind: "user", id: "m2", text: NEXT }} />
          </div>
        </div>
      </RunScoresProvider>
    </Wrapper>,
    { container: pane },
  );
  return pane;
}

/** Every visible text line's rectangle under `element`. */
function textLines(element: Element): DOMRect[] {
  const lines: DOMRect[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if ((node.textContent ?? "").trim() === "") continue;
    range.selectNodeContents(node);
    lines.push(...[...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
  }
  return lines;
}

function meets(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** The quiet row the scores sit in: the answer's chip line's row. */
function quietRow(): HTMLElement {
  const thumb = screen.getByRole("button", { name: "Good answer" });
  const row = thumb.closest<HTMLElement>("[role='article'] > div:last-child");
  if (row === null) throw new Error("no quiet row under the answer");
  return row;
}

/** Asserts that `opened` meets no text line of the answer's words or of the next message, and that the row stays shown with the pointer and focus away. */
async function expectClear(opened: Element, what: string): Promise<void> {
  const box = opened.getBoundingClientRect();
  const prose = screen.getByTestId("answer").querySelector(".stgm-prose");
  for (const [whose, element] of [
    ["the answer", prose],
    ["the next message", screen.getByTestId("next")],
  ] as const) {
    if (element === null) throw new Error(`no ${whose}`);
    const crossed = textLines(element).filter((line) => meets(line, box));
    expect(crossed.length, `${what} covers ${crossed.length} line(s) of ${whose}`).toBe(0);
  }
  // The pointer and the focus leave the row, as a reader's do once they read.
  await userEvent.unhover(quietRow());
  (document.activeElement as HTMLElement | null)?.blur();
  await vi.waitFor(() => expect(getComputedStyle(quietRow()).opacity, `${what}: the row stays shown`).toBe("1"), { timeout: 2000, interval: 50 });
}

afterEach(() => {
  cleanup();
  document.querySelectorAll(".stgm").forEach((node) => node.remove());
});

describe("KIT-15 what opens under an answer covers no text", () => {
  it("the Make a test case panel opens below the answer and pushes the next message down", async () => {
    renderThread();
    await userEvent.click(await screen.findByRole("button", { name: "Make a test case" }));
    const panel = await screen.findByRole("group", { name: "Make a test case" });
    await screen.findByText(/No evals in this organization yet/);
    await expectClear(panel, "the panel");
  });

  it("the note a thumb asks for opens below the answer and pushes the next message down", async () => {
    renderThread();
    await userEvent.click(await screen.findByRole("button", { name: "Good answer" }));
    const note = await screen.findByRole("textbox", { name: "Note on this answer" });
    const form = note.closest("form");
    if (form === null) throw new Error("the note is not in its form");
    await expectClear(form, "the note");
  });

  it("a flagged run's reasons open below the answer and push the next message down", async () => {
    renderThread();
    await userEvent.click(await screen.findByRole("button", { name: "1 flag" }));
    const reason = await screen.findByText("post_adjustment was called 3 times in a row");
    const list = reason.closest("ul");
    if (list === null) throw new Error("the reason is not in its list");
    await expectClear(list, "the flag's reasons");
  });
});
