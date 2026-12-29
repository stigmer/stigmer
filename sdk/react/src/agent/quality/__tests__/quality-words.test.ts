/**
 * Pins Quality's words and the picture's arithmetic: the rooms and their
 * names; one square per answer until the busiest version needs more than
 * 60, then one unit for every column, at least one red square when any
 * answer had a problem; the newest five versions, three on a narrow
 * screen; a case ranked failing first, then not run, then passing after a
 * failure, then passing; the cases left out said in words; a count never
 * without what it is of; a guest's words; the count of runs that ended
 * with no answer; and the menu's marks, none when nothing needs a look or
 * fails.
 */
import { describe, expect, it } from "vitest";
import {
  GRID_ALL_UP_TO,
  GRID_CUT,
  MAX_SQUARES,
  NO_ANSWER_SENTENCE,
  QUALITY_ROOMS,
  ROOM_LABELS,
  caseRankOf,
  couldntRead,
  failMarkOf,
  guestCasesWords,
  guestRunsWords,
  isQualityRoom,
  lookMarkOf,
  noAnswerCountWords,
  ofWords,
  plural,
  notGradedWordsOf,
  restWordsOf,
  shownVersionCount,
  squareKeyOf,
  squareUnitOf,
  squaresOf,
} from "../quality-words";

describe("Quality's rooms", () => {
  it("names five rooms, in the menu's order, and knows only them", () => {
    expect(QUALITY_ROOMS.map((room) => ROOM_LABELS[room])).toEqual(["Overview", "Needs a look", "Checks", "Cases", "Runs"]);
    expect(isQualityRoom("cases")).toBe(true);
    expect(isQualityRoom("evals")).toBe(false);
  });
});

describe("the picture's squares", () => {
  it("draws one square per answer until the busiest version passes the most squares", () => {
    expect(squareUnitOf(0)).toBe(1);
    expect(squareUnitOf(MAX_SQUARES)).toBe(1);
    expect(squareUnitOf(MAX_SQUARES + 1)).toBe(2);
    expect(squareUnitOf(250)).toBe(5);
    expect(squareUnitOf(5000)).toBe(100);
    expect(squareKeyOf(1)).toBe("One square per answer.");
    expect(squareKeyOf(1000)).toBe("One square per 1,000 answers.");
  });

  it("keeps one red square for a single problem among many answers", () => {
    expect(squaresOf(400, 1, 10)).toEqual({ problem: 1, plain: 39 });
    expect(squaresOf(12, 3, 1)).toEqual({ problem: 3, plain: 9 });
    expect(squaresOf(0, 0, 1)).toEqual({ problem: 0, plain: 0 });
  });

  it("shows the newest five versions, three on a narrow screen", () => {
    expect(shownVersionCount(false)).toBe(5);
    expect(shownVersionCount(true)).toBe(3);
  });
});

describe("the eval grid", () => {
  it("ranks failing on the newest first, then not run, then passing after a failure, then passing", () => {
    const ranks = [
      caseRankOf(["passed", "failed"]),
      caseRankOf(["passed", "not-run"]),
      caseRankOf(["passed", "running"]),
      caseRankOf(["failed", "passed"]),
      caseRankOf(["passed", "passed"]),
    ];
    expect(ranks).toEqual([0, 1, 1, 2, 3]);
  });

  it("says the cases left out in words, and cuts past eight", () => {
    expect(restWordsOf(["passed", "passed", "failed", "not-run", "running"])).toBe("of the other 5, 2 pass, 1 fail, 2 not run");
    expect(restWordsOf(["passed", "not-graded", "not-run"])).toBe("of the other 3, 1 pass, 1 not graded, 1 not run");
    expect(GRID_ALL_UP_TO).toBe(8);
    expect(GRID_CUT).toBe(6);
  });
});

describe("Quality's words", () => {
  it("never says a count without what it is of", () => {
    expect(ofWords(3, 1200)).toBe("3 of 1,200");
    expect(plural(1, "answer")).toBe("1 answer");
    expect(plural(2, "case")).toBe("2 cases");
    expect(couldntRead("the cases")).toBe("Couldn\u2019t read the cases.");
  });

  it("tells a guest whose the cases and runs are", () => {
    expect(guestCasesWords("Acme", "Globex")).toBe("This agent\u2019s cases belong to Acme, so they aren\u2019t shown in Globex.");
    expect(guestRunsWords("Acme")).toBe("Eval runs are shown only in Acme, which owns the agent.");
    expect(guestRunsWords(undefined)).toBe("Eval runs are shown only in the organization that owns the agent.");
    expect(guestCasesWords(undefined, undefined)).toContain("the organization that owns it");
  });

  it("says how many runs ended with no answer, for a version or for every one", () => {
    expect(NO_ANSWER_SENTENCE).toBe("Runs that failed or hit a limit before answering aren\u2019t here: there was no answer to check.");
    expect(noAnswerCountWords(0, "version")).toBe("None of this version\u2019s runs ended that way.");
    expect(noAnswerCountWords(2, "version")).toBe("2 runs of this version ended that way.");
    expect(noAnswerCountWords(1, "all")).toBe("1 run ended that way.");
  });
});

describe("the menu's marks", () => {
  it("counts the answers that need a look, 20+ past twenty, and none at zero", () => {
    expect(lookMarkOf(0, false)).toBeUndefined();
    expect(lookMarkOf(3, false)).toEqual({ text: "3", say: "3 answers need a look" });
    expect(lookMarkOf(1, false)?.say).toBe("1 answer needs a look");
    expect(lookMarkOf(21, false)?.text).toBe("20+");
    expect(lookMarkOf(5, true)?.say).toBe("more than 20 answers need a look");
  });

  it("marks the own cases failing on the current version, and none at zero", () => {
    expect(failMarkOf(0)).toBeUndefined();
    expect(failMarkOf(1)).toEqual({ text: "1 fail", say: "1 case fails on the current version" });
    expect(failMarkOf(2)?.say).toBe("2 cases fail on the current version");
  });
});

describe("notGradedWordsOf", () => {
  it("says the case wasn't graded on the version, with why when known, never not run", () => {
    expect(notGradedWordsOf("Version 8", "the judge's answer couldn't be read.")).toBe("Not graded on version 8: the judge's answer couldn't be read");
    expect(notGradedWordsOf("Version 8", "")).toBe("Not graded on version 8");
  });
});
