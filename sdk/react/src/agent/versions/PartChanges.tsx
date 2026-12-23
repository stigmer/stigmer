"use client";

// What changed between two versions, drawn part by part under the
// overview's group names: the instructions as lines (each change with the
// line around it, the first 14 shown, then "Show all"), every other part as
// rows marked Added, Removed or Changed, and the parts that didn't change
// named in one line. A part can carry a note under its rows (Go back's
// refusals, a part deleted since). An opened version, Compare two versions
// and Go back all draw it from `compareAgentSpecs`.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useState, type ReactNode } from "react";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { cn } from "@stigmer/design-tokens";
import {
  instructionsDiff,
  unchangedParts,
  type ChangeMark,
  type PartChange,
} from "../agent-spec-diff.js";
import {
  ANATOMY_GROUPS,
  PART_LABELS,
  plural,
  type AnatomyPart,
} from "../overview/anatomy-words.js";

/** How many changed lines of the instructions show before "Show all". */
const LINES_SHOWN = 14;

const MARK_WORDS: Readonly<Record<ChangeMark, string>> = {
  add: "Added",
  del: "Removed",
  chg: "Changed",
};

/** Props for {@link PartChanges}. */
export interface PartChangesProps {
  readonly before: AgentSpec | undefined;
  readonly after: AgentSpec | undefined;
  readonly changes: readonly PartChange[];
  /** A note under a part's rows; a part with a note and no change is drawn for its note. */
  readonly notes?: Partial<Record<AnatomyPart, ReactNode>>;
}

/** The parts that changed, group by group, then the ones that didn't. */
export function PartChanges({
  before,
  after,
  changes,
  notes = {},
}: PartChangesProps) {
  const noted = (Object.keys(notes) as AnatomyPart[]).filter(
    (part) =>
      notes[part] !== undefined &&
      !changes.some((change) => change.part === part),
  );
  if (changes.length === 0 && noted.length === 0) {
    return (
      <p className="stg:text-sm stg:text-muted-foreground">
        Nothing in its definition changed.
      </p>
    );
  }
  const unchanged = unchangedParts(changes);
  return (
    <div className="stg:flex stg:flex-col stg:gap-3">
      {ANATOMY_GROUPS.map((group) => {
        const inGroup = changes.filter((change) =>
          group.parts.includes(change.part),
        );
        if (inGroup.length === 0) return null;
        return (
          <div key={group.id} className="stg:flex stg:flex-col stg:gap-2">
            <p className="stg:text-xs stg:font-medium stg:text-muted-foreground">
              {group.name}
            </p>
            {inGroup.map((change) => (
              <ChangedPart
                key={change.part}
                change={change}
                before={before}
                after={after}
                note={notes[change.part]}
              />
            ))}
          </div>
        );
      })}
      {unchanged.length > 0 && (
        <p className="stg:text-xs stg:text-muted-foreground">{`Unchanged: ${unchanged.join(", ")}.`}</p>
      )}
      {noted.map((part) => (
        <div key={part} className="stg:flex stg:flex-col stg:gap-1">
          <p className="stg:text-sm stg:font-medium stg:text-foreground">
            {PART_LABELS[part]}
          </p>
          {notes[part]}
        </div>
      ))}
    </div>
  );
}

