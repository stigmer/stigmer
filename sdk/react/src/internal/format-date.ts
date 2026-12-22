/**
 * The kit's one way to write a date or a time, so a date never reads two
 * ways and the same kind of date looks the same on every screen
 * (stigmer#3596). Every date the kit shows goes through here.
 *
 * The month is always written by name, in the reader's own locale ("4 Dec
 * 2026" in Britain, "Dec 4, 2026" in the United States), never digits alone:
 * a bare `toLocaleDateString()` writes 04/12/2026 for one reader and
 * 12/4/2026 for another, and a reader cannot tell which day either means.
 *
 * The forms, and where each belongs:
 *
 *   - `formatDate`: a stamp read as a date (created, saved, expires).
 *   - `formatDateTime`: the same, to the minute (a tooltip's exact moment).
 *   - `formatTime`: a time of day alone, under a day that is already said.
 *   - `formatDay`: the month and day, the year only when it isn't this
 *     year's ("Jul 12", "Jul 12, 2025"); with `weekday`, a day heading.
 *   - `formatTimeAgo`: how long ago, in words, inside a sentence ("Made by
 *     Ada Lovelace, 3 days ago"), then the day once a week has passed.
 *   - `formatTimeAgoShort` and `formatTimeUntilShort`: the compact row
 *     suffixes ("5m", "in 3h"), then the day.
 *
 * `utc` writes the day as it falls in UTC, for a day the server counts in
 * UTC (a billing period, a license's last day, a price's effective date).
 *
 * The words of time in words are English on purpose, as every sentence
 * around them is: "vor 3 Tagen" inside an English sentence reads worse than
 * one consistent sentence. The pieces of a date (its month's name, its
 * order) are the reader's.
 *
 * `now` is a parameter wherever the answer depends on it, so tests and the
 * gallery freeze the clock.
 *
 * @internal Not part of the public API.
 */

/** Write the day as it falls in UTC rather than in the reader's zone. */
export interface DateZone {
  readonly utc?: boolean;
}

const DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const DATE_TIME: Intl.DateTimeFormatOptions = { ...DATE, hour: "numeric", minute: "2-digit" };
const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
const MONTH_DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_DAYS = 7;

function zoned(options: Intl.DateTimeFormatOptions, zone: DateZone | undefined): Intl.DateTimeFormatOptions {
  return zone?.utc === true ? { ...options, timeZone: "UTC" } : options;
}

/** A calendar date, with the month by name: "4 Dec 2026", "Dec 4, 2026". */
export function formatDate(date: Date, zone?: DateZone): string {
  return date.toLocaleDateString(undefined, zoned(DATE, zone));
}

/** An instant: its date with the month by name, then its time: "4 Dec 2026, 14:05". */
export function formatDateTime(date: Date): string {
  return date.toLocaleString(undefined, DATE_TIME);
}

/** A time of day alone: "14:05", "2:05 PM". */
export function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, TIME);
}

/** Options for {@link formatDay}. */
export interface FormatDayOptions extends DateZone {
  /** The day the year is judged against: no year when it is this one's. Today when omitted. */
  readonly now?: Date;
  /** Lead with the weekday, for a day heading: "Fri, Dec 4". */
  readonly weekday?: boolean;
}

function yearOf(date: Date, zone: DateZone | undefined): number {
  return zone?.utc === true ? date.getUTCFullYear() : date.getFullYear();
}

/** The month and day, the year only when it isn't `now`'s: "Jul 12", "Jul 12, 2025". */
export function formatDay(date: Date, { now = new Date(), utc, weekday }: FormatDayOptions = {}): string {
  const zone = { utc };
  const options: Intl.DateTimeFormatOptions = {
    ...MONTH_DAY,
    ...(weekday === true ? { weekday: "short" } : {}),
    ...(yearOf(date, zone) === yearOf(now, zone) ? {} : { year: "numeric" }),
  };
  return date.toLocaleDateString(undefined, zoned(options, zone));
}

const IN_WORDS = new Intl.RelativeTimeFormat("en", { numeric: "always" });

/**
 * How long ago, in words, for a sentence: "just now", "1 minute ago",
 * "3 hours ago", "5 days ago", then the day once a week has passed ("Jul
 * 12"). A stamp slightly in the future (clock skew between writers) is
 * "just now".
 */
export function formatTimeAgo(date: Date, now: Date = new Date()): string {
  const ago = now.getTime() - date.getTime();
  if (ago < MINUTE_MS) return "just now";
  if (ago < HOUR_MS) return IN_WORDS.format(-Math.floor(ago / MINUTE_MS), "minute");
  if (ago < DAY_MS) return IN_WORDS.format(-Math.floor(ago / HOUR_MS), "hour");
  const days = Math.floor(ago / DAY_MS);
  if (days < WEEK_DAYS) return IN_WORDS.format(-days, "day");
  return formatDay(date, { now });
}

/** A span in the compact units of a row's suffix ("5m", "3h", "6d"), or `null` past a week. */
function compactSpan(ms: number): string | null {
  if (ms < HOUR_MS) return `${Math.floor(ms / MINUTE_MS)}m`;
  if (ms < DAY_MS) return `${Math.floor(ms / HOUR_MS)}h`;
  const days = Math.floor(ms / DAY_MS);
  return days < WEEK_DAYS ? `${days}d` : null;
}

/**
 * How long ago, compact, for a row's suffix: "now", "5m", "3h", "6d", then
 * the day once "days ago" stops being how people think about it.
 */
export function formatTimeAgoShort(date: Date, now: Date = new Date()): string {
  const ago = now.getTime() - date.getTime();
  if (ago < MINUTE_MS) return "now";
  return compactSpan(ago) ?? formatDay(date, { now });
}

/**
 * How long until, compact, for a row's suffix: "now", "in 5m", "in 3h",
 * "in 6d", then the day. A moment slightly past (a tick mid-flight) is
 * "now", never a negative countdown.
 */
export function formatTimeUntilShort(date: Date, now: Date): string {
  const until = date.getTime() - now.getTime();
  if (until < MINUTE_MS) return "now";
  const span = compactSpan(until);
  return span === null ? formatDay(date, { now }) : `in ${span}`;
}

/**
 * A whole number of days from today, in words: "today", "tomorrow", "in 29
 * days", "3 days ago", then months once days stop being how people think
 * about it ("in 12 months").
 */
export function formatDaysFromToday(days: number): string {
  const words = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (Math.abs(days) < 60) return words.format(days, "day");
  return words.format(Math.round(days / 30.44), "month");
}
