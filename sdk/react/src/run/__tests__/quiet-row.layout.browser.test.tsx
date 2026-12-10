// KIT-15's half for the row under an answer, in a real layout engine: what
// the scores open there (the "Make a test case" panel, the note a thumb
// asks for, a flagged run's reasons) opens in its own room under the chip
// line and pushes the next message down, so no text line of the answer or
// of the message after it meets what opened; and the row stays shown once
// the pointer and the focus leave it, since what opened is being read.
// Only a real browser lays the row out, so only one can pin it.
//
// The row also keeps clear of its neighbours: shown under an answer that
// ends in a table, it sits 4px or more below the table's last border and
// 4px or more above a tool card that follows, the kit's smallest gap
// between separate things. And its buttons show as one piece with it: an
// unpressed thumb stays shown while something is open under the answer,
// while the keyboard's focus is in the row, while the row's menu is open,
// on a screen with no hover, and on hover where the scores sit alone at the
// foot of a turn with no final answer.

import "../../../dist/styles.css";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { commands, userEvent } from "@vitest/browser/context";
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
import { ThreadItemWrapper } from "../../internal/ThreadItemWrapper.js";
import { MessageEntry } from "../MessageEntry.js";
import { ThreadItemRenderer } from "../MessageThread.js";

declare module "@vitest/browser/context" {
  interface BrowserCommands {
    /** Emulates a screen with no hover (`vitest.a11y.config.ts`); `false` restores the browser's own. */
    emulateNoHover: (on: boolean) => Promise<void>;
  }
}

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

/** The viewer's own thumbs down on the answer, with `comment` as its note. */
function myThumbsDown(comment: string) {
  return create(ScoreSchema, {
    spec: {
      runId: "run_1",
      metric: "feedback",
      source: ScoreSource.human,
      value: { case: "passed", value: false },
      comment,
    },
    status: { state: ScoreState.graded, audit: { specAudit: { createdBy: { id: "ida_me" } } } },
  });
}

function client(entries = [FLAGGED]) {
  return {
    score: {
      listBySession: vi.fn().mockResolvedValue(create(ScoreListSchema, { entries, nextPageToken: "" })),
      create: vi.fn().mockImplementation(async (input: ScoreInput) => buildScoreProto(input)),
    },
    session: { get: vi.fn(async () => ({ spec: { subject: "" } })) },
    identityAccount: { whoAmI: vi.fn().mockResolvedValue({ metadata: { id: "ida_me" }, spec: { idpId: "" } }) },
    eval: { listCasesBySession: vi.fn(async () => ({ entries: [] })), list: vi.fn().mockResolvedValue({ entries: [], nextPageToken: "" }) },
  };
}

const ANSWER = "Fourteen invoices were a cent off, all from rounding each line before the total.";
const NEXT = "Thanks, that fixed it. Can you check last month's credit notes too?";

/** An answer that ends in a table, as a model often writes one. */
const TABLE_ANSWER = [
  "Fourteen invoices were a cent off, all from rounding each line before the total:",
  "",
  "| Month | Invoices off |",
  "| --- | --- |",
  "| October | 9 |",
  "| November | 5 |",
].join("\n");

/** Renders `thread` in a light kit pane 640px wide, with the scores' client stood in. */
function renderPane(thread: ReactNode, entries = [FLAGGED]): HTMLElement {
  const pane = document.createElement("div");
  pane.className = "stgm";
  pane.dataset["stgmColorMode"] = "light";
  pane.style.width = "640px";
  document.body.appendChild(pane);
  render(
    <FetchCacheContext.Provider value={null}>
      <StigmerContext.Provider value={client(entries) as unknown as Stigmer}>
        <RunScoresProvider runs={[RUN]}>{thread}</RunScoresProvider>
      </StigmerContext.Provider>
    </FetchCacheContext.Provider>,
    { container: pane },
  );
  return pane;
}

