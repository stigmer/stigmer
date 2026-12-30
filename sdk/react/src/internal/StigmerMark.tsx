// Stigmer's mark, drawn inline in the console's own chrome (the top bar),
// in the text color so it follows light and dark. Its outline is the brand's,
// generated into ./stigmer-mark-paths.ts from brand/logo.svg. Internal: the
// console's chrome draws it; a developer's product never does.

import { STIGMER_MARK_PATHS } from "./stigmer-mark-paths.js";

/** The mark at `size` pixels, hidden from assistive tech: its link names it. */
export function StigmerMark({
  size = 24,
  className,
}: {
  readonly size?: number;
  readonly className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 34 34"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {STIGMER_MARK_PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
