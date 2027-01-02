"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronsUpDown } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import type { DiffHunk, DiffLine } from "./types.js";
import { highlightLines } from "../internal/code-highlight.js";
import { MoreChanges } from "./MoreChanges.js";
import {
  firstChanges,
  foldRows,
  hunkRows,
  lineRows,
  splitRows,
  type DiffRow,
  type FoldRow,
  type SplitRow,
  type WordPart,
} from "./diff-rows.js";

/** Props for {@link DiffViewer}. */
export interface DiffViewerProps {
  /**
   * Hunks to render — output of `computeDiff()`. Leave out when `source`
   * is given: the two texts are then diffed whole.
   */
  readonly hunks?: readonly DiffHunk[];
  /**
   * The two texts whole. Given them, the diff shows every line: each side's
   * numbers, long unchanged runs folded into a row that says how many and
   * opens on a click, and lines highlighted by `language`.
   */
  readonly source?: { readonly before: string; readonly after: string };
  /** One column (the default), or the two texts side by side. */
  readonly layout?: "unified" | "split";
  /** The texts' language or file extension, for highlighting with `source`; unknown ones stay plain. */
  readonly language?: string;
  /** Whether long lines wrap (the default) or scroll sideways. */
  readonly wrap?: boolean;
  /** File path displayed in the header. */
  readonly filePath?: string;
  /**
   * Whether each line shows its number in the file. Defaults to `true`. A
   * step's diff turns it off: its hunks are numbered from the fragment the
   * agent replaced, not the file, so a number there would mislead.
   */
  readonly lineNumbers?: boolean;
  /**
   * Whether each removed line sits beside the line that replaced it (`-a`,
   * `+a'`, `-b`, `+b'`) rather than every removal before every addition.
   * Defaults to `false`, the unified order version history reads in.
   */
  readonly paired?: boolean;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
}

/**
 * Generic diff renderer for a single file.
 *
 * Renders a diff with line numbers, `+`/`-` prefix indicators and, inside a
 * changed line paired with the line most like it, its changed words marked.
 * From hunks it draws them with separator headers; from `source` it draws
 * every line, folding long unchanged runs, in one column or side by side.
 * Uses `--stgm-diff-*` design tokens for all colors — respects light/dark
 * mode and preset overrides.
 *
 * Accessibility: uses a `<table>` with proper column headers, `+`/`-`
 * text indicators alongside color (color is never the sole channel),
 * and ARIA labels on change lines for screen readers.
 *
 * Zero Console dependencies — safe for platform builder embedding.
 *
 * @example
 * ```tsx
 * function SkillDiff({ before, after }: { before: string; after: string }) {
 *   return <DiffViewer source={{ before, after }} language="md" layout="split" filePath="SKILL.md" />;
 * }
 * ```
 */
