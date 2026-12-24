/**
 * When the quiet row under an answer shows, and when the quiet parts in it
 * show: one list of states, read once by the row and once by its parts, so
 * a part never hides while its row shows (stigmer/stigmer#3580).
 *
 * The row shows while the answer (or, alone at a turn's foot, the row
 * itself: an unnamed `group`) is hovered, while the keyboard's focus is in
 * it, while one of its menus is open (its trigger marked
 * `data-popup-open`), while something is open under it (marked
 * `data-disclosed`), and always on a screen with no hover. A part, such as
 * an unpressed thumb or an unopened "Make a test case", reads the same
 * states from the row it sits in, which marks itself the `quiet` group.
 *
 * The row alone also shows while the answer it sits under was rated
 * (RunScores marks itself `data-rated`), so the rating reads at rest with
 * the pointer elsewhere (stigmer/stigmer#3668), and while a line rests
 * under the answer (marked `data-noted`: the viewer's saved note, the test
 * made from the answer). Its parts do not, so an unopened "Make a test
 * case" stays hidden until the row is pointed at, with one exception: on
 * an answer rated down (RunScores marks itself `data-rated-down`) it shows
 * at rest beside the filled thumb, since making a test is the next thing
 * a builder does with a bad answer (stigmer/stigmer#3741). That one part
 * takes {@link QUIET_TEST_CASE_REVEAL}; every other part keeps
 * {@link QUIET_PART_REVEAL}.
 *
 * The classes are written out in full here, not built from parts, so the
 * kit's stylesheet build finds each one.
 *
 * @internal Not part of the public API.
 */

/** Marks the quiet row: the group its parts read their states from. */
export const QUIET_ROW_GROUP = "stg:group/quiet";

/** The row's own reveal: hidden until one of its states holds. */
export const QUIET_ROW_REVEAL =
  "stg:opacity-0 stg:group-hover:opacity-100 stg:focus-within:opacity-100 stg:has-[[data-popup-open]]:opacity-100 stg:has-[[data-disclosed]]:opacity-100 stg:has-[[data-rated]]:opacity-100 stg:has-[[data-noted]]:opacity-100 stg:[@media(hover:none)]:opacity-100";

/** A part's reveal: hidden until its row's state holds, read from the `quiet` group. */
export const QUIET_PART_REVEAL =
  "stg:opacity-0 stg:group-hover:opacity-100 stg:group-focus-within/quiet:opacity-100 stg:group-has-[[data-popup-open]]/quiet:opacity-100 stg:group-has-[[data-disclosed]]/quiet:opacity-100 stg:[@media(hover:none)]:opacity-100";

/**
 * "Make a test case" (or "Open the test"): a part's reveal, plus shown at
 * rest on an answer rated down, read from the row the part sits in
 * (`data-rated-down` inside it) or, alone at a turn's foot, from the scores'
 * own root, which is the group and carries the mark itself.
 */
export const QUIET_TEST_CASE_REVEAL =
  "stg:opacity-0 stg:group-hover:opacity-100 stg:group-focus-within/quiet:opacity-100 stg:group-has-[[data-popup-open]]/quiet:opacity-100 stg:group-has-[[data-disclosed]]/quiet:opacity-100 stg:group-has-[[data-rated-down]]/quiet:opacity-100 stg:group-data-[rated-down]/quiet:opacity-100 stg:[@media(hover:none)]:opacity-100";

/**
 * Marks a workbench list's row (`ResourceList`): the group a row's own act
 * reads its states from, so moving onto the row's menu keeps it shown.
 */
export const ROW_GROUP = "stg:group/row";

/**
 * A list row's main act (the agents list's Start session): always shown
 * below the `sm` width, where the row is laid out for a phone; from `sm` up,
 * on a screen with hover, hidden until the row is hovered, focus is within
 * it, or its menu is open. Hidden by opacity, so its space is kept and
 * nothing in the row moves when it shows.
 */
export const ROW_ACT_REVEAL =
  "stg:sm:[@media(hover:hover)]:opacity-0 stg:group-hover/row:opacity-100 stg:group-focus-within/row:opacity-100 stg:group-has-[[data-popup-open]]/row:opacity-100";
