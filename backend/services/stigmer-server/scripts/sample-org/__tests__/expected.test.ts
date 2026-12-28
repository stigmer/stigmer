// The numbers check reads back, against the design's own sums: for every
// Quality state, the report expected.ts works out for the window says what
// the page's tally says (runs, each check, the judge, thumbs); the runs
// with no answer fall on their own version's days; "too many to count"
// passes the server's limit over 30 days and not over 7; and each version
// story has the drawing's number of versions.
// Domain: development tool (the sample organization).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { QUALITY_REPORT_MAX_SCORES } from "../../../src/domain/score/quality.js";
import { VERSIONS } from "../check.js";
import { expectedReport, failedDays, reportOf } from "../expected.js";
import { tooManyBulk } from "../history.js";
import { QUALITY_STATES, since, world } from "../record/quality.js";

interface Part {
  readonly p: number;
  readonly of: number;
  readonly na: number;
}
interface PageTally {
  readonly runs: number;
  readonly ok: number;
  readonly up: number;
  readonly down: number;
  readonly judged: number;
  readonly judgeOk: number;
  readonly waiting: number;
  readonly notGraded: number;
  readonly checks: Record<string, Part>;
  readonly asks: Record<string, Part>;
}
const page = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "__fixtures__", "page-sums.json"),
    "utf8",
  ),
) as {
  quality: Record<string, { window: PageTally }>;
  versions: Record<string, { n: number }>;
};

const CHECK_NAMES: Readonly<Record<string, string>> = {
  rep: "no-repeated-calls",
  last: "last-action-succeeded",
  shape: "structured-output-delivered",
};

describe("the report each Quality state must read", () => {
  for (const state of QUALITY_STATES) {
    it(`matches the page's window: ${state}`, () => {
      const w = world(state);
      const drawn = page.quality[state]?.window;
      if (drawn === undefined)
        throw new Error(`the page has no state ${state}`);
      const report = expectedReport(w);
      expect(report.runs).toBe(drawn.runs);
      expect(report.metrics["run-health"]?.passed).toBe(drawn.ok);
      for (const [key, part] of Object.entries(drawn.checks)) {
        const name = CHECK_NAMES[key] ?? key;
        expect(report.metrics["run-health"]?.criteria[name]).toEqual({
          passed: part.p,
          failed: part.of - part.p,
          notApplicable: part.na,
        });
      }
      expect(report.metrics.feedback).toMatchObject({
        passed: drawn.up,
        failed: drawn.down,
      });
      if (drawn.judged + drawn.waiting + drawn.notGraded > 0) {
        expect(report.metrics.judge).toMatchObject({
          passed: drawn.judgeOk,
          failed: drawn.judged - drawn.judgeOk,
          notGraded: drawn.notGraded,
          pending: drawn.waiting,
        });
        for (const [name, part] of Object.entries(drawn.asks))
          expect(report.metrics.judge?.criteria[name]).toEqual({
            passed: part.p,
            failed: part.of - part.p,
            notApplicable: part.na,
          });
      }
    });
  }

  it("puts each run with no answer on its own version's days", () => {
    for (const state of QUALITY_STATES) {
      const w = world(state);
      const days = failedDays(w);
      for (const [v, n] of Object.entries(w.failedBefore))
        expect(days.filter((d) => d.v === Number(v))).toHaveLength(n);
      for (const { v, d } of days) {
        const own = w.runs.filter((r) => r.v === v).map((r) => r.d);
        if (own.length > 0) expect(own).toContain(d);
      }
    }
  });

  it("makes too many to count over 30 days, and few enough over 7", () => {
    const w = world("toomany");
    const bulk = tooManyBulk();
    expect(bulk.every((r) => r.d >= since(30) && r.d < since(7))).toBe(true);
    expect(expectedReport(w, bulk).runs).toBeGreaterThan(
      QUALITY_REPORT_MAX_SCORES,
    );
    expect(expectedReport(w, bulk, 7)).toEqual(
      reportOf(
        w.runs.filter((r) => r.d >= since(7)),
        failedDays(w).filter((f) => f.d >= since(7)).length,
      ),
    );
  });

  it("gives each version story the drawing's number of versions", () => {
    expect(VERSIONS.eight).toBe(page.versions.main?.n);
    expect(VERSIONS.seven).toBe(page.versions.seven?.n);
    expect(VERSIONS.twelve).toBe(page.versions.twelve?.n);
    expect(VERSIONS.sixty).toBe(page.versions.sixty?.n);
    expect(VERSIONS.one).toBe(page.versions.one?.n);
  });
});
