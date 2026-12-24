"use client";

// The agent page's "Make it yours" tab: three short acts that turn the agent
// the journey made into the person's own, and one line to the next step.
//
// 1. Change what it does: the instructions in the same click-to-edit field
//    the Overview uses, saved through the page's own save (one copy of the
//    agent, one etag, so Overview shows the change at once). A save is a new
//    version. Every save is kept under Versions; nothing here promises a way
//    back.
// 2. Try your own file: the launcher, on this agent, with the message for a
//    file of their own written and the composer's attach invited.
// 3. Give it a skill: "Spreadsheet export", from `@stigmer/examples`. An
//    organization that has a skill of that name keeps it as it is (pushing
//    over it would make a new version of their skill); one that has none
//    gets it made from the shipped SKILL.md, by a person the server lets
//    make skills (`can_create_skill`, asked fail closed); anyone else is told
//    an admin adds skills, with no button. Then the reference is added to
//    the agent through the page's save.
//
// A change made on this visit (instructions saved, or the skill turned on)
// earns one row under the cards: what the last change did, and the one run
// that shows it, on the sample (on their own file, for an agent described in
// their own words, which has none). Two changes still make one row, about
// the later one; a later visit with nothing changed shows none.
//
// The page draws the tab only for a host that opts in, a journey agent and
// a person who may edit it (`AgentDetailView`'s `makeItYours`).

import { useCallback, useState, type ReactNode } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { AgentInput, ResourceRef } from "@stigmer/client";
import { EXAMPLES, type Example } from "@stigmer/examples";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../button/Button.js";
import { LinkButton } from "../button/LinkButton.js";
import { InlineEditTextarea } from "../inline-edit/InlineEditTextarea.js";
import { serverSentence } from "../internal/server-words.js";
import { OFFERED_SKILL, useOfferedSkill } from "./useOfferedSkill.js";
import { cardClasses } from "../internal/surface/Card.js";
import type { LaunchMode } from "../session/launch.js";
import { anchorLink, type RenderJourneyLink } from "./links.js";

export { OFFERED_SKILL_ID } from "./useOfferedSkill.js";

/** Where the tab's acts lead, in the host's routing. */
export interface MakeItYoursLinks {
  /**
   * The launcher on `agent`: on its example's sample, or on a file of the
   * person's own (`mode`). The console builds
   * `/?agent=<org>/<slug>&example=<id>&with=<mode>`, which its launcher
   * reads with `useLinkedLaunch`.
   */
  readonly launch: (input: { readonly agent: ResourceRef; readonly example: string | undefined; readonly mode: LaunchMode }) => string;
  /** Where the agent is put in its builder's own app (its Where it runs → In your app); the tab's last line links there. */
  readonly putInApp?: (agent: ResourceRef) => string;
  /** Draws each link; a plain anchor otherwise. */
  readonly renderLink?: RenderJourneyLink;
}

/** Props for {@link MakeItYoursTab}. */
export interface MakeItYoursTabProps {
  /** The agent, as the page holds it. */
  readonly agent: Agent;
  readonly links: MakeItYoursLinks;
  /** The page's own field save, so a save here shows on Overview at once. */
  readonly saveField: <K extends keyof AgentInput>(field: K, value: AgentInput[K]) => Promise<boolean>;
  readonly isSaving: boolean;
  /** The page's last failed save, attributed to its field. */
  readonly saveError: { readonly field: string; readonly message: string } | null;
  /** Opens the Versions tab. */
  readonly onOpenVersions: () => void;
}

// Every act in the cards is an outlined Button or LinkButton: beside the
// page's header's Start session, the one filled action is the run a change
// leads to, in the row under them.

/** The example whose agent this is, or undefined for an agent described in the person's own words. */
function exampleOf(slug: string): Example | undefined {
  return EXAMPLES.find((example) => example.agent.slug === slug);
}

/** What was changed last on this visit, for the run row under the cards. */
type LastChange = "instructions" | "skill";

