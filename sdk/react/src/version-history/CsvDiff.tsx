"use client";

/**
 * A CSV's changes by rows: the header once, each data row numbered on its
 * side, a removed row beside the added row with the same first cell (the
 * cells that changed marked), and long unchanged runs folded into a row that
 * says how many and opens on a click.
 */
import { useMemo, useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import { diffArrays } from "diff";
import { cn } from "@stigmer/design-tokens";
import { parseCsv } from "../run/TextContentRenderer.js";
import { foldRows, type FoldRow } from "./diff-rows.js";

/** Props for {@link CsvDiff}. */
export interface CsvDiffProps {
  /** The first version's text. */
  readonly before: string;
  /** The second version's text. */
  readonly after: string;
  /** Additional CSS classes for the root. */
  readonly className?: string;
}

interface CsvRow {
  readonly kind: "context" | "added" | "removed";
  readonly cells: readonly string[];
  /** Its data row's number on its side (the header not counted). */
  readonly row: number;
  /** The cells of the row it replaced or was replaced by. */
  readonly mate?: readonly string[];
}

/** Each data row of two CSVs in order, a removed row paired with the added row that shares its first cell. */
export function csvRows(before: string, after: string): { readonly head: readonly string[]; readonly rows: readonly CsvRow[] } {
  const [headBefore = [], ...gone] = parseCsv(before);
  const [headAfter = headBefore, ...come] = parseCsv(after);
  const key = (cells: readonly string[]) => JSON.stringify(cells);
  const rows: CsvRow[] = [];
  let b = 1;
  let a = 1;
  for (const change of diffArrays(gone.map(key), come.map(key))) {
    for (const value of change.value) {
      const cells = JSON.parse(value) as string[];
      if (change.added) rows.push({ kind: "added", cells, row: a++ });
      else if (change.removed) rows.push({ kind: "removed", cells, row: b++ });
      else {
        rows.push({ kind: "context", cells, row: a++ });
        b += 1;
      }
    }
  }
  return { head: headAfter, rows: pairRows(rows) };
}

function pairRows(rows: CsvRow[]): CsvRow[] {
  const out = [...rows];
  let at = 0;
  while (at < out.length) {
    if (out[at]!.kind === "context") {
      at += 1;
      continue;
    }
    const removed: number[] = [];
    const added: number[] = [];
    while (at < out.length && out[at]!.kind !== "context") {
      (out[at]!.kind === "removed" ? removed : added).push(at);
      at += 1;
    }
    let from = 0;
    for (const gone of removed) {
      const k = added.findIndex((come, index) => index >= from && out[come]!.cells[0] === out[gone]!.cells[0]);
      if (k < 0) continue;
      const come = added[k]!;
      out[gone] = { ...out[gone]!, mate: out[come]!.cells };
      out[come] = { ...out[come]!, mate: out[gone]!.cells };
      from = k + 1;
    }
  }
  return out;
}

/**
 * A CSV's changes drawn as a table by rows, the header once and unchanged
 * rows folded; the cells that changed in a replaced row are marked.
 */
export function CsvDiff({ before, after, className }: CsvDiffProps) {
  const { head, rows } = useMemo(() => csvRows(before, after), [before, after]);
  const folded = useMemo(() => foldRows<CsvRow>(rows), [rows]);
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const shown = folded.flatMap((row, index): (CsvRow | (FoldRow<CsvRow> & { readonly index: number }))[] =>
    row.kind !== "fold" ? [row] : opened.has(index) ? [...row.rows] : [{ ...row, index }],
  );
  const columns = head.length + 2;

  return (
    <div className={cn("stg:overflow-x-auto", className)}>
      <table className="stg:w-full stg:border-collapse stg:text-xs">
        <thead>
          <tr className="stg:border-b stg:border-border">
            <th scope="col" className="stg:w-px stg:py-1.5 stg:pl-3">
              <span className="stg:sr-only">Change</span>
            </th>
            <th scope="col" className="stg:w-px stg:py-1.5 stg:pr-3 stg:text-right stg:font-normal stg:text-2xs stg:text-muted-foreground">
              Row
            </th>
            {head.map((name, index) => (
              <th key={index} scope="col" className="stg:py-1.5 stg:pr-4 stg:text-left stg:font-medium stg:text-foreground">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, index) =>
            row.kind === "fold" ? (
              <tr key={`f${row.index}`} className="stg:border-b stg:border-border-muted">
                <td colSpan={columns} className="stg:bg-diff-hunk-header-bg stg:p-0">
                  <button
                    type="button"
                    onClick={() => setOpened((was) => new Set(was).add(row.index))}
                    className="stg:flex stg:w-full stg:items-center stg:gap-2 stg:px-3 stg:py-1 stg:text-left stg:text-xs stg:text-diff-hunk-header-fg stg:hover:underline"
                  >
                    <ChevronsUpDown className="stg:size-3" aria-hidden="true" />
                    {row.rows.length === 1 ? "1 unchanged row" : `${row.rows.length} unchanged rows`}
                  </button>
                </td>
              </tr>
            ) : (
              <tr
                key={index}
                aria-label={row.kind === "added" ? `Added row ${row.row}` : row.kind === "removed" ? `Removed row ${row.row}` : undefined}
                className={cn(
                  "stg:border-b stg:border-border-muted",
                  row.kind === "added" && "stg:bg-diff-added-bg",
                  row.kind === "removed" && "stg:bg-diff-removed-bg",
                )}
              >
                <td
                  aria-hidden="true"
                  className={cn(
                    "stg:py-1 stg:pl-3 stg:font-mono",
                    row.kind === "added" ? "stg:text-diff-added-fg" : "stg:text-diff-removed-fg",
                  )}
                >
                  {row.kind === "added" ? "+" : row.kind === "removed" ? "−" : ""}
                </td>
                <td className="stg:py-1 stg:pr-3 stg:text-right stg:font-mono stg:text-2xs stg:text-muted-foreground">{row.row}</td>
                {head.map((_, cell) => {
                  const text = row.cells[cell] ?? "";
                  const changed = row.mate !== undefined && (row.mate[cell] ?? "") !== text;
                  return (
                    <td key={cell} className="stg:py-1 stg:pr-4 stg:text-foreground">
                      {changed ? (
                        <mark
                          className={cn(
                            "stg:rounded-sm stg:text-foreground",
                            row.kind === "added" ? "stg:bg-diff-added-word-bg" : "stg:bg-diff-removed-word-bg",
                          )}
                        >
                          {text}
                        </mark>
                      ) : (
                        text
                      )}
                    </td>
                  );
                })}
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}
