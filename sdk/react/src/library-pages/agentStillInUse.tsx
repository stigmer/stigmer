"use client";

// An agent's delete refused because other agents list it as a subagent
// (the server's STILL_LISTED reason, its listers as "<org>/<slug>" in
// listed_by): the dialog's own answer, naming each of those agents with a
// link to the page where its Subagents list is changed. The reason, not
// the sentence, is read, so the words here are the kit's own and a server
// that words its refusal differently still gets them.

import { Bot } from "lucide-react";
import { getErrorReason } from "@stigmer/client";
import { LinkButton, type RenderLink } from "../button/LinkButton.js";
import type { ConfirmRefusal } from "../resource-detail/types.js";

/** One agent that lists the one being deleted: where it is, and its name when the page could read it. */
export interface ListingAgent {
  readonly org: string;
  readonly slug: string;
  readonly name?: string;
}

/** The agents a STILL_LISTED refusal names, in its order; `null` for any other failure. */
export function stillListedBy(error: unknown): readonly ListingAgent[] | null {
  const reason = getErrorReason(error);
  if (reason?.reason !== "STILL_LISTED") return null;
  const listed = reason.metadata.listed_by ?? "";
  return listed
    .split(",")
    .filter((ref) => ref.includes("/"))
    .map((ref) => {
      const at = ref.indexOf("/");
      return { org: ref.slice(0, at), slug: ref.slice(at + 1) };
    });
}

const COUNT_WORDS = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/** "Two agents hand work to it." in words up to ten, then digits. */
function handOffSentence(count: number): string {
  const n = COUNT_WORDS[count] ?? String(count);
  return count === 1 ? `${n} agent hands work to it.` : `${n} agents hand work to it.`;
}

/**
 * The refusal's words for deleting `name`: its title, what to do, and each
 * listing agent as a row with a link and Open (a plain name without
 * `hrefOf`, and then the sentence says where to remove it, not to open
 * it). Each agent shows its name when `listers` carries one, else its
 * slug.
 */
export function agentStillInUse(
  name: string,
  listers: readonly ListingAgent[],
  hrefOf?: (agent: ListingAgent) => string,
  renderLink?: RenderLink,
): ConfirmRefusal {
  const what =
    hrefOf !== undefined
      ? `${listers.length === 1 ? "Open it" : "Open each one"}, remove it under Subagents`
      : `Remove it from ${listers.length === 1 ? "that agent\u2019s" : "each one\u2019s"} Subagents`;
  return {
    title: `${name} is still in use.`,
    description: `${handOffSentence(listers.length)} ${what}, then delete it here. Nothing was deleted.`,
    content: <ListingAgentRows agents={listers} hrefOf={hrefOf} renderLink={renderLink} />,
  };
}

/**
 * Each agent a refusal names, as a row: its name (else its slug) linking to
 * its page with Open beside it, or a plain name without `hrefOf`. The
 * agent's and the skill's still-in-use answers share it.
 */
export function ListingAgentRows({
  agents,
  hrefOf,
  renderLink,
}: {
  readonly agents: readonly ListingAgent[];
  readonly hrefOf?: (agent: ListingAgent) => string;
  readonly renderLink?: RenderLink;
}) {
  return (
    <ul className="stg:m-0 stg:list-none stg:divide-y stg:divide-border-muted stg:overflow-hidden stg:rounded-lg stg:border stg:border-border stg:p-0">
      {agents.map((agent) => {
        const label = agent.name || agent.slug;
        const href = hrefOf?.(agent);
        const link =
          href !== undefined
            ? { href, className: "stg:min-w-0 stg:flex-1 stg:truncate stg:text-sm stg:text-foreground stg:underline stg:underline-offset-2", children: label }
            : null;
        return (
          <li key={`${agent.org}/${agent.slug}`} className="stg:flex stg:items-center stg:gap-2 stg:px-3 stg:py-2">
            <Bot className="stg:size-4 stg:shrink-0 stg:text-muted-foreground" aria-hidden="true" />
            {link === null ? (
              <span className="stg:min-w-0 stg:flex-1 stg:truncate stg:text-sm stg:text-foreground">{label}</span>
            ) : renderLink ? (
              renderLink(link)
            ) : (
              <a {...link} />
            )}
            {href !== undefined && (
              <LinkButton href={href} renderLink={renderLink} variant="outline" size="xs">
                Open
              </LinkButton>
            )}
          </li>
        );
      })}
    </ul>
  );
}
