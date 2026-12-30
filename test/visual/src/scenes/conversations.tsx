// The take-over page's screens (docs/channels/take-over-conversations.mdx):
// the console's Conversations area over the variance reporter's WhatsApp
// number, as an admin sees it. And the area's other list, Yours: Ada's own
// sessions beside the open one, as both apps compose the kit's parts.
//
// Two businesses talk to the number, the homepage story's customers
// (brand/job-story.ts), since the page names none: Northwind Books asked
// for a person and the Agent escalated, so its conversation wants a human;
// Fernhill Bakery's question the Agent answered. Taken over, Ada holds
// Northwind's conversation, Northwind has written again, and the platform
// has sent its one acknowledgment while she types her reply.
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { ChannelQueryController } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/query_pb";
import { ChannelConversationQueryController } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/conversation_query_pb";
import {
  ChannelConversationListFilter,
  ChannelConversationSchema,
  ConversationControl,
  ConversationItemAuthor,
  ConversationLane,
  ConversationTimelineItemSchema,
  type ChannelConversation,
  type ConversationTimelineItem,
} from "@stigmer/apis/ai/stigmer/agentic/channel/v1/conversation_io_pb";
import { ChannelReceiptState, ChannelOutboundOrigin } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/outbound_pb";
import { GrantQueryController } from "@stigmer/apis/ai/stigmer/iam/grant/v1/query_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { ConversationsWorkbench, EmptyState, type ConversationIdentity } from "@stigmer/react-sdk";
import {
  ConversationsColumnHead,
  SessionList,
  type ConversationsList,
  type RenderSidebarLink,
  type SessionListActivity,
} from "@stigmer/react-sdk/console";
import { samples, sampleDate, scenarios } from "@stigmer/react-sdk/test";
import { MessageSquare } from "lucide-react";
import { useState, type ReactElement } from "react";
import { JOB, OTHERS } from "../../../../brand/job-story.ts";
import { TAKE_OVER_EXAMPLE } from "../docs-examples.ts";
import { WHATSAPP_CHANNEL } from "../docs-fixtures.ts";
import { ACCOUNT, ORGANIZATION } from "../fixtures.ts";
import type { Drawing } from "./drawing.ts";
import { sessionScene } from "./session.tsx";

const MINUTE_MS = 60_000;
const ORG_ID = ORGANIZATION.metadata?.id ?? "";
const CHANNEL_ID = WHATSAPP_CHANNEL.metadata?.id ?? "";
const at = (minutesAgo: number) => timestampFromDate(sampleDate(-minutesAgo * MINUTE_MS));

/** Who holds Northwind's conversation: the Agent, which escalated it, or Ada, who took it over. */
type Holder = "agent" | "ada";

function northwind(holder: Holder): ChannelConversation {
  return create(ChannelConversationSchema, {
    channelId: CHANNEL_ID,
    conversationKey: "15550100142",
    org: ORG_ID,
    displayName: JOB.customer,
    control: holder === "agent" ? ConversationControl.control_agent : ConversationControl.control_human,
    controlledBy: holder === "ada" ? ACCOUNT.metadata?.id ?? "" : "",
    controlChangedAt: at(holder === "ada" ? 3 : 12),
    needsAttention: holder === "agent",
    attentionReason: holder === "agent" ? "The customer asked to talk to a person about their quarter's budget." : "",
    attentionChangedAt: at(12),
    lastCustomerMessageAt: at(holder === "ada" ? 2 : 13),
    lastActivityAt: at(holder === "ada" ? 2 : 12),
    awaitingReply: holder === "ada",
  });
}

const FERNHILL: ChannelConversation = create(ChannelConversationSchema, {
  channelId: CHANNEL_ID,
  conversationKey: "15550100178",
  org: ORG_ID,
  displayName: OTHERS.customer,
  control: ConversationControl.control_agent,
  lastCustomerMessageAt: at(41),
  lastActivityAt: at(40),
});

function item(id: string, author: ConversationItemAuthor, text: string, minutesAgo: number, authoredBy = ""): ConversationTimelineItem {
  const outbound = author !== ConversationItemAuthor.author_customer;
  return create(ConversationTimelineItemSchema, {
    itemId: id,
    lane: ConversationLane.lane_public,
    author,
    authoredBy,
    text,
    at: at(minutesAgo),
    ...(outbound ? { receiptState: ChannelReceiptState.receipt_delivered, origin: ChannelOutboundOrigin.channel_conversation } : {}),
  });
}

