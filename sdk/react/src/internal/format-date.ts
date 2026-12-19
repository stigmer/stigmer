/**
 * The kit's one way to write a calendar date, and a date with its time, in
 * the reader's own locale: the day, the month by name and the year ("4 Dec
 * 2026" in Britain, "Dec 4, 2026" in the United States), never digits alone.
 * A bare `toLocaleDateString()` writes 04/12/2026 for one reader and
 * 12/4/2026 for another, and a reader cannot tell which day either means.
 *
 * The relative form ("5m", "3h") is `activity/format-relative-time.ts`'s;
 * this is for a stamp the reader reads as a date: when something was saved,
 * created, or expires.
 *
 * @internal Not part of the public API.
 */

const DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const DATE_TIME: Intl.DateTimeFormatOptions = { ...DATE, hour: "numeric", minute: "2-digit" };

/** A calendar date in the reader's locale, with the month by name: "4 Dec 2026", "Dec 4, 2026". */
export function formatDate(date: Date): string {
  return date.toLocaleDateString(undefined, DATE);
}

/** An instant in the reader's locale, its date with the month by name, then its time: "4 Dec 2026, 14:05". */
export function formatDateTime(date: Date): string {
  return date.toLocaleString(undefined, DATE_TIME);
}
