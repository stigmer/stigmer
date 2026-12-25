"use client";

// Compare two versions: pick any two loaded versions, then read What
// changed (part by part, from the older to the newer, `PartChanges`) or
// How each did (the quality report's checks, thumbs and judge counts for
// each, and each one's cases passing, then each case's result on both,
// the agent's own first, a case whose result differs first within each).
// The Versions tab opens it at What changed; the Quality tab opens the
// same pop-up at How each did.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useState } from "react";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { QualitySummary } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import type { VersionEntry } from "@stigmer/react-core";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import {
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogShell,
} from "../../internal/DialogShell.js";
import { Select } from "../../internal/form/index.js";
import { metricTallyOf, type VersionCaseResult } from "../../score/quality-view.js";
import { caseTitleOf, resultWordsOf } from "../quality/case-words.js";
import {
  FEEDBACK_METRIC,
  JUDGE_METRIC,
  RUN_HEALTH_METRIC,
} from "../../score/score-view.js";
import { compareAgentSpecs, type CompareWords } from "../agent-spec-diff.js";
import {
  ANSWERS_UNREAD,
  casesWords,
  type ResultContext,
  type VersionResult,
} from "./version-results.js";
import { PartChanges } from "./PartChanges.js";

/** Which half the pop-up shows. */
export type CompareView = "changes" | "results";

/** Props for {@link CompareVersionsDialog}. */
export interface CompareVersionsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The loaded versions, newest first, each with its number. */
  readonly versions: readonly VersionEntry[];
  /** The two versions it opens on, by hash; the two newest when omitted. */
  readonly initial?: readonly [string, string];
  /** The half it opens on. @default "changes" */
  readonly view?: CompareView;
  readonly getSpec: (hash: string) => AgentSpec | null;
  readonly summaryOf: (hash: string) => QualitySummary | undefined;
  readonly resultOf: (hash: string) => VersionResult;
  readonly context: ResultContext;
  readonly words?: CompareWords;
  /** Each case's latest result on the version with this hash; no per-case rows when omitted. */
  readonly casesOf?: (hash: string) => readonly VersionCaseResult[];
}

/** A version's name in a picker and a heading. */
function nameOf(entry: VersionEntry | undefined): string {
  return entry?.number !== undefined
    ? `Version ${entry.number}`
    : (entry?.label ?? "");
}

/** "3 of 4", or "None" when nothing counted. */
function of(passed: number, total: number): string {
  return total > 0 ? `${passed} of ${total}` : "None";
}

