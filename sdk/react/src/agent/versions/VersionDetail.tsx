"use client";

// One version, opened: its name, Current and its tag, when it was saved and
// by whom with its code, its note, then the acts (Compare with…, and for an
// editor Tag it and Go back to this version, or Make this version current
// for a newer one); how it did in the last 90 days (its real answers,
// opening Quality, and its cases, opening them); what it changed against
// the version before it, part by part; and See it as it was. Beside the
// list on a wide screen, in its place on a narrow one, with "All versions"
// to go back.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import type { RefObject } from "react";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { VersionEntry } from "@stigmer/react-core";
import { ArrowLeftRight, ChevronLeft, Eye, X } from "lucide-react";
import { Button } from "../../button/Button.js";
import { Tag } from "../../internal/surface/Tag.js";
import {
  compareAgentSpecs,
  deletedParts,
  type CompareWords,
} from "../agent-spec-diff.js";
import type { AnatomyPart } from "../overview/anatomy-words.js";
import { deletedNote } from "./GoBackDialog.js";
import { PartChanges } from "./PartChanges.js";
import {
  answersWords,
  casesWords,
  guestCasesWords,
  VERSION_RESULT_DAYS,
  type ResultContext,
  type VersionResult,
} from "./version-results.js";
import {
  lastSaveWords,
  savedByWords,
  versionName,
  savedOnWords,
  type LastSave,
} from "./version-words.js";

/** Props for {@link VersionDetail}. */
export interface VersionDetailProps {
  readonly version: VersionEntry;
  /** The version before it, when loaded; absent for the first and the oldest loaded. */
  readonly previous: VersionEntry | undefined;
  /** Whether the history goes back further than what is loaded. */
  readonly hasOlder: boolean;
  readonly getSpec: (hash: string) => AgentSpec | null;
  readonly words?: CompareWords;
  readonly result: VersionResult;
  readonly context: ResultContext;
  /** The word for Current: "Current again" after a going back. */
  readonly currentLabel: string;
  /** The agent's last save, shown on the current version after a going back. */
  readonly lastSave?: LastSave;
  /** The viewer may edit the agent: Tag it and Go back are offered. */
  readonly editable: boolean;
  /** The current version is older than this one. */
  readonly newerThanCurrent: boolean;
  /** A narrow screen: the opened version takes the list's place. */
  readonly narrow: boolean;
  readonly onClose: () => void;
  readonly onCompare: () => void;
  readonly onTag: () => void;
  readonly onGoBack: () => void;
  readonly onSeeAsItWas: () => void;
  /** Opens Quality's answers on this version; the count is plain words without it. */
  readonly onOpenAnswers?: (hash: string) => void;
  /** Opens this version's cases; the count is plain words without it. */
  readonly onOpenCases?: (hash: string) => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
}

function LinkWords({
  words,
  onClick,
}: {
  readonly words: string;
  readonly onClick?: () => void;
}) {
  if (onClick === undefined) return <span>{words}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      className="stg:text-left stg:font-medium stg:text-foreground stg:underline stg:underline-offset-2"
    >
      {words}
    </button>
  );
}

