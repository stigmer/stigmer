"use client";

// New agent's list of what an agent starts with: each part of an agent (the
// agent page's anatomy), what it holds when made, and what is added on its
// page later. Whatever a template or an embedder's initial data brings (a
// rule on tools, plugins, skills, MCP servers, variables) is listed in its
// part, so nothing arrives unseen.

import { useId, type ReactNode } from "react";
import type { ResourceRef } from "@stigmer/client";
import { cardClasses } from "../../internal/surface/Card.js";
import type { AgentWizardData } from "../steps/types.js";
import { toolInWords } from "./new-agent-words.js";

/** Props for {@link WhatItStartsWith}. */
export interface WhatItStartsWithProps {
  /** The new agent as the page holds it. */
  readonly data: AgentWizardData;
  /** Its rule on tools came from an example picked on the page (else from the page's initial data). */
  readonly fromExample: boolean;
}

const COUNT_WORDS = [
  "no",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];

function refsInWords(refs: readonly ResourceRef[]): string {
  return refs
    .map((ref) => ref.slug ?? ref.id ?? "")
    .filter((name) => name !== "")
    .join(", ");
}

/**
 * The parts a new agent starts with, each with what it holds and what is
 * added later on the agent's page.
 *
 * @internal
 */
export function WhatItStartsWith({ data, fromExample }: WhatItStartsWithProps) {
  const ruledOut = data.disallowedTools;
  const ruleSource = fromExample
    ? "the example rules out"
    : "it starts without";
  const envKeys = data.env
    .map((entry) => entry.key)
    .filter((key) => key !== "");
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className={cardClasses({ flush: true })}
    >
      <div className="stg:flex stg:flex-col stg:gap-1 stg:px-4 stg:py-3">
        <h2
          id={headingId}
          className="stg:m-0 stg:text-sm stg:font-semibold stg:text-foreground"
        >
          What it starts with
        </h2>
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          Its page opens once you create it. You add the rest there.
        </p>
      </div>
      <dl className="stg:m-0 stg:divide-y stg:divide-border-muted stg:border-t stg:border-border-muted">
        <Part name="What it's told" holds={["What you write here."]} />
        <Part
          name="What it knows"
          holds={
            data.skillRefs.length > 0
              ? [`Skills: ${refsInWords(data.skillRefs)}.`]
              : ["Nothing extra yet."]
          }
          later="skills"
        />
        <Part
          name="What it can use"
          holds={[
            ruledOut.length === 0
              ? "Every tool it has, such as files and the web."
              : `Every tool it has, except ${COUNT_WORDS[ruledOut.length] ?? ruledOut.length} ${ruleSource}.`,
            ...(ruledOut.length > 0
              ? [
                  <strong
                    key="never"
                    className="stg:font-medium stg:text-foreground"
                  >{`Never: ${ruledOut.map(toolInWords).join(", ")}.`}</strong>,
                ]
              : []),
            ...(data.plugins.length > 0
              ? [`Plugins: ${refsInWords(data.plugins)}.`]
              : []),
            ...(data.mcpServers.length > 0
              ? [
                  `MCP servers: ${data.mcpServers.map((server) => server.name).join(", ")}.`,
                ]
              : []),
          ]}
          later="MCP servers, plugins, subagents, and which tools it may use"
        />
        <Part
          name="Where it works"
          holds={[
            "No computer, so it runs no commands. Each conversation picks its model.",
          ]}
          later="a computer, an environment, its usual model"
        />
        <Part
          name="What it needs from you"
          holds={
            envKeys.length > 0
              ? [`Variables: ${envKeys.join(", ")}.`]
              : ["Nothing."]
          }
          later="variables and secrets"
        />
        <Part
          name="What watches it work"
          holds={["No rules yet."]}
          later="rules"
        />
      </dl>
    </section>
  );
}

function Part({
  name,
  holds,
  later,
}: {
  readonly name: string;
  readonly holds: readonly ReactNode[];
  readonly later?: string;
}) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-0.5 stg:px-4 stg:py-2.5 stg:text-xs">
      <dt className="stg:font-medium stg:text-foreground">{name}</dt>
      {holds.map((line, index) => (
        <dd key={index} className="stg:m-0 stg:text-muted-foreground">
          {line}
        </dd>
      ))}
      {later !== undefined && (
        <dd className="stg:m-0 stg:text-foreground">Add later: {later}.</dd>
      )}
    </div>
  );
}