/** The "Make it yours" tab's body: three acts on the agent, and the next step. */
export function MakeItYoursTab({ agent, links, saveField, isSaving, saveError, onOpenVersions }: MakeItYoursTabProps) {
  const slug = agent.metadata?.slug ?? "";
  const ref: ResourceRef = { org: agent.metadata?.org ?? "", slug };
  const example = exampleOf(slug);
  const render = links.renderLink ?? anchorLink;
  const [lastChange, setLastChange] = useState<LastChange | null>(null);

  const saveInstructions = useCallback(
    async (value: string) => {
      const ok = await saveField("instructions", value || undefined);
      if (ok) setLastChange("instructions");
      return ok;
    },
    [saveField],
  );
  const skillAdded = useCallback(() => setLastChange("skill"), []);

  const rerun = example
    ? { href: links.launch({ agent: ref, example: example.id, mode: "sample" }), words: "Run it on the sample" }
    : { href: links.launch({ agent: ref, example: undefined, mode: "own" }), words: "Run it on your file" };

  return (
    <div className="stg:flex stg:flex-col stg:gap-4">
      <div className="stg:grid stg:gap-4 stg:md:grid-cols-3">
        <Card title="Change what it does" className="stg:md:col-span-3">
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
            Its instructions are plain words. Change a threshold, the shape of what it hands back, or what it should never do.
          </p>
          <InlineEditTextarea
            value={agent.spec?.instructions ?? ""}
            onSave={saveInstructions}
            isSaving={isSaving}
            error={saveError?.field === "instructions" ? saveError.message : undefined}
            placeholder="Add instructions for the agent"
            minRows={6}
            collapsedHeight="stg:max-h-80"
          />
          <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-3">
            <span className="stg:text-xs stg:text-muted-foreground">
              Every save is kept under{" "}
              <button type="button" onClick={onOpenVersions} className="stg:p-0 stg:text-xs stg:text-foreground stg:underline stg:underline-offset-2">
                Versions
              </button>
              .
            </span>
          </div>
        </Card>
        <Card title="Try your own file" className="stg:md:col-span-3 stg:lg:col-span-1">
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
            Run it on a real file from your product, not the sample. It runs the same instructions; your file stays in this organization.
          </p>
          <div className="stg:mt-auto">
            <LinkButton href={links.launch({ agent: ref, example: example?.id, mode: "own" })} variant="outline" size="xs" renderLink={render}>
              Choose a file
            </LinkButton>
          </div>
        </Card>
        <SkillCard agent={agent} saveField={saveField} isSaving={isSaving} saveError={saveError} onAdded={skillAdded} />
      </div>
      {lastChange !== null && (
        <div className={cn(cardClasses(), "stg:flex stg:flex-wrap stg:items-center stg:gap-3")}>
          <span role="status" className="stg:min-w-[12rem] stg:flex-1 stg:text-sm stg:font-medium stg:text-foreground">
            {lastChange === "instructions"
              ? "Saved as a new version."
              : `${OFFERED_SKILL?.name ?? "The skill"} is on. From now on every run also hands back a .csv beside the report.`}
          </span>
          <LinkButton href={rerun.href} size="xs" renderLink={render}>
            {rerun.words}
          </LinkButton>
        </div>
      )}
      {links.putInApp && (
        <div className={cn(cardClasses(), "stg:flex stg:flex-wrap stg:items-center stg:gap-3")}>
          <span className="stg:min-w-[12rem] stg:flex-1 stg:text-sm stg:text-muted-foreground">
            When it does the job your way, put it where your users are.
          </span>
          <LinkButton href={links.putInApp(ref)} variant="outline" size="xs" renderLink={render}>
            Put it in your app
          </LinkButton>
        </div>
      )}
    </div>
  );
}

function Card({ title, className, children }: { readonly title: string; readonly className?: string; readonly children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className={cn(cardClasses(), "stg:flex stg:flex-col stg:gap-3", className)}
    >
      <h3 className="stg:m-0 stg:text-sm stg:font-semibold stg:text-foreground">{title}</h3>
      {children}
    </section>
  );
}

function SkillCard({
  agent,
  saveField,
  isSaving,
  saveError,
  onAdded,
}: {
  readonly agent: Agent;
  readonly saveField: MakeItYoursTabProps["saveField"];
  readonly isSaving: boolean;
  readonly saveError: MakeItYoursTabProps["saveError"];
  /** Called once the agent has the skill, saved. */
  readonly onAdded: () => void;
}) {
  const skill = OFFERED_SKILL;
  const { has, refused, ready, adding, add, readError, failure } = useOfferedSkill(agent, saveField, saveError, onAdded);
  /* v8 ignore next -- @preserve: examples/scripts/generate.test.mjs holds the id spreadsheet-export in the shipped catalogue */
  if (skill === undefined) return null;

  return (
    <Card title="Give it a skill" className="stg:md:col-span-3 stg:lg:col-span-2">
      {has ? (
        <p className="stg:m-0 stg:text-sm stg:text-foreground">
          <span className="stg:font-medium">{skill.name}</span> is on for this agent.
        </p>
      ) : (
        <>
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
            Skills add know-how. <span className="stg:font-medium stg:text-foreground">{skill.name}</span> also hands back the table as a .csv file
            your users can open in any spreadsheet.
          </p>
          {refused ? (
            <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">An admin of this organization adds skills.</p>
          ) : (
            <div className="stg:mt-auto">
              <Button variant="outline" size="xs" onClick={() => void add()} disabled={!ready || adding || isSaving}>
                {adding ? "Adding…" : "Add it"}
              </Button>
            </div>
          )}
          {readError !== null && (
            <p role="alert" className="stg:m-0 stg:text-xs stg:text-destructive">
              Stigmer couldn&apos;t check whether {skill.name} is in this organization. {serverSentence(readError)} Reload the page to try
              again.
            </p>
          )}
          {failure !== null && (
            <p role="alert" className="stg:m-0 stg:text-xs stg:text-destructive">
              {failure}
            </p>
          )}
        </>
      )}
    </Card>
  );
}
