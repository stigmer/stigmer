import { formatTimeAgoShort } from "../internal/format-date.js";

/**
 * The SDK's compact relative-time vocabulary: one deterministic "how long
 * ago" formatter so timestamps read identically everywhere (consolidated
 * from eight per-component drifting copies). Pass
 * `now` to freeze the clock in tests.
 *
 * Compact single-unit output — a row suffix, not prose:
 * `now`, `5m`, `3h`, `6d`, then a short date (`Jul 12`, `Jul 12, 2025`)
 * once "days ago" stops being how people think about it.
 *
 * Born on the recents list, where it renders the otherwise-invisible sort
 * key: the list sorts by LAST ACTIVITY (`statusAudit.updatedAt`) while
 * run names embed their CREATION time, so an old run re-bumped by a
 * late status change sorts above newer-named items and reads as "wrong
 * order" unless the row says why it is there.
 */
export function formatRelativeTime(date: Date, now?: Date): string {
  return formatTimeAgoShort(date, now);
}
