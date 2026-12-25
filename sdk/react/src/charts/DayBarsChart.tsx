"use client";

/**
 * Day by day, as bars: one column per UTC day in the window, the day's
 * failures stacked over its passes, for every version, drawn inline with
 * no charting dependency. An agent's Quality draws it under each way of
 * checking ("Runs checked, each day", "Thumbs, each day", "Runs the judge
 * read, each day").
 *
 * Its caption names the tallest day's count ("Every version. The tallest
 * day has 4."), the axis the first and last days, the key what each mark
 * is (a failure in the text colour, a pass muted, a new version as a
 * dashed line, named when there are fewer than five), and a sentence the
 * days with a failure, the last twelve ("and 3 earlier"), or that no day
 * had one. Monochrome on purpose: the failure is the darker mark, never a
 * hue. Each column shows its day and counts in the kit's tooltip on hover;
 * the plot is one image to a screen reader, named in a sentence, and the
 * sentence of failing days is the reading, so the columns are not tab
 * stops. Days are the report's, as YYYY-MM-DD.
 * Pinned by `__tests__/DayBarsChart.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API until a second reader needs it.
 */

import { cn } from "@stigmer/design-tokens";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";

/** One day's counts. */
export interface DayCount {
  /** The day, as YYYY-MM-DD. */
  readonly date: string;
  readonly passed: number;
  readonly failed: number;
}

/** A day a new version was first seen, and its name ("version 4"). */
export interface DayMark {
  readonly date: string;
  readonly name: string;
}

/** Props for {@link DayBarsChart}. */
export interface DayBarsChartProps {
  /** What is counted, as the caption's lead: "Runs checked". */
  readonly label: string;
  /** A pass and a failure in words: "passed every check", "failed a check". */
  readonly passedWords: string;
  readonly failedWords: string;
  /** What the failing days' sentence counts: "a failure", "a thumbs down". */
  readonly failureWords: string;
  /** Every day of the window, oldest first. */
  readonly days: readonly DayCount[];
  /** The days new versions were first seen. */
  readonly marks?: readonly DayMark[];
}

/** The most failing days the sentence names before "and N earlier". */
const NAMED_DAYS = 12;
/** Fewer new versions than this are named in the key. */
const NAMED_MARKS = 5;
/** The plot's height in pixels, with room above the tallest bar. */
const PLOT_PX = 84;
const BAR_PX = 78;

/** "Days with a failure: 2026-07-16 (1 of 2), …, and 3 earlier." or "No day had a failure." */
export function failingDaysSentenceOf(days: readonly DayCount[], failureWords: string): string {
  const failing = days.filter((day) => day.failed > 0);
  if (failing.length === 0) return `No day had ${failureWords}.`;
  const named = failing.slice(-NAMED_DAYS).map((day) => `${day.date} (${day.failed} of ${day.passed + day.failed})`);
  const earlier = failing.length - NAMED_DAYS;
  return `Days with ${failureWords}: ${named.join(", ")}${earlier > 0 ? `, and ${earlier} earlier` : ""}.`;
}

/** The key's new-version entry: "New version", or the versions by name and day when fewer than five. */
export function marksWordsOf(marks: readonly DayMark[]): string {
  if (marks.length === 0 || marks.length >= NAMED_MARKS) return "New version";
  return `New version: ${marks.map((mark) => `${mark.name}, ${mark.date}`).join("; ")}`;
}

/** Day by day, as bars (the module header). */
export function DayBarsChart({ label, passedWords, failedWords, failureWords, days, marks = [] }: DayBarsChartProps) {
  const tallest = Math.max(0, ...days.map((day) => day.passed + day.failed));
  const unit = BAR_PX / Math.max(1, tallest);
  const marked = new Map(marks.map((mark) => [mark.date, mark]));
  const first = days[0]?.date ?? "";
  const last = days.at(-1)?.date ?? "";
  const passedTotal = days.reduce((sum, day) => sum + day.passed, 0);
  const failedTotal = days.reduce((sum, day) => sum + day.failed, 0);
  const cap = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <p className="stg:m-0 stg:text-sm">
        <span className="stg:font-medium">{label}, each day</span>{" "}
        <span className="stg:text-muted-foreground">Every version. The tallest day has {tallest}.</span>
      </p>
      <div
        role="img"
        aria-label={`${label} each day from ${first} to ${last}: ${passedTotal} ${passedWords}, ${failedTotal} ${failedWords}`}
        className="stg:relative stg:flex stg:items-end stg:gap-0.5 stg:border-b stg:border-muted-foreground"
        style={{ height: PLOT_PX }}
      >
        {days.map((day) => {
          const mark = marked.get(day.date);
          const total = day.passed + day.failed;
          return (
            <Tooltip key={day.date}>
              <TooltipTrigger
                render={
                  <span
                    data-day={day.date}
                    className="stg:relative stg:flex stg:h-full stg:min-w-0 stg:flex-1 stg:flex-col stg:justify-end stg:gap-0.5 stg:hover:bg-accent"
                  />
                }
              >
                {mark !== undefined && (
                  <span aria-hidden className="stg:absolute stg:inset-y-0 stg:-left-px stg:border-l stg:border-dashed stg:border-muted-foreground" />
                )}
                {day.failed > 0 && (
                  <span
                    aria-hidden
                    className="stg:mx-auto stg:block stg:w-full stg:max-w-[18px] stg:rounded-t-sm stg:bg-foreground"
                    style={{ height: Math.max(2, day.failed * unit) }}
                  />
                )}
                {day.passed > 0 && (
                  <span
                    aria-hidden
                    className="stg:mx-auto stg:block stg:w-full stg:max-w-[18px] stg:rounded-t-sm stg:bg-muted-foreground stg:opacity-55"
                    style={{ height: Math.max(2, day.passed * unit) }}
                  />
                )}
              </TooltipTrigger>
              <TooltipContent side="top" className="stg:text-xs">
                {day.date}: {total > 0 ? `${day.passed} ${passedWords}, ${day.failed} ${failedWords}` : "none"}
                {mark !== undefined ? `. New version: ${mark.name}` : ""}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      <div className="stg:flex stg:justify-between stg:text-xs stg:text-muted-foreground">
        <span>{first}</span>
        <span>{last}</span>
      </div>
      <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-4 stg:gap-y-1 stg:text-xs stg:text-muted-foreground">
        <span className="stg:inline-flex stg:items-center stg:gap-1.5">
          <span aria-hidden className="stg:size-2.5 stg:rounded-sm stg:bg-foreground" />
          {cap(failedWords)}
        </span>
        <span className="stg:inline-flex stg:items-center stg:gap-1.5">
          <span aria-hidden className="stg:size-2.5 stg:rounded-sm stg:bg-muted-foreground stg:opacity-55" />
          {cap(passedWords)}
        </span>
        {marks.length > 0 && (
          <span className="stg:inline-flex stg:items-center stg:gap-1.5">
            <span aria-hidden className="stg:h-3 stg:border-l stg:border-dashed stg:border-muted-foreground" />
            {marksWordsOf(marks)}
          </span>
        )}
      </div>
      <p className={cn("stg:m-0 stg:text-xs stg:text-muted-foreground")}>{failingDaysSentenceOf(days, failureWords)}</p>
    </div>
  );
}
