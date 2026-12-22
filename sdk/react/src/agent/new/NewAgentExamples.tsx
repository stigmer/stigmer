"use client";

// New agent's examples, in the three ways the page draws them: a list with
// what each is for while nothing is written; one line of links once
// something is (picking one replaces what was written, and Undo brings it
// back); and, once one is picked, which example it came from with a way to
// clear it.

import { Fragment, useId } from "react";
import { FileText } from "lucide-react";
import { cardClasses } from "../../internal/surface/Card.js";
import type { ResourceTemplate } from "../../resource-creation/templates/types.js";
import type { AgentWizardData } from "../steps/types.js";

/** An example New agent offers: a template of the agent's data. */
export type AgentExample = ResourceTemplate<AgentWizardData>;

/** Props for {@link NewAgentExamples}. */
export interface NewAgentExamplesProps {
  readonly examples: readonly AgentExample[];
  /** The example the page started from, by its name; `null` before one is picked. */
  readonly picked: string | null;
  /** Something is written (a brief or a name): the list folds to a line. */
  readonly written: boolean;
  readonly onPick: (example: AgentExample) => void;
  readonly onClear: () => void;
}

const LINK =
  "stg:cursor-pointer stg:border-0 stg:bg-transparent stg:p-0 stg:text-inherit stg:underline stg:decoration-border stg:underline-offset-4 stg:hover:decoration-foreground stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring stg:rounded-sm";

/**
 * The examples a new agent can start from, or the one it did.
 *
 * @internal
 */
export function NewAgentExamples({
  examples,
  picked,
  written,
  onPick,
  onClear,
}: NewAgentExamplesProps) {
  const headingId = useId();
  if (picked !== null) {
    return (
      <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
        From the example{" "}
        <strong className="stg:font-medium stg:text-foreground">
          {picked}
        </strong>
        . Change anything.{" "}
        <button type="button" className={LINK} onClick={onClear}>
          Clear it
        </button>
      </p>
    );
  }
  if (examples.length === 0) return null;
  if (written) {
    return (
      <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
        Or start from an example:{" "}
        {examples.map((example, index) => (
          <Fragment key={example.id}>
            {index > 0 && ", "}
            <button
              type="button"
              className={LINK}
              onClick={() => onPick(example)}
            >
              {example.name}
            </button>
          </Fragment>
        ))}
        . It replaces what you wrote, and Undo brings it back.
      </p>
    );
  }
  return (
    <section
      aria-labelledby={headingId}
      className="stg:flex stg:flex-col stg:gap-2"
    >
      <h2
        id={headingId}
        className="stg:m-0 stg:text-sm stg:font-medium stg:text-foreground"
      >
        Or start from an example
      </h2>
      <ul
        className={`${cardClasses({ flush: true })} stg:m-0 stg:list-none stg:divide-y stg:divide-border-muted stg:p-0`}
      >
        {examples.map((example) => (
          <li key={example.id}>
            <button
              type="button"
              onClick={() => onPick(example)}
              className="stg:flex stg:w-full stg:cursor-pointer stg:items-start stg:gap-3 stg:border-0 stg:bg-transparent stg:px-3.5 stg:py-2.5 stg:text-left stg:hover:bg-muted stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
            >
              <FileText
                className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground"
                aria-hidden="true"
              />
              <span className="stg:flex stg:min-w-0 stg:flex-col">
                <span className="stg:text-sm stg:font-medium stg:text-foreground">
                  {example.name}
                </span>
                <span className="stg:text-xs stg:text-muted-foreground">
                  {example.description}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
