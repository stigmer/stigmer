// The timeline read (../chat-timeline.ts) against a stand-in page that keeps
// the kit's markup as a tree: the turn's summary is opened only when it is
// closed, every row is opened in turn, and what is returned is each call's
// `result`, never its input, whole: a long result's block is opened past
// its first lines first. A turn that never finishes having used a tool
// fails on the summary's wait, never with an empty list.
// Domain: test support (shared browser reads).
import { describe, expect, it } from "vitest";
import { CALL_RESULT, SHOW_ALL, TOOL_CALL_ROW, TURN_SUMMARY, openedCallResults, type TimelineLocator, type TimelineScope } from "../chat-timeline.ts";

interface Row {
  readonly input: string;
  readonly result: string;
  /** A long result: its block shows the first line until "Show all" opens it. */
  readonly long?: boolean;
  opened: boolean;
  shownWhole?: boolean;
}

type Part =
  | { kind: "summary" }
  | { kind: "rows" }
  | { kind: "row"; index: number }
  | { kind: "result"; index: number }
  | { kind: "showAll"; index: number };

/** A page holding one finished turn whose summary starts `expanded`, with `rows`; `clicks` records each click. */
function page(rows: Row[], { expanded = false, finished = true } = {}): { scope: TimelineScope; clicks: string[] } {
  const clicks: string[] = [];
  let open = expanded;
  const none = (what: string): never => {
    throw new Error(`the stand-in page has no ${what}`);
  };
  const locatorOf = (what: Part): TimelineLocator => ({
    locator: (selector) =>
      what.kind === "row" && selector === CALL_RESULT
        ? locatorOf({ kind: "result", index: what.index })
        : what.kind !== "rows" && selector === TOOL_CALL_ROW && what.kind !== "row"
          ? locatorOf({ kind: "rows" })
          : none(selector),
    getByRole: (role, options) =>
      what.kind === "row" && role === "button" && options?.name === SHOW_ALL ? locatorOf({ kind: "showAll", index: what.index }) : none(role),
    filter: () => locatorOf(what),
    first: () => (what.kind === "rows" ? locatorOf({ kind: "row", index: 0 }) : locatorOf(what)),
    last: () => locatorOf(what),
    nth: (index) => locatorOf({ kind: "row", index }),
    count: async () =>
      what.kind === "rows" && open
        ? rows.length
        : what.kind === "showAll"
          ? Number(rows[what.index]!.opened && rows[what.index]!.long === true && rows[what.index]!.shownWhole !== true)
          : 0,
    click: async () => {
      if (what.kind === "summary") {
        open = !open;
        clicks.push("summary");
      } else if (what.kind === "row") {
        rows[what.index]!.opened = true;
        clicks.push(`row ${what.index}`);
      } else if (what.kind === "showAll") {
        rows[what.index]!.shownWhole = true;
        clicks.push(`show all ${what.index}`);
      }
    },
    getAttribute: async (name) => (what.kind === "summary" && name === "aria-expanded" ? String(open) : null),
    textContent: async () => {
      if (what.kind !== "result") return rows.map((row) => row.input).join(" ");
      const row = rows[what.index]!;
      return row.long === true && row.shownWhole !== true ? `${row.result.split("\n")[0]!}\n…` : row.result;
    },
    waitFor: async () => {
      if (what.kind === "summary" && !finished) throw new Error("timed out waiting for the summary");
      if (what.kind === "row" && !open) throw new Error("timed out waiting for a row");
      if (what.kind === "result" && !rows[what.index]!.opened) throw new Error("timed out waiting for the result");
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

  it("opens a long result's block whole before reading it", async () => {
    const order = '{\n  "id": "1042",\n  "customer": "dana@example.com"\n}';
    const { scope, clicks } = page([{ input: '{"order_id":"1042"}', result: order, long: true, opened: false }]);
    expect(await openedCallResults(scope)).toEqual([order]);
    expect(clicks).toEqual(["summary", "row 0", "show all 0"]);
  });

  it("fails on the turn's summary when the turn never used a tool", async () => {
    const { scope } = page([], { finished: false });
    await expect(openedCallResults(scope)).rejects.toThrow(/summary/);
  });
});