/** Northwind's conversation as the customer's phone shows it. */
function northwindTimeline(holder: Holder): ConversationTimelineItem[] {
  const { author_customer: customer, author_agent: agent, author_platform: platform } = ConversationItemAuthor;
  const items = [
    item("m1", customer, "Hi, is our Q3 variance report ready?", 20),
    item("m2", agent, "Yes. Revenue came in 4% under budget, and marketing was 38% over: the spring campaign billed in July. The full report is in your shared folder as variance-report.md.", 19),
    item("m3", customer, "38% is more than we planned for. Can I talk to someone before we close the quarter?", 13),
    item("m4", agent, "Of course. I've asked someone from the Acme Books team to join this conversation; they'll reply here.", 12),
  ];
  if (holder === "ada") {
    items.push(
      item("m5", customer, "Thanks. We'd like to move part of the overspend to Q4.", 2),
      item("m6", platform, TAKE_OVER_EXAMPLE.acknowledgment, 2),
    );
  }
  return items;
}

/**
 * The workbench's height for each holder: tall enough, at the shown
 * pictures' 1000 px width, that Northwind's whole conversation fits, so the
 * docs show a reader the conversation from its first message to its last.
 */
const WORKBENCH_HEIGHT: Record<Holder, number> = { agent: 1000, ada: 1140 };

/** The console's Conversations page, Northwind's conversation open, as the web host frames it (the page's full height). */
function Workbench({ holder }: { readonly holder: Holder }): ReactElement {
  const [selected, setSelected] = useState<ConversationIdentity | null>({ channelId: CHANNEL_ID, conversationKey: "15550100142" });
  return (
    <div style={{ height: WORKBENCH_HEIGHT[holder], display: "flex", flexDirection: "column" }}>
      <ConversationsWorkbench
        org={ORGANIZATION.metadata?.slug ?? ""}
        selected={selected}
        onSelectionChange={setSelected}
        currentIdentityAccountId={ACCOUNT.metadata?.id}
        listHeader={<ColumnHead list="channels" waiting={1} />}
      />
    </div>
  );
}

/** Conversations, with Northwind's conversation open: escalated to a person, or held by Ada. */
export function conversationsScene(holder: Holder): Drawing {
  const conversations = [northwind(holder), FERNHILL];
  return {
    inOrganization: true,
    routes: (router: ConnectRouter) => {
      router.service(OrganizationQueryController, { listMine: () => samples.organizationList([ORGANIZATION]), get: () => ORGANIZATION });
      router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
      router.service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: true }) });
      router.service(ChannelQueryController, { get: () => WHATSAPP_CHANNEL, list: () => ({ entries: [WHATSAPP_CHANNEL] }) });
      router.service(ChannelConversationQueryController, {
        list: (input) => ({ entries: input.filter === ChannelConversationListFilter.filter_wants_human ? conversations.filter((c) => c.needsAttention || c.awaitingReply) : conversations }),
        countConversations: () => ({ count: 1 }),
        getConversation: (input) => conversations.find((c) => c.conversationKey === input.conversationKey) ?? conversations[0],
        listTimeline: (input) => ({ entries: input.conversationKey === "15550100142" ? northwindTimeline(holder) : [] }),
      });
    },
    render: () => <Workbench holder={holder} />,
  };
}

/** The states the take-over guide's scenes leave out: none yet, failed, nothing opened, and Northwind's opened. */
export type ConversationsState = "empty" | "failed" | "none-selected" | "open" | "taken";

/** The hosts' links, drawn as plain anchors with no underline, as the console's are. */
const anchor: RenderSidebarLink = ({ href, className, children, "aria-current": current }) => (
  <a href={href} className={className} aria-current={current} style={{ textDecoration: "none" }}>
    {children}
  </a>
);

/** The head of the area's left column over `list`, From channels counting `waiting`. */
function ColumnHead({ list, waiting, level = 1 }: { readonly list: ConversationsList; readonly waiting: number; readonly level?: 1 | 2 }): ReactElement {
  return <ConversationsColumnHead list={list} onListChange={() => undefined} renderLink={anchor} channelsBadgeCount={waiting} headingLevel={level} />;
}

/**
 * The console's Conversations area on From channels, opened on Northwind's
 * conversation or on none, at the page's full height, the column's head in
 * the workbench's list column as both apps draw it.
 */
function StateWorkbench({ opened, waiting }: { readonly opened: boolean; readonly waiting: number }): ReactElement {
  const [selected, setSelected] = useState<ConversationIdentity | null>(opened ? { channelId: CHANNEL_ID, conversationKey: "15550100142" } : null);
  return (
    <div style={{ height: WORKBENCH_HEIGHT.agent, display: "flex", flexDirection: "column" }}>
      <ConversationsWorkbench
        org={ORGANIZATION.metadata?.slug ?? ""}
        selected={selected}
        onSelectionChange={setSelected}
        currentIdentityAccountId={ACCOUNT.metadata?.id}
        listHeader={<ColumnHead list="channels" waiting={waiting} />}
      />
    </div>
  );
}

