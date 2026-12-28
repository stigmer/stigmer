// The ported quality record against the approved design's own sums: for
// every Quality state, the window's tally, each version's tally, the looks,
// the cases and their last results, and the judge, as the design's script
// computes them (read once from the approved page, whose hash the fixture
// keeps, into __fixtures__/page-sums.json). A port that drifts from the drawing
// fails here before any row is written.
// Domain: development tool (the sample organization).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  QUALITY_STATES,
  since,
  tally,
  testTally,
  world,
  type RecordRun,
} from "../record/quality.js";

interface PageQuality {
  readonly v: number;
  readonly days: number;
  readonly window: unknown;
  readonly byVersion: Record<string, unknown>;
  readonly looks: number;
  readonly own: number;
  readonly plug: number;
  readonly ownTally: unknown;
  readonly plugTally: unknown;
  readonly judge: unknown;
  readonly failedBefore: unknown;
  readonly totalRuns: number;
}

const page = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "__fixtures__", "page-sums.json"),
    "utf8",
  ),
) as { quality: Record<string, PageQuality> };

describe("the quality record, state by state, against the design's own sums", () => {
  it("draws the same thirty states", () => {
    expect([...QUALITY_STATES].sort()).toEqual(
      Object.keys(page.quality).sort(),
    );
  });

  for (const state of QUALITY_STATES) {
    it(`adds up as drawn: ${state}`, () => {
      const drawn = page.quality[state];
      if (drawn === undefined)
        throw new Error(`the page has no state ${state}`);
      const w = world(state);
      const inWindow = w.runs.filter((r) => r.d >= since(w.days));
      const byVersion: Record<string, RecordRun[]> = {};
      for (const r of inWindow) (byVersion[String(r.v)] ??= []).push(r);
      expect({
        v: w.v,
        days: w.days,
        window: tally(inWindow),
        byVersion: Object.fromEntries(
          Object.entries(byVersion).map(([v, rs]) => [v, tally(rs)]),
        ),
        looks: w.looks.length,
        own: w.own.length,
        plug: w.plug.length,
        ownTally: testTally(w.ran, w.own, w.v),
        plugTally: testTally(w.ran, w.plug, w.v),
        judge: w.judge,
        failedBefore: w.failedBefore,
        totalRuns: w.runs.length,
      }).toEqual(drawn);
    });
  }
});
