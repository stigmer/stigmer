"use client";

// The head of Conversations' left column, the same over both of its lists:
// the area's heading, New session, the switch between your sessions and
// your customers' conversations, and one line saying who can see the list
// below. Both apps draw it, so the two halves of the area cannot drift.

import { useEffect, useState } from "react";
import { Lock, Plus, Users } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { buttonClasses } from "../button/buttonClasses.js";
import { ChoiceGroup } from "../internal/form/index.js";
import type { RenderSidebarLink } from "../sidebar/types.js";

/**
 * The two lists Conversations holds: `yours`, the sessions you ran with
 * an agent (only you see them), and `channels`, your customers' chats on
 * Slack, WhatsApp and chat links (everyone who watches the channel sees
 * them).
 */
export type ConversationsList = "yours" | "channels";

/** Props for {@link ConversationsColumnHead}. */
export interface ConversationsColumnHeadProps {
  /**
   * The list shown below, or `null` while the area is still choosing which
   * list to open with ({@link useConversationsListChoice}): no half is
   * pressed and no who-can-see line is drawn yet.
   */
  readonly list: ConversationsList | null;
  /** Called when a half of the switch is chosen. */
  readonly onListChange: (list: ConversationsList) => void;
  /**
   * Renders New session as the host's link (`id` `"new-session"`, `href`
   * `"/"`), so each host starts a session through its own navigation.
   */
  readonly renderLink: RenderSidebarLink;
  /**
   * How many conversations want a person right now
   * (`useConversationsWantsHumanCount`), shown on "From channels". Hidden at
   * `0` or omitted.
   */
  readonly channelsBadgeCount?: number;
  /**
   * The heading's level: `1` when the column heads the page (the default),
   * `2` when the open item beside it carries the page's own heading.
   */
  readonly headingLevel?: 1 | 2;
  readonly className?: string;
}

/** Who can see each list, said under the switch. */
const WHO_SEES: Record<ConversationsList, string> = {
  yours: "Only you can see your sessions.",
  channels:
    "Your customers' chats on Slack, WhatsApp and chat links. Everyone who watches the channel sees them.",
};

/**
 * The head of Conversations' left column: the heading, New session, a
 * two-way switch (Yours, then From channels, always in that order) and the
 * line that says who can see the list below.
 *
 * The switch never reorders: which list opens first is the area's choice
 * ({@link useConversationsListChoice}), so a person's hand never finds the
 * halves swapped.
 *
 * @example
 * ```tsx
 * function ConversationsColumn({ waiting }: { waiting: number }) {
 *   const [list, setList] = useState<ConversationsList>("yours");
 *   return (
 *     <ConversationsColumnHead
 *       list={list}
 *       onListChange={setList}
 *       channelsBadgeCount={waiting}
 *       renderLink={({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a>}
 *     />
 *   );
 * }
 * ```
 */
export function ConversationsColumnHead({
  list,
  onListChange,
  renderLink,
  channelsBadgeCount = 0,
  headingLevel = 1,
  className,
}: ConversationsColumnHeadProps) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const waiting = channelsBadgeCount > 0;
  const WhoIcon = list === "yours" ? Lock : Users;

  return (
    <div className={cn("stg:flex stg:flex-col stg:px-3 stg:pt-3", className)}>
      <div className="stg:flex stg:items-center stg:justify-between stg:gap-2">
        <Heading className="stg:m-0 stg:text-base stg:font-semibold stg:text-foreground">Conversations</Heading>
        {renderLink({
          id: "new-session",
          href: "/",
          active: false,
          "aria-current": undefined,
          className: buttonClasses("outline", "sm"),
          children: (
            <>
              <Plus className="stg:size-3.5" aria-hidden="true" />
              New session
            </>
          ),
        })}
      </div>
      <ChoiceGroup<ConversationsList | "">
        className="stg:mt-2"
        aria-label="Which conversations"
        size="xs"
        fill
        // Chosen with Enter, Space or a press: a choice moves the page.
        activation="manual"
        value={list ?? ""}
        onChange={(next) => {
          if (next !== "" && next !== list) onListChange(next);
        }}
        options={[
          { value: "yours", label: "Yours" },
          {
            value: "channels",
            label: waiting ? `From channels · ${channelsBadgeCount > 99 ? "99+" : channelsBadgeCount}` : "From channels",
            "aria-label": waiting
              ? `From channels, ${channelsBadgeCount === 1 ? "1 conversation needs" : `${channelsBadgeCount} conversations need`} a person`
              : undefined,
          },
        ]}
      />
      {list !== null && (
        <p className="stg:m-0 stg:flex stg:items-start stg:gap-1.5 stg:pt-1 stg:pb-2 stg:text-xs stg:text-muted-foreground">
          <WhoIcon className="stg:mt-0.5 stg:size-3 stg:shrink-0" aria-hidden="true" />
          {WHO_SEES[list]}
        </p>
      )}
    </div>
  );
}

/**
 * The list a console address names, or `null` when it names none: a new
 * session (`/`) and a session (`/sessions/<id>`) name Yours, a channel
 * conversation (`/conversations/<channel>/<key>`) names From channels, and
 * a plain `/conversations` names what its `?list=` says. The console's
 * addresses, read the same way by every host of the area.
 *
 * @param pathname The address's path, e.g. `/conversations`.
 * @param search The address's query, with or without its `?`, e.g. `?list=yours`.
 */
export function conversationsListForAddress(pathname: string, search: string): ConversationsList | null {
  if (pathname === "/" || pathname.startsWith("/sessions/")) return "yours";
  if (pathname.startsWith("/conversations/") && pathname.length > "/conversations/".length) return "channels";
  const list = new URLSearchParams(search).get("list");
  return list === "yours" || list === "channels" ? list : null;
}

/** What {@link useConversationsListChoice} needs to know about the wants-a-person count. */
export interface ConversationsListChoiceCount {
  /** How many conversations want a person (`useConversationsWantsHumanCount`'s `count`). */
  readonly count: number;
  /** `true` until the count's first answer. */
  readonly isLoading: boolean;
}

/**
 * Which of Conversations' two lists to show.
 *
 * An address that names its list (a session lights Yours, a channel
 * conversation lights From channels, `?list=` names one) is followed as
 * given. With none named, the area opens From channels when a conversation
 * wants a person and Yours otherwise. That choice waits for the count's
 * first answer (the list is `null` until then) and is made once: a count
 * that arrives later only lights the badge, so the list never flips under
 * the reader.
 *
 * @param named The list the address names, or `null` when it names none.
 * @param wantsHuman The wants-a-person count and whether it has answered.
 */
export function useConversationsListChoice(
  named: ConversationsList | null,
  wantsHuman: ConversationsListChoiceCount,
): ConversationsList | null {
  const [chosen, setChosen] = useState<ConversationsList | null>(null);
  const answered = !wantsHuman.isLoading;
  const opensWith: ConversationsList = wantsHuman.count > 0 ? "channels" : "yours";

  useEffect(() => {
    if (chosen === null && named === null && answered) setChosen(opensWith);
  }, [chosen, named, answered, opensWith]);

  if (named !== null) return named;
  if (chosen !== null) return chosen;
  // The first render that has the answer already draws it, before the effect keeps it.
  return answered ? opensWith : null;
}
