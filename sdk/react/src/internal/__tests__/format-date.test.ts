/**
 * The kit's date words: a date and an instant name their month, in the
 * reader's locale, so 4 December never reads as 12 April. Pins each form in
 * the British and the American order: the date, the date with its time, the
 * time alone, the day (its year only when not this year's, with or without
 * its weekday, in UTC when asked), time in words ("3 days ago") and the
 * compact suffixes, each falling back to the day past a week. Each locale is
 * fixed by standing in for the reader's default, as a browser's own is.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDate, formatDateTime, formatDay, formatDaysFromToday, formatTime, formatTimeAgo, formatTimeAgoShort, formatTimeUntilShort } from "../format-date.js";

const DAY = new Date("2026-12-04T14:05:00Z");

function readerIn(locale: string): void {
  const dateOnly = Date.prototype.toLocaleDateString;
  const dateTime = Date.prototype.toLocaleString;
  const timeOnly = Date.prototype.toLocaleTimeString;
  vi.spyOn(Date.prototype, "toLocaleTimeString").mockImplementation(function (this: Date, locales, options) {
    return timeOnly.call(this, locales ?? locale, { ...options, timeZone: "UTC" });
  });
  vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (this: Date, locales, options) {
    return dateOnly.call(this, locales ?? locale, { ...options, timeZone: "UTC" });
  });
  vi.spyOn(Date.prototype, "toLocaleString").mockImplementation(function (this: Date, locales, options) {
    return dateTime.call(this, locales ?? locale, { ...options, timeZone: "UTC" });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("formatDate", () => {
  it("writes the day, the month by name and the year in a British reader's order", () => {
    readerIn("en-GB");
    expect(formatDate(DAY)).toBe("4 Dec 2026");
  });

  it("writes them in an American reader's order", () => {
    readerIn("en-US");
    expect(formatDate(DAY)).toBe("Dec 4, 2026");
  });
});

describe("formatDateTime", () => {
  it("writes the date with its month by name, then the time", () => {
    readerIn("en-GB");
    expect(formatDateTime(DAY)).toBe("4 Dec 2026, 14:05");
  });
});

describe("formatTime", () => {
  it("writes the time of day alone, in each reader's clock", () => {
    readerIn("en-GB");
    expect(formatTime(DAY)).toBe("14:05");
    vi.restoreAllMocks();
    readerIn("en-US");
    expect(formatTime(DAY)).toBe("2:05 PM");
  });
});

describe("formatDay", () => {
  const NOW = new Date("2026-12-20T09:00:00Z");

  it("writes the month and day, the year only when it isn't this year's", () => {
    readerIn("en-US");
    expect(formatDay(DAY, { now: NOW })).toBe("Dec 4");
    expect(formatDay(new Date("2025-07-12T10:00:00Z"), { now: NOW })).toBe("Jul 12, 2025");
    vi.restoreAllMocks();
    readerIn("en-GB");
    expect(formatDay(DAY, { now: NOW })).toBe("4 Dec");
    expect(formatDay(new Date("2025-07-12T10:00:00Z"), { now: NOW })).toBe("12 Jul 2025");
  });

  it("leads with the weekday for a day heading", () => {
    readerIn("en-US");
    expect(formatDay(DAY, { now: NOW, weekday: true })).toBe("Fri, Dec 4");
  });

  it("writes the UTC day when asked, whatever the reader's zone", () => {
    const late = new Date("2026-12-04T23:30:00Z");
    expect(formatDay(late, { now: NOW, utc: true }).replace(/\D+/g, " ").trim()).toBe("4");
    expect(formatDate(late, { utc: true }).includes("4")).toBe(true);
  });
});

describe("formatTimeAgo", () => {
  const NOW = new Date("2026-12-20T12:00:00Z");
  const ago = (ms: number) => new Date(NOW.getTime() - ms);

  it("says how long ago in words, then the day past a week", () => {
    readerIn("en-US");
    expect(formatTimeAgo(ago(20_000), NOW)).toBe("just now");
    expect(formatTimeAgo(ago(-5_000), NOW)).toBe("just now");
    expect(formatTimeAgo(ago(60_000), NOW)).toBe("1 minute ago");
    expect(formatTimeAgo(ago(45 * 60_000), NOW)).toBe("45 minutes ago");
    expect(formatTimeAgo(ago(3 * 3_600_000), NOW)).toBe("3 hours ago");
    expect(formatTimeAgo(ago(3 * 86_400_000), NOW)).toBe("3 days ago");
    expect(formatTimeAgo(ago(1 * 86_400_000), NOW)).toBe("1 day ago");
    expect(formatTimeAgo(ago(9 * 86_400_000), NOW)).toBe("Dec 11");
  });

  it("keeps its words English and its day the reader's", () => {
    readerIn("en-GB");
    expect(formatTimeAgo(ago(5 * 86_400_000), NOW)).toBe("5 days ago");
    expect(formatTimeAgo(ago(9 * 86_400_000), NOW)).toBe("11 Dec");
  });
});

describe("the compact suffixes", () => {
  const NOW = new Date("2026-12-20T12:00:00Z");

  it("write how long ago and how long until in one unit, then the day", () => {
    readerIn("en-US");
    expect(formatTimeAgoShort(new Date(NOW.getTime() - 30_000), NOW)).toBe("now");
    expect(formatTimeAgoShort(new Date(NOW.getTime() - 5 * 60_000), NOW)).toBe("5m");
    expect(formatTimeAgoShort(new Date(NOW.getTime() - 6 * 86_400_000), NOW)).toBe("6d");
    expect(formatTimeAgoShort(new Date(NOW.getTime() - 8 * 86_400_000), NOW)).toBe("Dec 12");
    expect(formatTimeUntilShort(new Date(NOW.getTime() - 5_000), NOW)).toBe("now");
    expect(formatTimeUntilShort(new Date(NOW.getTime() + 3 * 3_600_000), NOW)).toBe("in 3h");
    expect(formatTimeUntilShort(new Date(NOW.getTime() + 8 * 86_400_000), NOW)).toBe("Dec 28");
  });
});

describe("formatDaysFromToday", () => {
  it("says a whole number of days in words, then months", () => {
    expect(formatDaysFromToday(0)).toBe("today");
    expect(formatDaysFromToday(1)).toBe("tomorrow");
    expect(formatDaysFromToday(29)).toBe("in 29 days");
    expect(formatDaysFromToday(-3)).toBe("3 days ago");
    expect(formatDaysFromToday(365)).toBe("in 12 months");
  });
});
