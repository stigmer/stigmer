"use client";

/**
 * One plugin's cases in an eval run as a table: one row per case, one
 * column group per target, under it where the case is when that needs
 * saying (failed and why, still running, not run: never "failed" for a
 * case no try of which has finished, whose score and whether every try
 * passed read "—"),
 * each case opening to its notes, its MCP servers and its tries, one per
 * line with its own result and reason and an Open link to its run when
 * the caller passes `onNavigateToRun`; the cases not run listed below
 * with their reasons.
 *
 * Two forms. An eval run that compares a plugin, both arms: `WITH`,
 * `W/OUT`, `Δ` and "Passed every try" per target, each try labelled with
 * its arm. One that compares none, one arm: the score and "Passed every
 * try" per target, each try by its number alone. The column is the CLI's
 * `PASS^k` (pass^k: every one of k tries passed), named in words here
 * because the console's other tabs speak in tries; the CLI keeps Claude
 * Code's heading. The form is the caller's choice, never inferred
 * from one plugin's data, so every plugin block of an eval run keeps the
 * same columns. Headers are in sentence case ("Score"), and a target reads
 * as its model's name from the registry, with its harness when the run's
 * targets span harnesses, or its harness's default ("the platform's
 * default model"), never its key ("stigmer/default"); each reads unique
 * (`useTargetModelName`).
 *
 * Kept apart from the results view so each plugin block renders one
 * table. Pinned through `__tests__/EvalRunResults.test.tsx` and the tab
 * tests.
 *
 * All visual properties flow through `--stgm-*` tokens.
 */

import { useState } from "react";
import { cn } from "@stigmer/design-tokens";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { useTargetModelName } from "./useTargetModelName.js";
import {
  formatDelta,
  formatScore,
  type EvalCaseCell,
  type EvalCaseRow,
} from "./eval-view.js";

/** Which arms the table shows: both (an eval run that compares a plugin) or the with-arm alone. */
export type EvalCaseTableArms = "both" | "with";

/** Props for {@link EvalCaseTable}. */
export interface EvalCaseTableProps {
  /** The cases, from `caseSourceRowsOf`. */
  readonly rows: readonly EvalCaseRow[];
  /** The target columns, in order. */
  readonly labels: readonly string[];
  readonly arms: EvalCaseTableArms;
  /** Opens a try's run; tries are not links when omitted. */
  readonly onNavigateToRun?: (runId: string) => void;
}

