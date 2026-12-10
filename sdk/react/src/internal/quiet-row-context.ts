/**
 * Whether a part sits inside an answer's quiet row (run/MessageEntry.tsx).
 *
 * The row lays out its own pieces while something is open under it: the
 * pieces' first line stays the row's line (Copy, the scores' chips, the
 * host's actions), and what opens takes a line of its own below, from the
 * answer's left edge across its width (stigmer/stigmer#3741). A part that
 * draws both a chip line and a block under it (RunScores) reads this to
 * hand its two pieces to the row (its root `display: contents`) instead of
 * stacking them in a column of its own, which would start the block after
 * Copy. Outside the row, alone at a turn's foot, the part keeps its own box.
 *
 * @internal Not part of the public API.
 */
import { createContext, useContext } from "react";

/** `true` inside an answer's quiet row. */
export const InQuietRowContext = createContext(false);

/** Whether the calling part sits inside an answer's quiet row. */
export function useInQuietRow(): boolean {
  return useContext(InQuietRowContext);
}