export function DiffViewer({
  hunks,
  source,
  layout = "unified",
  language,
  wrap = true,
  filePath,
  lineNumbers = true,
  paired = false,
  className,
}: DiffViewerProps) {
  const sourceRows = useMemo(() => (source !== undefined ? foldRows(lineRows(source.before, source.after)) : null), [source]);
  const lit = useMemo(
    () =>
      source !== undefined && language !== undefined
        ? { before: highlightLines(source.before, language), after: highlightLines(source.after, language) }
        : null,
    [source, language],
  );
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const [whole, setWhole] = useState(false);
  const first = sourceRows !== null ? firstChanges(unfold(sourceRows, opened), whole) : null;

  const empty = sourceRows !== null ? sourceRows.every((row) => row.kind === "fold" || row.kind === "context") : (hunks ?? []).length === 0;
  if (empty && sourceRows === null) {
    return (
      <div
        role="status"
        className={cn(
          "stg:flex stg:items-center stg:justify-center stg:py-8 stg:text-sm stg:text-muted-foreground",
          className,
        )}
      >
        No changes
      </div>
    );
  }

  const body = (row: DiffRow) => lineBody(row, lit);
  const open = (index: number) => setOpened((was) => new Set(was).add(index));

  return (
    <div
      className={cn(
        "stg:overflow-auto stg:rounded-lg stg:border stg:border-border stg:font-mono stg:text-xs",
        className,
      )}
    >
      {filePath && (
        <div className="stg:sticky stg:top-0 stg:z-10 stg:border-b stg:border-border stg:bg-muted stg:px-3 stg:py-1.5 stg:text-xs stg:font-medium stg:text-muted-foreground">
          {filePath}
        </div>
      )}

      {sourceRows !== null && layout === "split" ? (
        <table className="stg:w-full stg:table-fixed stg:border-collapse" role="table">
          <colgroup>
            <col className="stg:w-12" />
            <col />
            <col className="stg:w-12" />
            <col />
          </colgroup>
          <thead className="stg:sr-only">
            <tr>
              <th scope="col">Line before</th>
              <th scope="col">Before</th>
              <th scope="col">Line after</th>
              <th scope="col">After</th>
            </tr>
          </thead>
          <tbody>
            {splitRows(first!.rows).map((row, index) =>
              row.kind === "fold" ? (
                <FoldLine key={index} rows={row.rows} columns={4} onOpen={() => open((row as IndexedFold).index)} />
              ) : (
                <SplitLine key={index} row={row} body={body} wrap={wrap} />
              ),
            )}
          </tbody>
        </table>
      ) : (
        <table className="stg:w-full stg:border-collapse" role="table">
          <thead className="stg:sr-only">
            <tr>
              {lineNumbers && sourceRows !== null && <th scope="col">Line before</th>}
              {lineNumbers && <th scope="col">{sourceRows !== null ? "Line after" : "Line"}</th>}
              <th scope="col">Change</th>
              <th scope="col">Content</th>
            </tr>
          </thead>
          <tbody>
            {first !== null
              ? first.rows.map((row, index) =>
                  row.kind === "fold" ? (
                    <FoldLine key={`f${row.index}`} rows={row.rows} columns={lineNumbers ? 4 : 2} onOpen={() => open(row.index)} />
                  ) : (
                    <UnifiedLine key={index} row={row} body={body} wrap={wrap} numbers={lineNumbers ? "both" : "none"} />
                  ),
                )
              : (hunks ?? []).map((hunk, hunkIdx) => (
                  <HunkRows key={hunkIdx} hunk={hunk} isFirst={hunkIdx === 0} lineNumbers={lineNumbers} paired={paired} wrap={wrap} />
                ))}
          </tbody>
        </table>
      )}
      {first !== null && first.rest > 0 && <MoreChanges shown={first.shown} rest={first.rest} noun="line" onShow={() => setWhole(true)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Folds
// ---------------------------------------------------------------------------

type IndexedFold = FoldRow & { readonly index: number };

/** The rows with each opened fold's lines given back, and each closed one knowing its place. */
function unfold(rows: readonly (DiffRow | FoldRow)[], opened: ReadonlySet<number>): (DiffRow | IndexedFold)[] {
  return rows.flatMap((row, index): (DiffRow | IndexedFold)[] =>
    row.kind !== "fold" ? [row] : opened.has(index) ? [...row.rows] : [{ ...row, index }],
  );
}

function FoldLine({ rows, columns, onOpen }: { readonly rows: readonly DiffRow[]; readonly columns: number; readonly onOpen: () => void }) {
  return (
    <tr>
      <td colSpan={columns} className="stg:bg-muted stg:px-3 stg:py-1">
        <button
          type="button"
          onClick={onOpen}
          className="stg:inline-flex stg:items-center stg:gap-2 stg:rounded-sm stg:font-mono stg:text-2xs stg:text-muted-foreground stg:hover:text-foreground stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
        >
          <ChevronsUpDown className="stg:size-3" aria-hidden="true" />
          {`${rows.length} unchanged lines`}
        </button>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Hunk rendering
// ---------------------------------------------------------------------------

function HunkRows({
  hunk,
  isFirst,
  lineNumbers,
  paired,
  wrap,
}: {
  readonly hunk: DiffHunk;
  readonly isFirst: boolean;
  readonly lineNumbers: boolean;
  readonly paired: boolean;
  readonly wrap: boolean;
}) {
  const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`;
  const rows = useMemo(() => hunkRows(paired ? pairChanges(hunk.lines) : hunk.lines), [hunk, paired]);

  return (
    <>
      {!isFirst && (
        <tr>
          <td
            colSpan={lineNumbers ? 3 : 2}
            className="stg:select-none stg:bg-diff-hunk-header-bg stg:px-3 stg:py-1 stg:text-2xs stg:text-diff-hunk-header-fg"
            aria-label={`Hunk: ${header}`}
          >
            {header}
          </td>
        </tr>
      )}
      {rows.map((row, lineIdx) => (
        <UnifiedLine key={lineIdx} row={row} body={(line) => lineBody(line, null)} wrap={wrap} numbers={lineNumbers ? "one" : "none"} />
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Line rendering
// ---------------------------------------------------------------------------

const LINE_NUM_CLASSES =
  "stg:w-[1px] stg:min-w-10 stg:select-none stg:whitespace-nowrap stg:px-2 stg:text-right stg:align-top stg:text-2xs stg:text-muted-foreground";
const MARKER_CLASSES = "stg:w-[1px] stg:select-none stg:px-1 stg:text-center stg:align-top";

/**
 * A hunk's lines with each removed line beside its replacement: in every
 * stretch of removals followed by additions, the n-th removal is followed by
 * the n-th addition, and the stretch's longer side keeps its rest in order.
 */
export function pairChanges(lines: readonly DiffLine[]): readonly DiffLine[] {
  const out: DiffLine[] = [];
  let at = 0;
  while (at < lines.length) {
    if (lines[at]!.type !== "removed") {
      out.push(lines[at]!);
      at += 1;
      continue;
    }
    const removed: DiffLine[] = [];
    while (at < lines.length && lines[at]!.type === "removed") removed.push(lines[at++]!);
    const added: DiffLine[] = [];
    while (at < lines.length && lines[at]!.type === "added") added.push(lines[at++]!);
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      if (i < removed.length) out.push(removed[i]!);
      if (i < added.length) out.push(added[i]!);
    }
  }
  return out;
}

function rowTint(kind: DiffRow["kind"]): string {
  return kind === "added" ? "stg:bg-diff-added-bg" : kind === "removed" ? "stg:bg-diff-removed-bg" : "";
}

function rowLabel(row: DiffRow): string | undefined {
  return row.kind === "added"
    ? `Added line ${row.after}: ${row.text}`
    : row.kind === "removed"
      ? `Removed line ${row.before}: ${row.text}`
      : undefined;
}

/** A line's text: its changed words marked, else highlighted where its side's text was. */
function lineBody(
  row: DiffRow,
  lit: { readonly before: ReactNode[] | null; readonly after: ReactNode[] | null } | null,
): ReactNode {
  if (row.words !== undefined) return <Words parts={row.words} kind={row.kind} />;
  const shown = row.kind === "removed" ? lit?.before?.[row.before! - 1] : lit?.after?.[row.after! - 1];
  return shown ?? (row.text === "" ? " " : row.text);
}

function Words({ parts, kind }: { readonly parts: readonly WordPart[]; readonly kind: DiffRow["kind"] }) {
  return parts.map((part, index) =>
    part.changed ? (
      <mark
        key={index}
        className={cn(
          "stg:rounded-sm stg:text-foreground",
          kind === "added" ? "stg:bg-diff-added-word-bg" : "stg:bg-diff-removed-word-bg",
        )}
      >
        {part.text}
      </mark>
    ) : (
      <span key={index}>{part.text}</span>
    ),
  );
}

function textClasses(wrap: boolean): string {
  return cn("stg:pl-2 stg:pr-3 stg:align-top", wrap ? "stg:whitespace-break-spaces stg:[overflow-wrap:anywhere]" : "stg:whitespace-pre");
}

function UnifiedLine({
  row,
  body,
  wrap,
  numbers,
}: {
  readonly row: DiffRow;
  readonly body: (row: DiffRow) => ReactNode;
  readonly wrap: boolean;
  /** `one`: each line's number on its own side; `both`: the first text's and the second's. */
  readonly numbers: "one" | "both" | "none";
}) {
  const marker = row.kind === "added" ? "+" : row.kind === "removed" ? "-" : " ";
  const markerColor =
    row.kind === "added"
      ? "stg:text-diff-added-fg"
      : row.kind === "removed"
        ? "stg:text-diff-removed-fg"
        : "stg:text-muted-foreground-faint";

  // One gutter by default — the Cursor/VS Code inline-diff convention: each
  // line shows the number from the side it belongs to (the new-file number
  // for added and context lines, the old-file number for a removed line).
  // A whole-text diff shows both sides' numbers, as a comparison page does.
  return (
    <tr className={rowTint(row.kind)} aria-label={rowLabel(row)}>
      {numbers === "both" && <td className={LINE_NUM_CLASSES}>{row.before ?? ""}</td>}
      {numbers === "both" && <td className={LINE_NUM_CLASSES}>{row.after ?? ""}</td>}
      {numbers === "one" && <td className={LINE_NUM_CLASSES}>{row.after ?? row.before ?? ""}</td>}
      <td className={cn(MARKER_CLASSES, markerColor)} aria-hidden="true">
        {marker}
      </td>
      <td className={textClasses(wrap)}>{body(row)}</td>
    </tr>
  );
}

function SplitLine({ row, body, wrap }: { readonly row: SplitRow; readonly body: (row: DiffRow) => ReactNode; readonly wrap: boolean }) {
  const side = (line: DiffRow | undefined, number: number | undefined, key: string) =>
    line === undefined ? (
      // A filler where this side has no line.
      <td key={key} colSpan={2} className="stg:bg-muted" aria-hidden="true" />
    ) : (
      [
        <td key={`${key}n`} className={cn(LINE_NUM_CLASSES, rowTint(line.kind))}>
          {number ?? ""}
        </td>,
        <td key={`${key}t`} className={cn(textClasses(wrap), rowTint(line.kind))} aria-label={rowLabel(line)}>
          {body(line)}
        </td>,
      ]
    );
  return (
    <tr>
      {side(row.left, row.left?.before, "l")}
      {side(row.right, row.right?.after, "r")}
    </tr>
  );
}