/** Conversations in one of the states the guide's scenes leave out. */
export function conversationsStateScene(state: ConversationsState): Drawing {
  const holder: Holder = state === "taken" ? "ada" : "agent";
  const conversations = state === "empty" ? [] : [northwind(holder), FERNHILL];
  const down = () => {
    throw new ConnectError("the conversation service did not answer", Code.Unavailable);
  };
  return {
    inOrganization: true,
    routes: (router: ConnectRouter) => {
      router.service(OrganizationQueryController, { listMine: () => samples.organizationList([ORGANIZATION]), get: () => ORGANIZATION });
      router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
      router.service(GrantQueryController, { checkMyPermission: () => ({ isAuthorized: true }) });
      router.service(ChannelQueryController, { get: () => WHATSAPP_CHANNEL, list: () => ({ entries: [WHATSAPP_CHANNEL] }) });
      router.service(ChannelConversationQueryController, {
        list: state === "failed" ? down : () => ({ entries: conversations }),
        countConversations: () => ({ count: state === "empty" ? 0 : 1 }),
        getConversation: (input) => conversations.find((c) => c.conversationKey === input.conversationKey) ?? northwind(holder),
        listTimeline: (input) => ({ entries: input.conversationKey === "15550100142" ? northwindTimeline(holder) : [] }),
      });
    },
    render: () => (
      <StateWorkbench
        opened={state === "open" || state === "taken"}
        waiting={conversations.filter((c) => c.needsAttention || c.awaitingReply).length}
      />
    ),
  };
}

// ---------------------------------------------------------------------------
// Yours: Ada's own sessions, as the ledger reviewer's month-end gave them.
// ---------------------------------------------------------------------------

/** Yours in one of its drawn states. */
export type YoursState = "listed" | "empty" | "open" | "phone";

/** The area's height: the desktop's first screen under the console's bar. */
const AREA_HEIGHT = 752;

/** The instant the lists are read against, so "Today" and "2h" never move. */
const READ_AT = sampleDate(0);

/** The session the open scene shows: the finished replay's, at the top of the list. */
const OPEN_SESSION = scenarios.finished.session ?? samples.session();

/** Ada's sessions, newest first: today's, yesterday's and last week's. */
function adasSessions(open: boolean): SessionListActivity {
  const hoursAgo = (h: number) => sampleDate(-h * 60 * MINUTE_MS);
  return {
    entries: [
      ...(open ? [{ id: OPEN_SESSION.metadata?.id ?? "", subject: OPEN_SESSION.spec?.subject ?? "", updatedAt: hoursAgo(0.2) }] : []),
      { id: "ses_ledger_1", subject: "Is the July rent accrual on the right account?", updatedAt: hoursAgo(2) },
      { id: "ses_ledger_2", subject: "Vendor credits for July", updatedAt: hoursAgo(5) },
      { id: "ses_ledger_3", subject: "Why did the bank feed post twice on the 14th?", updatedAt: hoursAgo(27) },
      { id: "ses_ledger_4", subject: "Draft the reply to the auditor about prepaid insurance", updatedAt: hoursAgo(24 * 4) },
    ],
  };
}

/**
 * The area on Yours, as both apps compose it: the column's head and your
 * sessions on the left; on the right the open session or a prompt to choose.
 * On a phone the column is the page.
 */
function YoursArea({ state, children }: { readonly state: YoursState; readonly children?: ReactElement }): ReactElement {
  const open = state === "open";
  const column = (
    <div className="stg:flex stg:min-h-0 stg:flex-col" style={state === "phone" ? { flex: 1 } : { width: 320, flex: "none", borderRight: "1px solid var(--stgm-border)" }}>
      <ColumnHead list="yours" waiting={1} level={open ? 2 : 1} />
      <div className="stg:min-h-0 stg:flex-1 stg:overflow-y-auto">
        <SessionList
          activity={state === "empty" ? { entries: [] } : adasSessions(open)}
          renderLink={anchor}
          activeSessionId={open ? OPEN_SESSION.metadata?.id ?? null : null}
          now={READ_AT}
        />
      </div>
    </div>
  );
  return (
    <div style={{ height: AREA_HEIGHT, display: "flex" }}>
      {column}
      {state !== "phone" && (
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
          {open ? (
            children
          ) : state === "empty" ? null : (
            <div className="stg:flex stg:h-full stg:items-center stg:justify-center stg:p-6">
              <EmptyState
                variant="first-use"
                icon={<MessageSquare className="stg:size-8" />}
                title="Choose a session"
                description="Pick one on the left to read it and carry on."
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Conversations on Yours: listed, none yet, a session open, or on a phone. */
export function conversationsYoursScene(state: YoursState): Drawing {
  if (state === "open") {
    const session = sessionScene("finished", { height: AREA_HEIGHT, inspector: true });
    return { ...session, render: () => <YoursArea state="open">{session.render()}</YoursArea> };
  }
  return { inOrganization: true, render: () => <YoursArea state={state} /> };
}
