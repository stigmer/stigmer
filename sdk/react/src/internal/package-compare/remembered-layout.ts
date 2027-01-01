/**
 * How a person last chose to read a diff, one column or side by side,
 * remembered in this browser so the next comparison opens the same way.
 *
 * A per-viewer convenience and nothing more: the choice lives in
 * `localStorage`, never reaches the server, and any failure (a private
 * window, blocked storage, a value another version wrote) reads as one
 * column and writes nothing.
 */

/** The `localStorage` key, versioned so a later shape starts fresh. */
export const DIFF_LAYOUT_STORAGE_KEY = "stigmer:diff:layout:v1";

/** How a diff is laid out. */
export type DiffLayout = "unified" | "split";

/** The layout last chosen; one column when none or unreadable. */
export function readRememberedLayout(): DiffLayout {
  try {
    return window.localStorage.getItem(DIFF_LAYOUT_STORAGE_KEY) === "split" ? "split" : "unified";
  } catch {
    return "unified";
  }
}

/** Remember `layout` for the next comparison. */
export function rememberLayout(layout: DiffLayout): void {
  try {
    window.localStorage.setItem(DIFF_LAYOUT_STORAGE_KEY, layout);
  } catch {
    // Storage refused: the choice lasts this page only.
  }
}