/** A settled answer with its scores under it, then the person's next message, as the thread stacks them. */
function renderThread(entries = [FLAGGED]): HTMLElement {
  return renderPane(
    <div className="stg:flex stg:flex-col">
      <div data-testid="answer">
        <MessageEntry message={{ kind: "message", id: "m1", text: ANSWER, live: false, processedAt: "" }} actions={<RunScores runId="run_1" />} />
      </div>
      <div data-testid="next">
        <MessageEntry message={{ kind: "user", id: "m2", text: NEXT }} />
      </div>
    </div>,
    entries,
  );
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
    const panel = await screen.findByRole("region", { name: "Make a test case" });
    await screen.findByRole("textbox", { name: /What should a good answer do\?/ });
    await expectClear(panel, "the panel");
  });

  it("a rated answer's saved note takes its own room under the row and pushes the next message down", async () => {
    renderThread([myThumbsDown("It never wrote the variance report; it only asked which option I prefer.")]);
    const note = await screen.findByText(/It never wrote the variance report/);
    const line = note.closest("[data-noted]");
    if (line === null) throw new Error("the saved note is not its own line");
    const next = screen.getByTestId("next").getBoundingClientRect();
    expect(Math.round(next.top - line.getBoundingClientRect().bottom), "the next message starts below the note").toBeGreaterThanOrEqual(0);
    await expectClear(line, "the saved note");
  });

  it("a rated answer's row is shown at rest and covers no text", async () => {
    renderThread([myThumbsDown("")]);
    await vi.waitFor(() => expect(quietRow().querySelector("[data-rated]")).not.toBeNull());
    await expectClear(quietRow(), "the rated row");
  });

  it("the note a thumb asks for opens below the answer and pushes the next message down", async () => {
    renderThread();
    await userEvent.click(await screen.findByRole("button", { name: "Good answer" }));
    const note = await screen.findByRole("textbox", { name: "What made this answer good?" });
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

describe("what opens under an answer starts at the answer's left edge (stigmer/stigmer#3741)", () => {
  /** The answer's own left edge: its words' box. */
  function answerLeft(): number {
    const prose = screen.getByRole("article", { name: "AI response" }).querySelector(".stgm-prose");
    if (prose === null) throw new Error("no answer words");
    return prose.getBoundingClientRect().left;
  }

  it("a saved note and the Make a test case panel start at the answer's left edge, the note above the panel, the panel the answer's width", async () => {
    renderThread([myThumbsDown("It never wrote the variance report; it only asked which option I prefer.")]);
    const line = (await screen.findByText(/It never wrote the variance report/)).closest("[data-noted]");
    if (line === null) throw new Error("the saved note is not its own line");
    expect(Math.abs(line.getBoundingClientRect().left - answerLeft()), "the note line's left edge against the answer's").toBeLessThanOrEqual(1);

    await userEvent.click(await screen.findByRole("button", { name: "Make a test case" }));
    const panel = await screen.findByRole("region", { name: "Make a test case" });
    const prose = screen.getByRole("article", { name: "AI response" }).querySelector(".stgm-prose")!.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    expect(Math.abs(box.left - answerLeft()), "the panel's left edge against the answer's").toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - prose.width), "the panel spans the answer's width").toBeLessThanOrEqual(1);
    expect(line.getBoundingClientRect().bottom, "the note line stays above the panel").toBeLessThanOrEqual(box.top);
  });

  it("the note a thumb asks for starts at the answer's left edge and spans its width", async () => {
    renderThread();
    await userEvent.click(await screen.findByRole("button", { name: "Bad answer" }));
    const note = await screen.findByRole("textbox", { name: "What was wrong with this answer?" });
    const form = note.closest("form");
    if (form === null) throw new Error("the note is not in its form");
    const prose = screen.getByRole("article", { name: "AI response" }).querySelector(".stgm-prose")!.getBoundingClientRect();
    const box = form.getBoundingClientRect();
    expect(Math.abs(box.left - answerLeft()), "the note box's left edge against the answer's").toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - prose.width), "the note box spans the answer's width").toBeLessThanOrEqual(1);
  });
});

/** The computed opacity of `element` once its transition settles at `expected`, or what it read last. */
async function settledOpacity(element: Element, expected: string): Promise<string> {
  let last = "";
  try {
    await vi.waitFor(
      () => {
        last = getComputedStyle(element).opacity;
        expect(last).toBe(expected);
      },
      { timeout: 2000, interval: 50 },
    );
  } catch {
    // The caller's assertion names what it read.
  }
  return last;
}

