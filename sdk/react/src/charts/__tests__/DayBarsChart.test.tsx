/**
 * Pins the day bars (`DayBarsChart`): the caption names what is counted
 * and the tallest day; the plot is one image named in a sentence with the
 * window and the totals; a column per day, a failure drawn over a pass,
 * nothing drawn on an empty day; the axis the first and last days; the key
 * a failure, a pass, and a new version, named when there are fewer than
 * five; and the sentence of failing days, the last twelve then "and N
 * earlier", or that no day had one.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { DayBarsChart, failingDaysSentenceOf, marksWordsOf, type DayCount } from "../DayBarsChart";

afterEach(cleanup);

const day = (date: string, passed: number, failed: number): DayCount => ({ date, passed, failed });

describe("DayBarsChart", () => {
  it("draws a column per day, its failures over its passes, captioned, keyed and read in a sentence", () => {
    const { container } = render(
      <DayBarsChart
        label="Runs checked"
        passedWords="passed every check"
        failedWords="failed a check"
        failureWords="a failure"
        days={[day("2026-07-14", 2, 0), day("2026-07-15", 0, 0), day("2026-07-16", 1, 3)]}
        marks={[{ date: "2026-07-16", name: "version 4" }]}
      />,
    );
    expect(screen.getByText("Runs checked, each day")).toBeDefined();
    expect(screen.getByText("Every version. The tallest day has 4.")).toBeDefined();
    expect(
      screen.getByRole("img", { name: "Runs checked each day from 2026-07-14 to 2026-07-16: 3 passed every check, 3 failed a check" }),
    ).toBeDefined();
    const columns = container.querySelectorAll("[data-day]");
    expect([...columns].map((column) => column.getAttribute("data-day"))).toEqual(["2026-07-14", "2026-07-15", "2026-07-16"]);
    expect(columns[1]?.querySelectorAll(".stg\\:rounded-t-sm")).toHaveLength(0);
    const marks = columns[2]?.querySelectorAll(".stg\\:rounded-t-sm") ?? [];
    expect([...marks].map((mark) => mark.className.includes("stg:bg-foreground"))).toEqual([true, false]);
    expect(columns[2]?.querySelector(".stg\\:border-dashed")).not.toBeNull();
    expect(screen.getByText("2026-07-14")).toBeDefined();
    expect(screen.getByText("Failed a check")).toBeDefined();
    expect(screen.getByText("Passed every check")).toBeDefined();
    expect(screen.getByText("New version: version 4, 2026-07-16")).toBeDefined();
    expect(screen.getByText("Days with a failure: 2026-07-16 (3 of 4).")).toBeDefined();
  });

  it("says no day had a failure, and keys no new version when none came", () => {
    render(
      <DayBarsChart
        label="Thumbs"
        passedWords="thumbs up"
        failedWords="thumbs down"
        failureWords="a thumbs down"
        days={[day("2026-07-14", 1, 0)]}
      />,
    );
    expect(screen.getByText("No day had a thumbs down.")).toBeDefined();
    expect(screen.queryByText(/^New version/)).toBeNull();
  });
});

describe("failingDaysSentenceOf", () => {
  it("names the last twelve failing days, then how many earlier", () => {
    const days = Array.from({ length: 14 }, (_, index) => day(`2026-07-${String(index + 1).padStart(2, "0")}`, 1, 1));
    expect(failingDaysSentenceOf(days, "a failure")).toBe(
      `Days with a failure: ${days
        .slice(2)
        .map((each) => `${each.date} (1 of 2)`)
        .join(", ")}, and 2 earlier.`,
    );
    expect(failingDaysSentenceOf(days.slice(0, 12), "a failure")).not.toContain("earlier");
  });
});

describe("marksWordsOf", () => {
  it("names the new versions when there are fewer than five, else says only New version", () => {
    const marks = (count: number) => Array.from({ length: count }, (_, index) => ({ date: `2026-07-0${index + 1}`, name: `version ${index + 1}` }));
    expect(marksWordsOf(marks(2))).toBe("New version: version 1, 2026-07-01; version 2, 2026-07-02");
    expect(marksWordsOf(marks(5))).toBe("New version");
    expect(marksWordsOf([])).toBe("New version");
  });
});
