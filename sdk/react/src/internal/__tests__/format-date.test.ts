/**
 * The kit's date words: a date and an instant name their month, in the
 * reader's locale, so 4 December never reads as 12 April. Pins the British
 * and the American order, and that the time follows the date. Each locale is
 * fixed by standing in for the reader's default, as a browser's own is.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDate, formatDateTime } from "../format-date.js";

const DAY = new Date("2026-12-04T14:05:00Z");

function readerIn(locale: string): void {
  const dateOnly = Date.prototype.toLocaleDateString;
  const dateTime = Date.prototype.toLocaleString;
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