function ChangedPart({
  change,
  before,
  after,
  note,
}: {
  readonly change: PartChange;
  readonly before: AgentSpec | undefined;
  readonly after: AgentSpec | undefined;
  readonly note: ReactNode;
}) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-1" data-part={change.part}>
      <p className="stg:text-sm stg:font-medium stg:text-foreground">
        {PART_LABELS[change.part]}
      </p>
      <div className="stg:flex stg:flex-col stg:gap-1 stg:border-l stg:border-border stg:pl-3">
        {change.part === "instructions" ? (
          <>
            <p className="stg:text-xs stg:text-muted-foreground">
              {change.short.replace(/^Instructions: /, "")}
            </p>
            <InstructionLines before={before} after={after} />
          </>
        ) : (
          change.lines.map((line, index) => (
            <p key={index} className="stg:flex stg:gap-2 stg:text-sm">
              <span className="stg:w-16 stg:shrink-0 stg:pt-0.5 stg:text-xs stg:text-muted-foreground">
                {MARK_WORDS[line.mark]}
              </span>
              <span className="stg:min-w-0 stg:grow stg:break-words">
                <span
                  className={
                    line.mark === "del"
                      ? "stg:text-muted-foreground"
                      : "stg:text-foreground"
                  }
                >
                  {line.text}
                </span>
                {/* A space, not only a margin, so the name and its detail read as two words. */}
                {line.detail !== undefined && " "}
                {line.detail !== undefined && (
                  <span
                    className={cn(
                      "stg:ml-0.5 stg:text-xs stg:text-muted-foreground",
                      line.code && "stg:font-mono stg:break-all",
                    )}
                  >
                    {line.detail}
                  </span>
                )}
              </span>
            </p>
          ))
        )}
        {note}
      </div>
    </div>
  );
}

/** The instructions' changed lines with the line around each, the first 14, then "Show all". */
function InstructionLines({
  before,
  after,
}: {
  readonly before: AgentSpec | undefined;
  readonly after: AgentSpec | undefined;
}) {
  const [all, setAll] = useState(false);
  const hunks = instructionsDiff(before, after, 1);
  const rows: {
    readonly kind: "added" | "removed" | "context" | "gap";
    readonly text: string;
  }[] = [];
  hunks.forEach((hunk, index) => {
    if (index > 0) rows.push({ kind: "gap", text: "⋯" });
    for (const line of hunk.lines)
      rows.push({ kind: line.type, text: line.content });
  });
  const changed = rows.filter(
    (row) => row.kind === "added" || row.kind === "removed",
  ).length;
  let shownChanged = 0;
  const shown = all
    ? rows
    : rows.filter((row) => {
        if (row.kind !== "added" && row.kind !== "removed")
          return shownChanged < LINES_SHOWN;
        shownChanged += 1;
        return shownChanged <= LINES_SHOWN;
      });
  const hidden = changed - Math.min(changed, LINES_SHOWN);
  return (
    <div className="stg:overflow-hidden stg:rounded-md stg:border stg:border-border stg:py-2 stg:font-mono stg:text-xs">
      {shown.map((row, index) => (
        <div
          key={index}
          className={cn(
            "stg:flex stg:gap-2 stg:px-3 stg:py-0.5",
            row.kind === "added" && "stg:bg-diff-added-bg",
            row.kind === "removed" && "stg:bg-diff-removed-bg",
            (row.kind === "context" || row.kind === "gap") &&
              "stg:text-muted-foreground",
          )}
        >
          <span
            aria-hidden="true"
            className="stg:w-3 stg:shrink-0 stg:select-none"
          >
            {row.kind === "added" ? "+" : row.kind === "removed" ? "−" : ""}
          </span>
          <span className="stg:min-w-0 stg:whitespace-pre-wrap stg:break-words">
            {row.kind === "added" ? (
              <span className="stg:sr-only">Added: </span>
            ) : null}
            {row.kind === "removed" ? (
              <span className="stg:sr-only">Removed: </span>
            ) : null}
            {row.text === "" ? " " : row.text}
          </span>
        </div>
      ))}
      {!all && hidden > 0 && (
        <p className="stg:px-3 stg:pt-1 stg:font-sans stg:text-xs stg:text-muted-foreground">
          {`And ${plural(hidden, "more changed line")}. `}
          <button
            type="button"
            onClick={() => setAll(true)}
            className="stg:font-medium stg:text-foreground stg:underline stg:underline-offset-2"
          >
            Show all
          </button>
        </p>
      )}
    </div>
  );
}
