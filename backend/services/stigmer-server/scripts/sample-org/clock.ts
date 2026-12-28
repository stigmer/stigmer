// The record's clock moved onto the seeding moment: every record date is
// shifted by the same whole number of days, so the record's "now"
// (2026-07-20 11:00 UTC) falls on the day of `--now` and "3 days ago", the
// 30-day window and "next tonight, 02:00" read as drawn. Times of day are
// kept; weekdays move with the shift (the checklist says so).
// Domain: development tool (the sample organization).
import { RECORD_NOW } from "./record/quality.js";

const DAY = 864e5;

/** Midnight UTC of a day, in milliseconds. */
function midnight(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export interface SampleClock {
  /** Whole days between the record's day and the seeding day. */
  readonly shiftDays: number;
  /** The seeding moment. */
  readonly now: Date;
  /** A record day ("2026-07-16"), with an optional time ("10:58"; noon UTC when absent), on the seeding calendar. */
  at(recordDay: string, time?: string): Date;
  /** A record instant ("2026-07-17 14:05") on the seeding calendar. */
  instant(recordAt: string): Date;
  /** A record day as it reads on the seeding calendar ("2026-12-22"). */
  day(recordDay: string): string;
}

/**
 * The clock for a seeding moment. A record time later in the day than the
 * moment is kept: the record's own "today" rows are dated up to 10:58,
 * before its 11:00 clock, so a seeding earlier in the day may date a row a
 * few hours ahead of it; the day, which every screen reads, is right.
 */
export function sampleClock(now: Date): SampleClock {
  const shiftDays = Math.round(
    (midnight(now.getTime()) - midnight(RECORD_NOW)) / DAY,
  );
  const shift = shiftDays * DAY;
  const at = (recordDay: string, time = "12:00"): Date => {
    const [h = 0, m = 0] = time.split(":").map(Number);
    const base = Date.parse(`${recordDay}T00:00:00Z`);
    if (Number.isNaN(base)) throw new Error(`not a record day: ${recordDay}`);
    return new Date(base + shift + (h * 60 + m) * 60_000);
  };
  return {
    shiftDays,
    now,
    at,
    instant: (recordAt) => {
      const [day = "", time] = recordAt.split(" ");
      return at(day, time);
    },
    day: (recordDay) => at(recordDay).toISOString().slice(0, 10),
  };
}