export function CompareVersionsDialog({
  open,
  onClose,
  versions,
  initial,
  view = "changes",
  getSpec,
  summaryOf,
  resultOf,
  context,
  words,
  casesOf,
}: CompareVersionsDialogProps) {
  const fallback: [string, string] = [
    versions[0]?.id ?? "",
    versions[1]?.id ?? versions[0]?.id ?? "",
  ];
  const [picked, setPicked] = useState<readonly [string, string]>(
    initial ?? fallback,
  );
  const [shown, setShown] = useState<CompareView>(view);
  const at = (hash: string) => versions.findIndex((entry) => entry.id === hash);
  // From the older to the newer, whichever order they were picked in.
  const [newer, older] =
    at(picked[0]) <= at(picked[1]) ? picked : [picked[1], picked[0]];
  const entryOf = (hash: string) => versions.find((entry) => entry.id === hash);

  const picker = (index: 0 | 1) => (
    <Select
      aria-label={`Version ${index + 1}`}
      value={picked[index]}
      onChange={(event) => {
        const next: [string, string] = [picked[0], picked[1]];
        next[index] = event.target.value;
        setPicked(next);
      }}
      className="stg:min-w-0 stg:flex-1"
    >
      {versions.map((entry) => (
        <option key={entry.id} value={entry.id}>
          {`${nameOf(entry)}${entry.isCurrent ? " (current)" : ""}`}
        </option>
      ))}
    </Select>
  );

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => !next && onClose()}
      width="2xl"
    >
      {/* The buttons stay in view: only the body scrolls when it is taller than the window, as the kit's long pop-ups do. */}
      <div className="stg:flex stg:max-h-[85vh] stg:flex-col">
        <DialogHeader title="Compare two versions" />
        {/* Focusable and named, so a keyboard can scroll it too. */}
        <div
          role="region"
          aria-label="The two versions compared"
          tabIndex={0}
          className="stg:min-h-0 stg:flex-1 stg:overflow-y-auto stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
        >
          <DialogBody>
            <div className="stg:flex stg:gap-2">
              {picker(0)}
              {picker(1)}
            </div>
            <div
              role="group"
              aria-label="Show"
              className="stg:flex stg:gap-1.5"
            >
              {(
                [
                  ["changes", "What changed"],
                  ["results", "How each did"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={shown === key}
                  onClick={() => setShown(key)}
                  className={cn(
                    "stg:rounded-md stg:px-2.5 stg:py-1 stg:text-xs stg:font-medium stg:transition-colors",
                    shown === key
                      ? "stg:bg-primary stg:text-primary-foreground"
                      : "stg:bg-muted stg:text-muted-foreground stg:hover:bg-accent stg:hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {shown === "changes" ? (
              newer === older ? (
                <p className="stg:text-sm stg:text-muted-foreground">
                  Pick two different versions.
                </p>
              ) : (
                <div className="stg:flex stg:flex-col stg:gap-3">
                  <p className="stg:text-sm stg:font-medium stg:text-foreground">
                    {`From ${nameOf(entryOf(older)).toLowerCase()} to ${nameOf(entryOf(newer)).toLowerCase()}`}
                  </p>
                  <PartChanges
                    before={getSpec(older) ?? undefined}
                    after={getSpec(newer) ?? undefined}
                    changes={compareAgentSpecs(
                      getSpec(older) ?? undefined,
                      getSpec(newer) ?? undefined,
                      words,
                    )}
                  />
                </div>
              )
            ) : (
              <Results
                first={entryOf(picked[0])}
                second={entryOf(picked[1])}
                summaryOf={summaryOf}
                resultOf={resultOf}
                context={context}
                {...(casesOf !== undefined ? { casesOf } : {})}
              />
            )}
          </DialogBody>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </div>
    </DialogShell>
  );
}

function Results({
  first,
  second,
  summaryOf,
  resultOf,
  context,
  casesOf,
}: {
  readonly first: VersionEntry | undefined;
  readonly second: VersionEntry | undefined;
  readonly summaryOf: (hash: string) => QualitySummary | undefined;
  readonly resultOf: (hash: string) => VersionResult;
  readonly context: ResultContext;
  readonly casesOf?: (hash: string) => readonly VersionCaseResult[];
}) {
  const counts = (entry: VersionEntry | undefined) => {
    const summary = entry !== undefined ? summaryOf(entry.id) : undefined;
    const health = metricTallyOf(summary, RUN_HEALTH_METRIC);
    const thumbs = metricTallyOf(summary, FEEDBACK_METRIC);
    const judge = metricTallyOf(summary, JUDGE_METRIC);
    const checked = (health?.passed ?? 0) + (health?.failed ?? 0);
    const judged = (judge?.passed ?? 0) + (judge?.failed ?? 0);
    const cases =
      entry !== undefined ? casesWords(resultOf(entry.id), context, false) : "";
    // While the report is out its counts are blank, never "None".
    if (context.answersRead !== undefined) return ["", "", "", "", cases];
    return [
      checked > 0 ? String(checked) : "None",
      of(health?.passed ?? 0, checked),
      `${thumbs?.passed ?? 0} up, ${thumbs?.failed ?? 0} down`,
      of(judge?.passed ?? 0, judged),
      cases,
    ];
  };
  const unread = context.answersRead === "failed";
  const a = counts(first);
  const b = counts(second);
  const rows = [
    "Runs checked",
    "Passed the checks",
    "Thumbs",
    "Passed the judge",
    "Cases",
  ];
  return (
    <div className="stg:flex stg:flex-col stg:gap-3">
      <table className="stg:w-full stg:text-sm">
        <thead>
          <tr>
            <th className="stg:sr-only">What was counted</th>
            <th className="stg:text-left stg:font-medium">{nameOf(first)}</th>
            <th className="stg:text-left stg:font-medium">{nameOf(second)}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((label, index) =>
            (label === "Cases" && a[index] === "" && b[index] === "") ||
            (unread && label !== "Cases") ? null : (
              <tr key={label} className="stg:border-t stg:border-border">
                <th
                  scope="row"
                  className="stg:py-1.5 stg:text-left stg:font-normal stg:text-muted-foreground"
                >
                  {label}
                </th>
                <td className="stg:py-1.5 stg:tabular-nums">{a[index]}</td>
                <td className="stg:py-1.5 stg:tabular-nums">{b[index]}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      {casesOf !== undefined && (
        <CaseRows first={first} second={second} casesOf={casesOf} />
      )}
      <p className="stg:text-xs stg:text-muted-foreground">
        {unread
          ? `${ANSWERS_UNREAD}.`
          : "A few runs can go either way by chance. The counts are here so you can judge."}
      </p>
    </div>
  );
}

/** "Passed 3 of 3", "Failed 2 of 3" (its failed tries), or "Not run" for a case with no result on a version. */
export function caseCellOf(result: VersionCaseResult | undefined): string {
  return result === undefined ? "Not run" : resultWordsOf(result);
}

/** A case's row label: its name in words, with its plugin's slug for a plugin's (its id only when no slug was recorded). */
function caseLabel(result: VersionCaseResult): string {
  const title = caseTitleOf(result.caseName);
  return result.set === "plugin" ? `${title} (${result.pluginSlug || result.plugin})` : title;
}

/** Each case's result on both versions: the agent's own first, a case whose result differs first within each. */
export function compareCaseRowsOf(
  a: readonly VersionCaseResult[],
  b: readonly VersionCaseResult[],
): readonly { readonly key: string; readonly label: string; readonly first: string; readonly second: string; readonly differs: boolean; readonly own: boolean }[] {
  const keyOf = (result: VersionCaseResult) => JSON.stringify([result.set, result.plugin, result.caseName]);
  const byA = new Map(a.map((result) => [keyOf(result), result]));
  const byB = new Map(b.map((result) => [keyOf(result), result]));
  const seen = new Map<string, VersionCaseResult>();
  for (const result of [...b, ...a]) if (!seen.has(keyOf(result))) seen.set(keyOf(result), result);
  return [...seen.entries()]
    .map(([key, result], index) => {
      const before = byA.get(key);
      const after = byB.get(key);
      const first = caseCellOf(before);
      const second = caseCellOf(after);
      const differs = (before === undefined) !== (after === undefined) || before?.passed !== after?.passed;
      return { key, label: caseLabel(result), first, second, differs, own: result.set === "agent", index };
    })
    .sort((x, y) => Number(y.own) - Number(x.own) || Number(y.differs) - Number(x.differs) || x.index - y.index)
    .map(({ index: _index, ...row }) => row);
}

function CaseRows({
  first,
  second,
  casesOf,
}: {
  readonly first: VersionEntry | undefined;
  readonly second: VersionEntry | undefined;
  readonly casesOf: (hash: string) => readonly VersionCaseResult[];
}) {
  const rows = compareCaseRowsOf(
    first !== undefined ? casesOf(first.id) : [],
    second !== undefined ? casesOf(second.id) : [],
  );
  if (rows.length === 0) return null;
  const own = rows.filter((row) => row.own);
  const theirs = rows.filter((row) => !row.own);
  return (
    <>
      {own.length > 0 && <CaseTable caption={"This agent\u2019s cases"} rows={own} first={first} second={second} />}
      {theirs.length > 0 && <CaseTable caption="Came with its plugins" rows={theirs} first={first} second={second} />}
    </>
  );
}

function CaseTable({
  caption,
  rows,
  first,
  second,
}: {
  readonly caption: string;
  readonly rows: ReturnType<typeof compareCaseRowsOf>;
  readonly first: VersionEntry | undefined;
  readonly second: VersionEntry | undefined;
}) {
  return (
    <table className="stg:w-full stg:text-sm">
      <caption className="stg:pb-1 stg:text-left stg:text-xs stg:font-medium stg:text-muted-foreground">
        {caption}
      </caption>
      <thead>
        <tr>
          <th className="stg:sr-only">Case</th>
          <th className="stg:sr-only">{nameOf(first)}</th>
          <th className="stg:sr-only">{nameOf(second)}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className="stg:border-t stg:border-border">
            <th
              scope="row"
              className={cn(
                "stg:break-words stg:py-1.5 stg:pr-3 stg:text-left stg:font-normal",
                row.differs ? "stg:text-foreground" : "stg:text-muted-foreground",
              )}
            >
              {row.label}
            </th>
            <td className={cn("stg:py-1.5", row.first.startsWith("Failed") && "stg:text-status-failed")}>{row.first}</td>
            <td className={cn("stg:py-1.5", row.second.startsWith("Failed") && "stg:text-status-failed")}>{row.second}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