export function VersionDetail({
  version,
  previous,
  hasOlder,
  getSpec,
  words,
  result,
  context,
  currentLabel,
  lastSave,
  editable,
  newerThanCurrent,
  narrow,
  onClose,
  onCompare,
  onTag,
  onGoBack,
  onSeeAsItWas,
  onOpenAnswers,
  onOpenCases,
  headingRef,
}: VersionDetailProps) {
  const first = version.number === 1 || (previous === undefined && !hasOlder);
  const oldestLoaded = previous === undefined && !first;
  const spec = getSpec(version.id) ?? undefined;
  const before =
    previous !== undefined ? (getSpec(previous.id) ?? undefined) : undefined;
  const notes: Partial<Record<AnatomyPart, string>> = {};
  for (const { part, count } of deletedParts(spec))
    notes[part] = deletedNote(part, count);
  const noteNodes = Object.fromEntries(
    Object.entries(notes).map(([part, note]) => [
      part,
      <p key={part} className="stg:text-xs stg:text-muted-foreground">
        {note}
      </p>,
    ]),
  );
  const answers = answersWords(result, context);
  const cases =
    context.guestOrg !== undefined
      ? guestCasesWords(context)
      : casesWords(result, context, false);
  const name = versionName(version);

  return (
    <div className="stg:flex stg:flex-col stg:gap-4" data-version={version.id}>
      {narrow && (
        <button
          type="button"
          onClick={onClose}
          className="stg:inline-flex stg:items-center stg:gap-1 stg:self-start stg:text-sm stg:font-medium stg:text-foreground"
        >
          <ChevronLeft className="stg:size-4" aria-hidden="true" />
          All versions
        </button>
      )}
      <div className="stg:flex stg:items-start stg:gap-2">
        <div className="stg:min-w-0 stg:grow">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="stg:text-base stg:font-semibold stg:outline-none"
          >
            {name}
            {version.isCurrent === true && (
              <Tag className="stg:ml-2 stg:align-middle">{currentLabel}</Tag>
            )}
            {version.tag !== undefined && (
              <Tag mono className="stg:ml-2 stg:align-middle">
                {version.tag}
              </Tag>
            )}
          </h3>
          <p className="stg:text-xs stg:text-muted-foreground">
            {`Saved ${savedOnWords(version.timestamp)} by ${savedByWords(version, undefined)} · `}
            <span className="stg:font-mono">{version.id.slice(0, 12)}</span>
          </p>
        </div>
        {!narrow && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="stg:rounded-md stg:p-1 stg:text-muted-foreground stg:hover:bg-accent stg:hover:text-foreground"
          >
            <X className="stg:size-4" aria-hidden="true" />
          </button>
        )}
      </div>
      {version.sublabel !== undefined && (
        <p className="stg:text-sm stg:whitespace-pre-wrap">
          {version.sublabel}
        </p>
      )}
      {version.isCurrent === true && lastSave !== undefined && (
        <p className="stg:text-xs stg:text-muted-foreground">{`The agent was last saved ${lastSaveWords(lastSave)}.`}</p>
      )}
      <div className="stg:flex stg:flex-wrap stg:gap-2">
        <Button
          variant="outline"
          size="sm"
          icon={<ArrowLeftRight aria-hidden="true" />}
          onClick={onCompare}
        >
          Compare with…
        </Button>
        {editable && (
          <Button variant="outline" size="sm" onClick={onTag}>
            Tag it
          </Button>
        )}
        {editable && version.isCurrent !== true && (
          <Button size="sm" onClick={onGoBack}>
            {newerThanCurrent
              ? "Make this version current"
              : "Go back to this version"}
          </Button>
        )}
      </div>
      <section className="stg:flex stg:flex-col stg:gap-2">
        <p className="stg:text-xs stg:font-medium stg:text-muted-foreground">
          {`How it did${context.guestOrg !== undefined ? ` in ${context.guestOrg}` : ""}, the last ${VERSION_RESULT_DAYS} days`}
        </p>
        <dl className="stg:grid stg:grid-cols-[auto_1fr] stg:gap-x-4 stg:gap-y-1 stg:text-sm">
          <dt className="stg:text-xs stg:leading-5 stg:text-muted-foreground">
            Real answers
          </dt>
          <dd className={result.answers > 0 ? "" : "stg:text-muted-foreground"}>
            <LinkWords
              words={answers}
              onClick={
                result.answers > 0 && onOpenAnswers !== undefined
                  ? () => onOpenAnswers(version.id)
                  : undefined
              }
            />
          </dd>
          <dt className="stg:text-xs stg:leading-5 stg:text-muted-foreground">
            Cases
          </dt>
          <dd
            className={
              result.cases !== undefined && context.guestOrg === undefined
                ? ""
                : "stg:text-muted-foreground"
            }
          >
            <LinkWords
              words={cases}
              onClick={
                result.cases !== undefined &&
                context.guestOrg === undefined &&
                onOpenCases !== undefined
                  ? () => onOpenCases(version.id)
                  : undefined
              }
            />
          </dd>
        </dl>
      </section>
      <section className="stg:flex stg:flex-col stg:gap-2">
        <p className="stg:text-xs stg:font-medium stg:text-muted-foreground">
          {first
            ? "Its first version"
            : oldestLoaded
              ? "What it changed"
              : `What it changed, against ${versionName(previous).toLowerCase()}`}
        </p>
        {first ? (
          <p className="stg:text-sm stg:text-muted-foreground">
            Nothing came before it.
          </p>
        ) : oldestLoaded ? (
          <p className="stg:text-sm stg:text-muted-foreground">
            Load more to see what it changed: the version before it is on the
            next page.
          </p>
        ) : (
          <PartChanges
            before={before}
            after={spec}
            changes={compareAgentSpecs(before, spec, words)}
            notes={noteNodes}
          />
        )}
      </section>
      <div>
        <Button
          variant="outline"
          size="sm"
          icon={<Eye aria-hidden="true" />}
          onClick={onSeeAsItWas}
        >
          See it as it was
        </Button>
      </div>
    </div>
  );
}