describe("KIT-15 the row under an answer keeps clear of its neighbours", () => {
  it("under an answer that ends in a table, the row sits 4px or more from the table's border and the tool card after it", async () => {
    // The thread's own column: its items 16px apart (MessageThread.tsx).
    renderPane(
      <div className="stg:flex stg:flex-col stg:gap-4">
        <div data-testid="answer">
          <MessageEntry message={{ kind: "message", id: "m1", text: TABLE_ANSWER, live: false, processedAt: "" }} actions={<RunScores runId="run_1" />} />
        </div>
        <div data-testid="card" className="stg:rounded-lg stg:border stg:border-border stg:px-3 stg:py-2 stg:text-sm">
          Ran post_adjustment
        </div>
      </div>,
    );
    const article = screen.getByRole("article", { name: "AI response" });
    const table = await vi.waitFor(() => {
      const found = article.querySelector("table");
      if (found === null) throw new Error("the answer drew no table");
      return found;
    });
    await userEvent.hover(article);
    await vi.waitFor(() => expect(getComputedStyle(quietRow()).opacity).toBe("1"), { timeout: 2000, interval: 50 });
    // The table's last border: the lowest bottom of the table and of each
    // element round it inside the answer's words (a scroll frame, a border).
    const prose = article.querySelector(".stgm-prose");
    let tableBottom = table.getBoundingClientRect().bottom;
    for (let at = table.parentElement; at !== null && at !== prose; at = at.parentElement) {
      tableBottom = Math.max(tableBottom, at.getBoundingClientRect().bottom);
    }
    const row = quietRow().getBoundingClientRect();
    const card = screen.getByTestId("card").getBoundingClientRect();
    expect(Math.round(row.top - tableBottom), "room between the table's border and the row").toBeGreaterThanOrEqual(4);
    expect(Math.round(card.top - row.bottom), "room between the row and the tool card").toBeGreaterThanOrEqual(4);
  });
});

