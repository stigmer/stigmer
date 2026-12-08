// The timeline read (../chat-timeline.ts) against a stand-in page that keeps
// the kit's markup as a tree: the turn's summary is opened only when it is
// closed, every row is opened in turn, and what is returned is each call's
// `result`, never its input; a turn that never finishes having used a tool
// fails on the summary's wait, never with an empty list.
// Domain: test support (shared browser reads).
import { describe, expect, it } from "vitest";
import { TOOL_CALL_ROW, TURN_SUMMARY, openedCallResults, type TimelineLocator, type TimelineScope } from "../chat-timeline.ts";

interface Row {
  readonly input: string;
  readonly result: string;
  opened: boolean;
}

/** A page holding one finished turn whose summary starts `expanded`, with `rows`; `clicks` records each click. */
function page(rows: Row[], { expanded = false, finished = true } = {}): { scope: TimelineScope; clicks: string[] } {
  const clicks: string[] = [];
  let open = expanded;
  const none = (what: string): never => {
    throw new Error(`the stand-in page has no ${what}`);
  };
  type Part =
    | { kind: "summary" }
    | { kind: "rows" }
    | { kind: "row"; index: number }
    | { kind: "term"; index: number }
    | { kind: "result"; index: number };
  // In an opened row, the term `result` and, after it, the definition holding what the call returned.
  const locatorOf = (what: Part): TimelineLocator => ({
    locator: (selector) =>
      what.kind === "term" && selector === "xpath=following-sibling::*[1]"
        ? locatorOf({ kind: "result", index: what.index })
        : what.kind === "rows" || selector !== TOOL_CALL_ROW
          ? none(selector)
          : locatorOf({ kind: "rows" }),
    getByRole: (role) => (what.kind === "row" && role === "term" ? locatorOf({ kind: "term", index: what.index }) : none(role)),
    filter: () => locatorOf(what),
    first: () => (what.kind === "rows" ? locatorOf({ kind: "row", index: 0 }) : locatorOf(what)),
    last: () => locatorOf(what),
    nth: (index) => locatorOf({ kind: "row", index }),
    count: async () => (what.kind === "rows" && open ? rows.length : 0),
    click: async () => {
      if (what.kind === "summary") {
        open = !open;
        clicks.push("summary");
      } else if (what.kind === "row") {
        rows[what.index]!.opened = true;
        clicks.push(`row ${what.index}`);
      }
    },
    getAttribute: async (name) => (what.kind === "summary" && name === "aria-expanded" ? String(open) : null),
    textContent: async () =>
      what.kind === "result" ? rows[what.index]!.result : what.kind === "term" ? "result" : rows.map((row) => row.input).join(" "),
    waitFor: async () => {
      if (what.kind === "summary" && !finished) throw new Error("timed out waiting for the summary");
      if (what.kind === "row" && !open) throw new Error("timed out waiting for a row");
      if ((what.kind === "result" || what.kind === "term") && !rows[what.index]!.opened) throw new Error("timed out waiting for the result");
    },
  });
  const scope: TimelineScope = {
    locator: (selector) => (selector === TOOL_CALL_ROW ? locatorOf({ kind: "rows" }) : none(selector)),
    getByRole: (role, options) => (role === "button" && options?.name === TURN_SUMMARY ? locatorOf({ kind: "summary" }) : none(role)),
  };
  return { scope, clicks };
}

describe("openedCallResults", () => {
  it("opens the turn and each row, and returns what each call returned", async () => {
    const rows = [
      { input: '{"order_id":"1042"}', result: '{"id":"1042","customer":"dana@example.com"}', opened: false },
      { input: "{}", result: "2 orders", opened: false },
    ];
    const { scope, clicks } = page(rows);
    expect(await openedCallResults(scope)).toEqual(['{"id":"1042","customer":"dana@example.com"}', "2 orders"]);
    expect(clicks).toEqual(["summary", "row 0", "row 1"]);
  });

  it("leaves an opened turn open", async () => {
    const { scope, clicks } = page([{ input: "{}", result: "ok", opened: false }], { expanded: true });
    expect(await openedCallResults(scope)).toEqual(["ok"]);
    expect(clicks).toEqual(["row 0"]);
  });

  it("fails on the turn's summary when the turn never used a tool", async () => {
    const { scope } = page([], { finished: false });
    await expect(openedCallResults(scope)).rejects.toThrow(/summary/);
  });
});
