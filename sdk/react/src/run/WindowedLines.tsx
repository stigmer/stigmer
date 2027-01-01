"use client";

// A long file's rows, drawn a screen at a time in a box of its own height,
// loaded apart from the renderer so only a page that opens one carries the
// list library.

import { useEffect, useRef, type ReactNode } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";

/** Height of a windowed file's box: the rest scrolls inside it. */
const WINDOW_HEIGHT = 480;

/** Rows a windowed file draws before its box is measured, so its first screen paints at once. */
const FIRST_ROWS = 30;

/**
 * A long file's rows, drawn a screen at a time in a box of its own height;
 * a reveal or a picked run scrolls its line into the middle.
 */
export function WindowedLines({
  count,
  row,
  label,
  target,
  targetKey,
}: {
  readonly count: number;
  readonly label?: string;
  readonly row: (index: number) => ReactNode;
  readonly target?: number;
  readonly targetKey?: number;
}) {
  const handle = useRef<VirtuosoHandle>(null);
  useEffect(() => {
    if (target !== undefined) handle.current?.scrollToIndex({ index: target - 1, align: "center" });
  }, [targetKey]);
  return (
    <div className="stg:font-mono stg:text-xs stg:text-foreground">
      <Virtuoso ref={handle} style={{ height: WINDOW_HEIGHT }} totalCount={count} initialItemCount={Math.min(count, FIRST_ROWS)} itemContent={(index) => row(index)} tabIndex={0} aria-label={label} />
    </div>
  );
}