describe("KIT-15 the row's buttons show as one piece with it", () => {
  // Each test starts with the emulation off, whatever an earlier one left
  // behind (a reload can cut a test off before its afterEach). Off is the
  // browser's own hover on macOS; in Linux headless Chromium it stays
  // "(hover: none)", which is why the no-hover test is the file's last.
  beforeEach(async () => {
    await commands.emulateNoHover(false);
  });
  afterEach(async () => {
    await commands.emulateNoHover(false);
  });

  it("an unpressed thumb stays shown while Make a test case is open, with the pointer and focus away", async () => {
    renderThread();
    await userEvent.click(await screen.findByRole("button", { name: "Make a test case" }));
    await screen.findByRole("region", { name: "Make a test case" });
    await userEvent.unhover(quietRow());
    (document.activeElement as HTMLElement | null)?.blur();
    const thumb = screen.getByRole("button", { name: "Good answer" });
    expect(await settledOpacity(thumb, "1"), "the unpressed thumb while the panel is open").toBe("1");
  });

  it("with the keyboard's focus on Copy, and the pointer away, the thumbs and Make a test case are shown", async () => {
    renderThread();
    const testCase = await screen.findByRole("button", { name: "Make a test case" });
    const article = screen.getByRole("article", { name: "AI response" });
    await userEvent.unhover(article);
    within(article).getByRole("button", { name: "Copy message" }).focus();
    expect(await settledOpacity(quietRow(), "1"), "the row").toBe("1");
    for (const button of [screen.getByRole("button", { name: "Good answer" }), screen.getByRole("button", { name: "Bad answer" }), testCase]) {
      expect(await settledOpacity(button, "1"), `${button.textContent || button.getAttribute("aria-label")} with Copy focused`).toBe("1");
    }
  });

  it("while the row's menu is open, the pointer away and the focus in the menu, the thumbs and Make a test case stay shown", async () => {
    renderPane(
      <MessageEntry
        message={{ kind: "message", id: "m1", text: ANSWER, live: false, processedAt: "" }}
        actions={<RunScores runId="run_1" />}
        messageActions={[{ id: "share", label: "Share", onAction: () => undefined }]}
      />,
    );
    const testCase = await screen.findByRole("button", { name: "Make a test case" });
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    await screen.findByRole("menuitem", { name: "Share" });
    await userEvent.unhover(screen.getByRole("article", { name: "AI response" }));
    expect(await settledOpacity(quietRow(), "1"), "the row").toBe("1");
    for (const button of [screen.getByRole("button", { name: "Good answer" }), screen.getByRole("button", { name: "Bad answer" }), testCase]) {
      expect(await settledOpacity(button, "1"), `${button.textContent || button.getAttribute("aria-label")} with the menu open`).toBe("1");
    }
  });

  it("on an answer rated down, Make a test case shows at rest beside the filled thumb", async () => {
    renderThread([myThumbsDown("")]);
    const testCase = await screen.findByRole("button", { name: "Make a test case" });
    await vi.waitFor(() => expect(quietRow().querySelector("[data-rated-down]")).not.toBeNull());
    await userEvent.unhover(screen.getByRole("article", { name: "AI response" }));
    (document.activeElement as HTMLElement | null)?.blur();
    expect(await settledOpacity(testCase, "1"), "Make a test case at rest on an answer rated down").toBe("1");
  });

  it("on an answer rated up with no test, Make a test case waits for the row to be pointed at", async () => {
    // The assertion means something only where the page can hover: never
    // after a test that emulated a touch screen (see the file's last test).
    expect(matchMedia("(hover: hover)").matches, "the page can hover: no earlier test left a touch screen emulated").toBe(true);
    const thumbsUp = myThumbsDown("");
    thumbsUp.spec!.value = { case: "passed", value: true };
    renderThread([thumbsUp]);
    const upTestCase = await screen.findByRole("button", { name: "Make a test case" });
    await vi.waitFor(() => expect(quietRow().querySelector("[data-rated]")).not.toBeNull());
    await userEvent.unhover(screen.getByRole("article", { name: "AI response" }));
    (document.activeElement as HTMLElement | null)?.blur();
    expect(await settledOpacity(upTestCase, "0"), "Make a test case at rest on an answer rated up").toBe("0");
  });

  it("alone at a turn's foot, on an answer rated down, Make a test case shows at rest", async () => {
    renderPane(
      <div className="stg:flex stg:flex-col stg:gap-4">
        <ThreadItemWrapper animate={false}>
          <ThreadItemRenderer item={{ kind: "turn-scores", runId: "run_1", key: "run_1-scores" }} />
        </ThreadItemWrapper>
      </div>,
      [myThumbsDown("")],
    );
    const testCase = await screen.findByRole("button", { name: "Make a test case" });
    expect(await settledOpacity(testCase, "1"), "Make a test case at rest at the turn's foot").toBe("1");
  });

  it("where the scores sit alone at a turn's foot, a hover on their row shows the thumbs and Make a test case", async () => {
    renderPane(
      <div className="stg:flex stg:flex-col stg:gap-4">
        <ThreadItemWrapper animate={false}>
          <ThreadItemRenderer item={{ kind: "turn-scores", runId: "run_1", key: "run_1-scores" }} />
        </ThreadItemWrapper>
      </div>,
    );
    const testCase = await screen.findByRole("button", { name: "Make a test case" });
    const thumb = screen.getByRole("button", { name: "Good answer" });
    await userEvent.hover(thumb);
    expect(await settledOpacity(thumb, "1"), "the thumb under the pointer").toBe("1");
    expect(await settledOpacity(testCase, "1"), "Make a test case beside it").toBe("1");
  });
  // Last in the file on purpose: in Linux headless Chromium (CI's browser)
  // a page that has emulated a touch screen keeps "(hover: none)" after the
  // emulation is turned off, even across a reload (measured 2026-12-10), so
  // every test that needs a hovering pointer runs before this one.
  it("on a screen with no hover, the thumbs and Make a test case are shown", async () => {
    await commands.emulateNoHover(true);
    renderThread();
    const testCase = await screen.findByRole("button", { name: "Make a test case" });
    expect(await settledOpacity(quietRow(), "1"), "the row").toBe("1");
    for (const button of [screen.getByRole("button", { name: "Good answer" }), screen.getByRole("button", { name: "Bad answer" }), testCase]) {
      expect(await settledOpacity(button, "1"), `${button.textContent || button.getAttribute("aria-label")} with no hover`).toBe("1");
    }
  });
});