/** The cases that ran as a table, then the cases not run with their reasons. */
export function EvalCaseTable({
  rows,
  labels,
  arms,
  onNavigateToRun,
}: EvalCaseTableProps) {
  const [openCase, setOpenCase] = useState<string | null>(null);
  // A target's key ("stigmer/default") is the cells' match key; people read its model's name.
  const nameOf = useTargetModelName(labels);
  const ran = rows.filter((row) => row.notRun === "");
  const notRun = rows.filter((row) => row.notRun !== "");
  const span = arms === "both" ? 4 : 2;

  return (
    <>
      {ran.length > 0 && (
        <div className="stg:overflow-x-auto">
          <table className="stg:w-full stg:text-xs">
            <thead>
              {labels.length > 1 && (
                <tr className="stg:text-left stg:text-muted-foreground">
                  <td />
                  {labels.map((label) => (
                    <th
                      key={label}
                      scope="colgroup"
                      colSpan={span}
                      className={CELL_CLASS}
                    >
                      {nameOf(label)}
                    </th>
                  ))}
                </tr>
              )}
              <tr className="stg:border-b stg:border-border stg:text-left stg:text-muted-foreground">
                <th scope="col" className={CELL_CLASS}>
                  Case
                </th>
                {labels.map((label) => (
                  <TargetHeaders key={label} label={nameOf(label)} arms={arms} />
                ))}
              </tr>
            </thead>
            <tbody>
              {ran.map((row) => (
                <CaseRowView
                  key={row.name}
                  row={row}
                  labels={labels}
                  nameOf={nameOf}
                  arms={arms}
                  open={openCase === row.name}
                  onToggle={() =>
                    setOpenCase(openCase === row.name ? null : row.name)
                  }
                  onNavigateToRun={onNavigateToRun}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {notRun.length > 0 && (
        <ul
          className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-0.5")}
          aria-label="Cases not run"
        >
          {notRun.map((row) => (
            <li key={row.name} className="stg:text-xs stg:text-muted-foreground">
              <span className="stg:font-medium stg:text-foreground">
                {row.name}
              </span>
              : {row.notRun}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function TargetHeaders({
  label,
  arms,
}: {
  readonly label: string;
  readonly arms: EvalCaseTableArms;
}) {
  if (arms === "with") {
    return (
      <>
        <th scope="col" className={CELL_CLASS} aria-label={`Score, ${label}`}>
          Score
        </th>
        <th
          scope="col"
          className={CELL_CLASS}
          aria-label={`Passed every try, ${label}`}
        >
          Passed every try
        </th>
      </>
    );
  }
  return (
    <>
      <th
        scope="col"
        className={CELL_CLASS}
        aria-label={`With the plugin, ${label}`}
      >
        WITH
      </th>
      <th
        scope="col"
        className={CELL_CLASS}
        aria-label={`Without the plugin, ${label}`}
      >
        W/OUT
      </th>
      <th
        scope="col"
        className={CELL_CLASS}
        aria-label={`Difference, ${label}`}
      >
        Δ
      </th>
      <th
        scope="col"
        className={CELL_CLASS}
        aria-label={`Passed every try, ${label}`}
      >
        Passed every try
      </th>
    </>
  );
}

function CaseRowView({
  row,
  labels,
  nameOf,
  arms,
  open,
  onToggle,
  onNavigateToRun,
}: {
  readonly row: EvalCaseRow;
  readonly labels: readonly string[];
  /** A target's key in words: its model's name. */
  readonly nameOf: (label: string) => string;
  readonly arms: EvalCaseTableArms;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onNavigateToRun?: (runId: string) => void;
}) {
  const cells = labels.map((label) =>
    row.cells.find((cell) => cell.target === label),
  );
  const lines = row.cells.filter((cell) => cell.line !== null);
  const colSpan = 1 + labels.length * (arms === "both" ? 4 : 2);
  return (
    <>
      <tr
        className={cn(
          lines.length === 0 && !open && "stg:border-b stg:border-border stg:last:border-b-0",
        )}
      >
        <th
          scope="row"
          className={cn(
            CELL_CLASS,
            "stg:text-left stg:font-medium stg:text-foreground",
          )}
        >
          <Tooltip>
            <TooltipTrigger
              render={<button type="button" />}
              aria-expanded={open}
              onClick={onToggle}
              className="stg:max-sm:max-w-40 stg:max-sm:truncate stg:text-left stg:hover:underline stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
            >
              {row.name}
            </TooltipTrigger>
            <TooltipContent>{row.name}</TooltipContent>
          </Tooltip>
        </th>
        {cells.map((cell, index) => (
          <CellView key={labels[index]} cell={cell} arms={arms} />
        ))}
      </tr>
      {lines.length > 0 && (
        <tr
          className={cn(
            !open && "stg:border-b stg:border-border stg:last:border-b-0",
          )}
        >
          <td colSpan={colSpan} className="stg:px-2 stg:pb-1.5 stg:text-muted-foreground">
            <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-0.5")}>
              {lines.map((cell) => (
                <li key={cell.target}>
                  {labels.length > 1 && (
                    <span>{nameOf(cell.target)}: </span>
                  )}
                  <span className="stg:font-medium stg:text-foreground">
                    {cell.line?.status}
                  </span>
                  {cell.line?.detail ? `: ${cell.line.detail}` : ""}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
      {open && (
        <tr className="stg:border-b stg:border-border stg:last:border-b-0">
          <td
            colSpan={colSpan}
            className={cn(CELL_CLASS, "stg:bg-muted-subtle")}
          >
            <TryList row={row} nameOf={nameOf} arms={arms} onNavigateToRun={onNavigateToRun} />
          </td>
        </tr>
      )}
    </>
  );
}

function CellView({
  cell,
  arms,
}: {
  readonly cell: EvalCaseCell | undefined;
  readonly arms: EvalCaseTableArms;
}) {
  if (cell === undefined || cell.notRun !== "") {
    return (
      <td
        colSpan={arms === "both" ? 4 : 2}
        className={cn(CELL_CLASS, "stg:text-muted-foreground")}
      >
        {cell?.notRun ?? "—"}
      </td>
    );
  }
  // Until a try ends, the case has no result: neither a failing colour nor
  // "no" under pass^k.
  const settled = cell.finishedTries > 0;
  const score = (
    <td
      className={cn(
        CELL_CLASS,
        cell.passed || !settled ? "stg:text-foreground" : "stg:text-status-degraded",
      )}
    >
      {formatScore(cell.withScore)}
    </td>
  );
  const passK = (
    <td className={CELL_CLASS}>{settled ? (cell.passK ? "yes" : "no") : "—"}</td>
  );
  if (arms === "with") {
    return (
      <>
        {score}
        {passK}
      </>
    );
  }
  return (
    <>
      {score}
      <td className={cn(CELL_CLASS, "stg:text-muted-foreground")}>
        {formatScore(cell.withoutScore)}
      </td>
      <td className={CELL_CLASS}>{formatDelta(cell.delta)}</td>
      {passK}
    </>
  );
}

function TryList({
  row,
  nameOf,
  arms,
  onNavigateToRun,
}: {
  readonly row: EvalCaseRow;
  readonly nameOf: (label: string) => string;
  readonly arms: EvalCaseTableArms;
  readonly onNavigateToRun?: (runId: string) => void;
}) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      {row.notes.length > 0 && (
        <ul
          className={cn(UNSTYLED_LIST, "stg:text-muted-foreground")}
          aria-label={`Notes on ${row.name}`}
        >
          {row.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {row.mocked.length > 0 && (
        <ul
          className={cn(UNSTYLED_LIST, "stg:font-mono stg:text-muted-foreground")}
          aria-label={`MCP servers of ${row.name}`}
        >
          {row.mocked.map((server) => (
            <li key={server}>{server}</li>
          ))}
        </ul>
      )}
      {row.cells.map((cell) => (
        <div key={cell.target} className="stg:flex stg:flex-col stg:gap-0.5">
          <span className="stg:text-muted-foreground">
            {nameOf(cell.target)}
          </span>
          <ul
            className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-0.5")}
            aria-label={`Tries on ${nameOf(cell.target)}`}
          >
            {cell.tries.map((attempt) => {
              const name =
                arms === "with"
                  ? `Try ${attempt.index}`
                  : `${attempt.arm === "with" ? "With" : "Without"}, try ${attempt.index}`;
              return (
                <li
                  key={`${attempt.arm}:${attempt.index}`}
                  className="stg:flex stg:flex-wrap stg:items-baseline stg:gap-x-2"
                >
                  <span className="stg:text-muted-foreground">
                    <span className="stg:text-foreground">{name}</span> · {attempt.summary}
                  </span>
                  {onNavigateToRun !== undefined && attempt.runId !== "" && (
                    <button
                      type="button"
                      aria-label={
                        arms === "with"
                          ? `Open try ${attempt.index}`
                          : `Open try ${attempt.index} ${attempt.arm} the plugin`
                      }
                      onClick={() => onNavigateToRun(attempt.runId)}
                      className="stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                    >
                      Open
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

const CELL_CLASS = "stg:px-2 stg:py-1.5";
