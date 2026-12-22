"use client";

// The journey's strip at the top of an agent's Overview, for the owner of
// an agent the journey made: what making it theirs means, the one run that
// shows a change made on this visit, a run on a file of their own, and the
// step after. Its two changes (the instructions and the ready-made skill)
// are made in their own parts below it, so the strip only points to them.
// The links into "Make it yours" land here (`agent-tabs.ts`).

import type { ResourceRef } from "@stigmer/client";
import { EXAMPLES, type Example } from "@stigmer/examples";
import { FileUp } from "lucide-react";
import { LinkButton } from "../../button/LinkButton.js";
import type { MakeItYoursLinks } from "../../journey/MakeItYoursTab.js";
import { anchorLink } from "../../journey/links.js";
import type { JourneyChange } from "./AgentAnatomy.js";

/** The strip's scroll target: where `?tab=make-it-yours` lands. */
export const MAKE_IT_YOURS_SCROLL_TARGET = "agent-make-it-yours";

/** The example whose agent this is, or undefined for one described in the person's own words. */
function exampleOf(slug: string): Example | undefined {
  return EXAMPLES.find((example) => example.agent.slug === slug);
}

/** Props for {@link MakeItYoursStrip}. */
export interface MakeItYoursStripProps {
  readonly agent: ResourceRef;
  readonly links: MakeItYoursLinks;
  /** The change made on this visit, which earns the run that shows it. */
  readonly change: JourneyChange;
}

/** The journey's acts, above the agent's groups. */
export function MakeItYoursStrip({
  agent,
  links,
  change,
}: MakeItYoursStripProps) {
  const example = exampleOf(agent.slug);
  const render = links.renderLink ?? anchorLink;
  const rerun = example
    ? {
        href: links.launch({ agent, example: example.id, mode: "sample" }),
        words: "Run it on the sample",
      }
    : {
        href: links.launch({ agent, example: undefined, mode: "own" }),
        words: "Run it on your file",
      };
  return (
    <section
      aria-label="Make it yours"
      data-scroll-target={MAKE_IT_YOURS_SCROLL_TARGET}
      className="stg:flex stg:flex-col stg:gap-3 stg:rounded-xl stg:border stg:border-foreground stg:bg-card stg:p-4"
    >
      <div className="stg:flex stg:flex-col stg:gap-0.5">
        <p className="stg:m-0 stg:text-sm stg:font-semibold stg:text-foreground">
          Make it yours
        </p>
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          Change what it does in Instructions and give it a skill in Skills,
          below. Then try it on a file of your own.
        </p>
      </div>
      {change !== null && (
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-2">
          <span
            role="status"
            className="stg:min-w-[12rem] stg:flex-1 stg:text-sm stg:font-medium stg:text-foreground"
          >
            Your change is saved as a new version.
          </span>
          <LinkButton
            href={rerun.href}
            variant="outline"
            size="xs"
            renderLink={render}
          >
            {rerun.words}
          </LinkButton>
        </div>
      )}
      <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-2">
        <span className="stg:min-w-[12rem] stg:flex-1 stg:text-sm">
          <span className="stg:font-medium stg:text-foreground">
            Try your own file.
          </span>{" "}
          <span className="stg:text-muted-foreground">
            It runs the same instructions; your file stays in this organization.
          </span>
        </span>
        <LinkButton
          href={links.launch({ agent, example: example?.id, mode: "own" })}
          variant="outline"
          size="xs"
          icon={<FileUp className="stg:size-3.5" />}
          renderLink={render}
        >
          Choose a file
        </LinkButton>
      </div>
      {links.putInApp && (
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-2">
          <span className="stg:min-w-[12rem] stg:flex-1 stg:text-sm stg:text-muted-foreground">
            When it does the job your way, put it where your users are.
          </span>
          <LinkButton
            href={links.putInApp(agent)}
            variant="outline"
            size="xs"
            renderLink={render}
          >
            Put it in your app
          </LinkButton>
        </div>
      )}
    </section>
  );
}
