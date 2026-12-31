import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ChannelSchema } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import {
  ChannelConversationListFilter,
  ChannelConversationSchema,
  ConversationControl,
  ConversationItemAuthor,
  ConversationLane,
  ConversationTimelineItemSchema,
} from "@stigmer/apis/ai/stigmer/agentic/channel/v1/conversation_io_pb";
import {
  ChannelSendOutcome,
  SendChannelMessageOutputSchema,
} from "@stigmer/apis/ai/stigmer/agentic/channel/v1/message_io_pb";
import { ChannelReceiptState } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/outbound_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { advanceInSlices } from "../../internal/__tests__/fake-timer-slices";
import { ConversationsWorkbench } from "../ConversationsWorkbench";

const SELECTED = { channelId: "chn_wa", conversationKey: "15550001111" };

function whatsappChannel() {
  return create(ChannelSchema, {
    metadata: { id: "chn_wa", org: "acme", name: "support-line", slug: "support-line" },
    spec: {
      agentRef: { org: "acme", slug: "support-agent" },
      type: { case: "whatsapp", value: {} },
    },
  });
}

function webChannel() {
  return create(ChannelSchema, {
    metadata: { id: "chn_web", org: "acme", name: "chat-link", slug: "chat-link" },
    spec: { type: { case: "web", value: {} } },
  });
}

function slackChannel() {
  return create(ChannelSchema, {
    metadata: { id: "chn_sl", org: "acme", name: "eng-help", slug: "eng-help" },
    spec: { type: { case: "slack", value: {} } },
  });
}

function row(overrides: Record<string, unknown> = {}) {
  return create(ChannelConversationSchema, {
    ...SELECTED,
    org: "acme",
    displayName: "Pat",
    control: ConversationControl.control_agent,
    lastActivityAt: timestampFromDate(new Date("2026-08-07T11:00:00Z")),
    ...overrides,
  });
}

function customerItem(id: string, text: string) {
  return create(ConversationTimelineItemSchema, {
    itemId: id,
    lane: ConversationLane.lane_public,
    author: ConversationItemAuthor.author_customer,
    text,
    at: timestampFromDate(new Date("2026-08-07T10:00:00Z")),
  });
}

function publicItem(
  id: string,
  author: ConversationItemAuthor,
  iso: string,
  text: string,
) {
  return create(ConversationTimelineItemSchema, {
    itemId: id,
    lane: ConversationLane.lane_public,
    author,
    text,
    at: timestampFromDate(new Date(iso)),
  });
}

function createMockStigmer(overrides: Record<string, unknown> = {}) {
  return {
    channel: {
      list: vi.fn().mockResolvedValue({ entries: [whatsappChannel()], nextPageToken: "" }),
      listConversations: vi.fn().mockResolvedValue({ entries: [row()], nextPageToken: "" }),
      getConversation: vi.fn().mockResolvedValue(row()),
      listTimeline: vi.fn().mockResolvedValue({
        entries: [customerItem("wa:1", "where is my order?")],
        nextPageToken: "",
      }),
      reply: vi.fn().mockResolvedValue(
        create(SendChannelMessageOutputSchema, {
          outcome: ChannelSendOutcome.accepted,
          outboundMessageId: "obm_1",
        }),
      ),
      takeOver: vi
        .fn()
        .mockResolvedValue(row({ control: ConversationControl.control_human, controlledBy: "idt_winner" })),
      handBack: vi.fn().mockResolvedValue(row()),
      clearAttention: vi.fn().mockResolvedValue(row()),
      ...overrides,
    },
  } as never;
}

function wrapper(client: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={client as never}>
          {children}
        </StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

describe("ConversationsWorkbench", () => {
  afterEach(() => cleanup());

  it("renders the inbox and prompts for a selection", async () => {
    render(
      <ConversationsWorkbench org="acme" selected={null} onSelectionChange={vi.fn()} />,
      { wrapper: wrapper(createMockStigmer()) },
    );

    await waitFor(() => expect(screen.getByText("Pat")).toBeDefined());
    expect(screen.getByText("Choose a conversation")).toBeDefined();
  });

  it("asks for no choice while the inbox has no conversation to choose", async () => {
    render(
      <ConversationsWorkbench org="acme" selected={null} onSelectionChange={vi.fn()} />,
      {
        wrapper: wrapper(
          createMockStigmer({
            listConversations: vi.fn().mockResolvedValue({ entries: [], nextPageToken: "" }),
          }),
        ),
      },
    );

    await waitFor(() => expect(screen.getByText("No conversations yet")).toBeDefined());
    expect(screen.queryByText("Choose a conversation")).toBeNull();
  });

  it("draws the host's list header above the inbox, inside the list's one column", async () => {
    render(
      <ConversationsWorkbench
        org="acme"
        selected={null}
        onSelectionChange={vi.fn()}
        listHeader={<p data-testid="column-head">Conversations</p>}
      />,
      { wrapper: wrapper(createMockStigmer()) },
    );

    await waitFor(() => expect(screen.getByText("Pat")).toBeDefined());
    const head = screen.getByTestId("column-head");
    const list = screen.getByLabelText("Conversation list");
    expect(head.parentElement).toBe(list.parentElement);
    expect(head.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("offers no chat link in the channel filter: a chat link's guests are not inbox conversations", async () => {
    const client = createMockStigmer({
      list: vi.fn().mockResolvedValue({ entries: [whatsappChannel(), webChannel()], nextPageToken: "" }),
    });
    render(
      <ConversationsWorkbench org="acme" selected={null} onSelectionChange={vi.fn()} />,
      { wrapper: wrapper(client) },
    );

    await waitFor(() => expect(screen.getByText("Pat")).toBeDefined());
    expect(screen.queryByText("Filter by channel"), "one messaging channel needs no filter").toBeNull();
    expect(screen.queryByText("chat-link")).toBeNull();
  });

  it("hands the clicked inbox row's channel id and conversation key to onSelectionChange", async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    render(
      <ConversationsWorkbench org="acme" selected={null} onSelectionChange={onSelectionChange} />,
      { wrapper: wrapper(createMockStigmer()) },
    );

    await waitFor(() => expect(screen.getByText("Pat")).toBeDefined());
    await user.click(screen.getByText("Pat"));

    expect(onSelectionChange).toHaveBeenCalledWith(SELECTED);
  });

  it("opens a conversation: row, timeline, banners, and composer wire together", async () => {
    const client = createMockStigmer();
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
      />,
      { wrapper: wrapper(client) },
    );

    await waitFor(() =>
      expect(screen.getByText("where is my order?")).toBeDefined(),
    );
    expect(screen.getByText("The agent is serving this conversation.")).toBeDefined();
    expect(screen.getByLabelText("Reply to the customer")).toBeDefined();
    // The header keeps the call-back path visible: the display name wins
    // the title, so the WhatsApp number renders in the sub-line beside
    // the channel name.
    expect(screen.getByRole("heading", { name: "Pat" })).toBeDefined();
    // Matched on the sub-line's full text content: the contact and the
    // channel name render as separate nodes (the channel name can be a
    // link) but read as one line.
    expect(
      screen.getByText(
        (_, el) => el?.tagName === "P" && el.textContent === "15550001111 · support-line",
      ),
    ).toBeDefined();
    const channel = (client as { channel: Record<string, ReturnType<typeof vi.fn>> })
      .channel;
    expect(channel.getConversation).toHaveBeenCalledWith(
      expect.objectContaining(SELECTED),
    );
  });

  it("adopts the takeover answer immediately — including a lost race's winner", async () => {
    const user = userEvent.setup();
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        currentIdentityAccountId="idt_me"
      />,
      { wrapper: wrapper(createMockStigmer()) },
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Take over" })).toBeDefined(),
    );

    await user.click(screen.getByRole("button", { name: "Take over" }));

    // The server answered with idt_winner holding it — the banner tells
    // that truth instead of assuming the caller's transition won.
    await waitFor(() =>
      expect(screen.getByText(/A teammate has this conversation/)).toBeDefined(),
    );
  });

  it("reflects a takeover in the inbox row the instant the command answers", async () => {
    const user = userEvent.setup();
    // The retiring head fetch (applyServerState's round-trip) is PARKED:
    // the row's new state must come from the seam alone — no list answer,
    // no poll tick. This is the takeover-lag complaint pinned at the composed
    // level: your own takeover may never lag the inbox.
    const listConversations = vi
      .fn()
      .mockResolvedValueOnce({ entries: [row()], nextPageToken: "" })
      .mockReturnValue(new Promise(() => {}));
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        currentIdentityAccountId="idt_me"
      />,
      { wrapper: wrapper(createMockStigmer({ listConversations })) },
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Take over" })).toBeDefined(),
    );
    expect(screen.queryByText("A person has this conversation")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Take over" }));

    await waitFor(() =>
      expect(screen.getByText("A person has this conversation")).toBeDefined(),
    );
  });

  it("threads the wants-human filter to the server — never a client-side sieve", async () => {
    const user = userEvent.setup();
    const client = createMockStigmer();
    render(
      <ConversationsWorkbench org="acme" selected={null} onSelectionChange={vi.fn()} />,
      { wrapper: wrapper(client) },
    );
    await waitFor(() => expect(screen.getByText("Pat")).toBeDefined());

    await user.click(
      screen.getByRole("radio", {
        name: "Conversations where a person is wanted",
      }),
    );

    const channel = (client as {
      channel: Record<string, ReturnType<typeof vi.fn>>;
    }).channel;
    await waitFor(() =>
      expect(channel.listConversations).toHaveBeenLastCalledWith(
        expect.objectContaining({
          filter: ChannelConversationListFilter.filter_wants_human,
        }),
      ),
    );
  });

  it("refetches the timeline after a reply so the real ledger item renders", async () => {
    const user = userEvent.setup();
    const client = createMockStigmer();
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
      />,
      { wrapper: wrapper(client) },
    );
    const input = await screen.findByLabelText("Reply to the customer");
    const channel = (client as { channel: Record<string, ReturnType<typeof vi.fn>> })
      .channel;
    const timelineCallsBefore = channel.listTimeline.mock.calls.length;

    await user.type(input, "on my way{Enter}");

    expect(channel.reply).toHaveBeenCalled();
    await waitFor(() =>
      expect(channel.listTimeline.mock.calls.length).toBeGreaterThan(
        timelineCallsBefore,
      ),
    );
  });

  it("links the header's channel name to the host's channel page", async () => {
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        channelHref={(channel) =>
          channel.spec?.agentRef
            ? `/library/agents/${channel.spec.agentRef.org}/${channel.spec.agentRef.slug}?tab=channels`
            : null
        }
      />,
      { wrapper: wrapper(createMockStigmer()) },
    );

    const link = await screen.findByRole("link", { name: "support-line" });
    expect(link.getAttribute("href")).toBe(
      "/library/agents/acme/support-agent?tab=channels",
    );
  });

  it("keeps the channel name plain text when the host provides no channel route", async () => {
    render(
      <ConversationsWorkbench org="acme" selected={SELECTED} onSelectionChange={vi.fn()} />,
      { wrapper: wrapper(createMockStigmer()) },
    );

    await waitFor(() =>
      expect(
        screen.getByText(
          (_, el) => el?.tagName === "P" && el.textContent === "15550001111 · support-line",
        ),
      ).toBeDefined(),
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("hands the selected channel to a function-form headerAccessory", async () => {
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        headerAccessory={({ channel }) => (
          <span>accessory for {channel?.metadata?.name ?? "nobody"}</span>
        )}
      />,
      { wrapper: wrapper(createMockStigmer()) },
    );

    // The context carries the loaded channel, so a host can scope its
    // access affordance ("Channel access" + the channel's name) without
    // re-fetching what the workbench already holds.
    await waitFor(() =>
      expect(screen.getByText("accessory for support-line")).toBeDefined(),
    );
  });

  it("keeps the composer busy after a reply until the sent item is on screen", async () => {
    const user = userEvent.setup();
    const initialItems = [customerItem("wa:1", "where is my order?")];
    let releaseRefetch!: (page: {
      entries: readonly unknown[];
      nextPageToken: string;
    }) => void;
    const listTimeline = vi
      .fn()
      // Initial load, then the post-reply refetch held open under test
      // control, then a default for any later poll tick.
      .mockResolvedValueOnce({ entries: initialItems, nextPageToken: "" })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseRefetch = resolve;
          }),
      )
      .mockResolvedValue({ entries: initialItems, nextPageToken: "" });
    const client = createMockStigmer({ listTimeline });
    render(
      <ConversationsWorkbench org="acme" selected={SELECTED} onSelectionChange={vi.fn()} />,
      { wrapper: wrapper(client) },
    );
    const input = await screen.findByLabelText("Reply to the customer");

    await user.type(input, "on my way{Enter}");

    // The post-reply refetch firing proves the reply COMMAND fully
    // settled; flush its state commits. The reply's ledger item is
    // still in flight, so the composer must STILL be busy — an idle
    // button over an emptied box with the message nowhere on screen is
    // exactly the dead interval this guards.
    await waitFor(() => expect(listTimeline).toHaveBeenCalledTimes(2));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const sendButton = screen.getByRole("button", { name: "Send reply" });
    expect(sendButton.textContent).toContain("Sending…");
    expect((sendButton as HTMLButtonElement).disabled).toBe(true);

    // The refetch answers with the real ledger item (ob:<id>, the id
    // the reply output promised) — busy clears only now.
    releaseRefetch({
      entries: [
        publicItem(
          "ob:obm_1",
          ConversationItemAuthor.author_teammate,
          "2026-08-07T10:06:00Z",
          "on my way",
        ),
        ...initialItems,
      ],
      nextPageToken: "",
    });
    await waitFor(() => expect(screen.getByText("on my way")).toBeDefined());
    await waitFor(() => {
      const btn = screen.getByRole("button", { name: "Send reply" });
      expect(btn.textContent).not.toContain("Sending…");
    });
  });

  it("frees the composer immediately on a refused reply — the draft needs editing, not a wait", async () => {
    const user = userEvent.setup();
    const client = createMockStigmer({
      reply: vi.fn().mockResolvedValue(
        create(SendChannelMessageOutputSchema, {
          outcome: ChannelSendOutcome.refused,
          detail: "the 24-hour service window is closed",
        }),
      ),
    });
    render(
      <ConversationsWorkbench org="acme" selected={SELECTED} onSelectionChange={vi.fn()} />,
      { wrapper: wrapper(client) },
    );
    const input = await screen.findByLabelText("Reply to the customer");

    await user.type(input, "did this arrive?{Enter}");

    await waitFor(() =>
      expect(screen.getByText("the 24-hour service window is closed")).toBeDefined(),
    );
    // Refusal restores the draft for editing — holding the composer
    // busy would fight the correction the notice is asking for.
    expect((input as HTMLTextAreaElement).value).toBe("did this arrive?");
    const sendButton = screen.getByRole("button", { name: "Send reply" });
    expect(sendButton.textContent).not.toContain("Sending…");
    expect((sendButton as HTMLButtonElement).disabled).toBe(false);
  });

  it("arms the handback confirm from a customer message that arrives on a poll tick", async () => {
    // The composed guard path: detail poll → the row's awaiting_reply →
    // confirm (the guard reads the server fact, not timeline
    // authorship). The banner-level guard is pinned in
    // ConversationControlBanner.test.tsx; what production exposed (and
    // a starved poll would break again) is the fact ARRIVING here at
    // all — so this test flips awaiting_reply via a later poll tick,
    // never via the initial load. The detail poll is the hand-rolled
    // loop that survived poll starvation under re-renders, and the timeline
    // poll must still deliver the message VISIBLY in the same window.
    vi.useFakeTimers();
    try {
      const answered = [
        publicItem(
          "dl:2",
          ConversationItemAuthor.author_agent,
          "2026-08-07T10:01:00Z",
          "We are open 6am to 10pm.",
        ),
        publicItem(
          "wa:1",
          ConversationItemAuthor.author_customer,
          "2026-08-07T10:00:00Z",
          "When are you open?",
        ),
      ];
      const listTimeline = vi
        .fn()
        .mockResolvedValue({ entries: answered, nextPageToken: "" });
      const getConversation = vi.fn().mockResolvedValue(
        row({
          control: ConversationControl.control_human,
          controlledBy: "idt_me",
          awaitingReply: false,
        }),
      );
      const client = createMockStigmer({ getConversation, listTimeline });
      render(
        <ConversationsWorkbench
          org="acme"
          selected={SELECTED}
          onSelectionChange={vi.fn()}
          currentIdentityAccountId="idt_me"
        />,
        { wrapper: wrapper(client) },
      );

      // Flush the initial load: human-held, the customer answered.
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(
        screen.getByRole("button", { name: "Hand back to the agent" }),
      ).toBeDefined();
      const callsBeforePoll = listTimeline.mock.calls.length;

      // The customer writes again: the next detail poll answers the
      // row with awaiting_reply true, the next timeline poll delivers
      // the message itself.
      getConversation.mockResolvedValue(
        row({
          control: ConversationControl.control_human,
          controlledBy: "idt_me",
          awaitingReply: true,
        }),
      );
      listTimeline.mockResolvedValue({
        entries: [
          publicItem(
            "wa:3",
            ConversationItemAuthor.author_customer,
            "2026-08-07T10:05:00Z",
            "And on Sundays?",
          ),
          ...answered,
        ],
        nextPageToken: "",
      });
      await advanceInSlices(5000);
      expect(listTimeline.mock.calls.length).toBeGreaterThan(callsBeforePoll);
      expect(screen.getByText("And on Sundays?")).toBeDefined();

      // The polled-in unanswered message must arm the confirm guard.
      // fireEvent, not userEvent: userEvent's inter-event waits hang
      // under fake timers, and pointer realism adds nothing here — the
      // confirm's interaction contract is pinned with real userEvent in
      // ConversationControlBanner.test.tsx.
      fireEvent.click(screen.getByRole("button", { name: "Hand back to the agent" }));
      expect(
        screen.getByText(/The customer's last message has no reply/),
      ).toBeDefined();
      const channel = (client as {
        channel: Record<string, ReturnType<typeof vi.fn>>;
      }).channel;
      expect(channel.handBack).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the confirm armed when the newest item is the staff's own BOUNCED reply", async () => {
    // The live shape (2026-08-08): the newest customer-visible
    // item is the staff's reply — words Meta later bounced, so the
    // customer never received them. Timeline authorship reads
    // "answered"; the row's awaiting_reply reads the truth, because the
    // receipt-side void re-opened it. The guard must read
    // the fact, never re-derive it from timeline shape, as the server
    // does not either.
    const user = userEvent.setup();
    const client = createMockStigmer({
      getConversation: vi.fn().mockResolvedValue(
        row({
          control: ConversationControl.control_human,
          controlledBy: "idt_me",
          awaitingReply: true,
        }),
      ),
      listTimeline: vi.fn().mockResolvedValue({
        entries: [
          create(ConversationTimelineItemSchema, {
            itemId: "ob:obm_bounced",
            lane: ConversationLane.lane_public,
            author: ConversationItemAuthor.author_teammate,
            text: "We're on it — expect a call today.",
            at: timestampFromDate(new Date("2026-08-07T10:05:00Z")),
            receiptState: ChannelReceiptState.receipt_failed,
            receiptDetail: "Re-engagement message required",
          }),
          customerItem("wa:1", "where is my order?"),
        ],
        nextPageToken: "",
      }),
    });
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        currentIdentityAccountId="idt_me"
      />,
      { wrapper: wrapper(client) },
    );
    const handBackButton = await screen.findByRole("button", {
      name: "Hand back to the agent",
    });

    await user.click(handBackButton);

    expect(
      screen.getByText(/The customer's last message has no reply/),
    ).toBeDefined();
    const channel = (client as {
      channel: Record<string, ReturnType<typeof vi.fn>>;
    }).channel;
    expect(channel.handBack).not.toHaveBeenCalled();
  });

  it("keeps the confirm armed when the platform acknowledgment is the newest item", async () => {
    // Platform copy ("someone from our team is looking at this") never
    // answers the customer — it never stamps last_answered_at — yet an
    // authorship-derived guard read `platform ≠ customer`
    // and went silent. The same latent miss as the bounced reply, fixed
    // by the same move: the row's fact decides.
    const user = userEvent.setup();
    const client = createMockStigmer({
      getConversation: vi.fn().mockResolvedValue(
        row({
          control: ConversationControl.control_human,
          controlledBy: "idt_me",
          awaitingReply: true,
        }),
      ),
      listTimeline: vi.fn().mockResolvedValue({
        entries: [
          publicItem(
            "out:ack1",
            ConversationItemAuthor.author_platform,
            "2026-08-07T10:05:00Z",
            "Someone from our team is looking at this and will reply here.",
          ),
          customerItem("wa:1", "I need a real person"),
        ],
        nextPageToken: "",
      }),
    });
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        currentIdentityAccountId="idt_me"
      />,
      { wrapper: wrapper(client) },
    );
    const handBackButton = await screen.findByRole("button", {
      name: "Hand back to the agent",
    });

    await user.click(handBackButton);

    expect(
      screen.getByText(/The customer's last message has no reply/),
    ).toBeDefined();
    const channel = (client as {
      channel: Record<string, ReturnType<typeof vi.fn>>;
    }).channel;
    expect(channel.handBack).not.toHaveBeenCalled();
  });

  it("hands back without the confirm once the row says answered — the fact, never the timeline's shape, decides", async () => {
    // The mirror case: the staff answer DELIVERED (the row settled
    // awaiting_reply = false) but the reply's ledger item has not
    // reached the independently-polled timeline window yet, so the
    // newest visible item is still the customer's. An authorship guard
    // warns about a customer who was in fact answered; the fact-reading
    // guard does not. Same single-source-of-truth contract, disarm
    // direction.
    const user = userEvent.setup();
    const client = createMockStigmer({
      getConversation: vi.fn().mockResolvedValue(
        row({
          control: ConversationControl.control_human,
          controlledBy: "idt_me",
          awaitingReply: false,
        }),
      ),
      listTimeline: vi.fn().mockResolvedValue({
        entries: [customerItem("wa:1", "where is my order?")],
        nextPageToken: "",
      }),
    });
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        currentIdentityAccountId="idt_me"
      />,
      { wrapper: wrapper(client) },
    );
    const handBackButton = await screen.findByRole("button", {
      name: "Hand back to the agent",
    });

    await user.click(handBackButton);

    const channel = (client as {
      channel: Record<string, ReturnType<typeof vi.fn>>;
    }).channel;
    await waitFor(() => expect(channel.handBack).toHaveBeenCalled());
    expect(
      screen.queryByText(/The customer's last message has no reply/),
    ).toBeNull();
  });

  it("resets the composer draft when switching conversations", async () => {
    // The detail column is keyed by conversation identity, so a
    // switch REMOUNTS it — a half-typed reply to customer A must never
    // sit in the box one Enter away from being sent to customer B. This
    // is the remount's observable contract: remove the key and this
    // fails.
    const user = userEvent.setup();
    const other = { channelId: "chn_wa", conversationKey: "15550009999" };
    const client = createMockStigmer({
      listConversations: vi.fn().mockResolvedValue({
        entries: [row(), row({ conversationKey: other.conversationKey, displayName: "Sam" })],
        nextPageToken: "",
      }),
    });
    const { rerender } = render(
      <ConversationsWorkbench org="acme" selected={SELECTED} onSelectionChange={vi.fn()} />,
      { wrapper: wrapper(client) },
    );
    const input = await screen.findByLabelText("Reply to the customer");

    await user.type(input, "half-typed reply meant for Pat");
    expect((input as HTMLTextAreaElement).value).toBe("half-typed reply meant for Pat");

    rerender(
      <ConversationsWorkbench org="acme" selected={other} onSelectionChange={vi.fn()} />,
    );

    const freshInput = await screen.findByLabelText("Reply to the customer");
    expect((freshInput as HTMLTextAreaElement).value).toBe("");
  });

  it("shows the closed-window advisory on a stale WhatsApp conversation, input still enabled", async () => {
    const client = createMockStigmer({
      getConversation: vi.fn().mockResolvedValue(
        // The customer last wrote 27 hours before `now` — well outside
        // Meta's 24-hour customer-service window.
        row({ lastCustomerMessageAt: timestampFromDate(new Date("2026-08-07T09:00:00Z")) }),
      ),
    });
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        now={new Date("2026-08-08T12:00:00Z")}
      />,
      { wrapper: wrapper(client) },
    );

    await waitFor(() =>
      expect(screen.getByText(/closes free-form replies 24 hours/)).toBeDefined(),
    );
    // A forecast, never a gate: the input stays usable — Meta and the
    // server refusal remain the authority.
    const input = screen.getByLabelText("Reply to the customer") as HTMLTextAreaElement;
    expect(input.disabled).toBe(false);
  });

  it("shows no advisory inside the window", async () => {
    const client = createMockStigmer({
      getConversation: vi.fn().mockResolvedValue(
        row({ lastCustomerMessageAt: timestampFromDate(new Date("2026-08-08T11:00:00Z")) }),
      ),
    });
    render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        now={new Date("2026-08-08T12:00:00Z")}
      />,
      { wrapper: wrapper(client) },
    );

    await screen.findByLabelText("Reply to the customer");
    expect(screen.queryByText(/closes free-form replies/)).toBeNull();
  });

  it("recomputes the advisory at render — same data, later instant", async () => {
    const client = createMockStigmer({
      getConversation: vi.fn().mockResolvedValue(
        row({ lastCustomerMessageAt: timestampFromDate(new Date("2026-08-07T09:00:00Z")) }),
      ),
    });
    const { rerender } = render(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        // 23 hours after the customer's message: still open.
        now={new Date("2026-08-08T08:00:00Z")}
      />,
      { wrapper: wrapper(client) },
    );
    await screen.findByLabelText("Reply to the customer");
    expect(screen.queryByText(/closes free-form replies/)).toBeNull();

    rerender(
      <ConversationsWorkbench
        org="acme"
        selected={SELECTED}
        onSelectionChange={vi.fn()}
        // 24.5 hours: the boundary crossed with NO data change.
        now={new Date("2026-08-08T09:30:00Z")}
      />,
    );
    expect(screen.getByText(/closes free-form replies/)).toBeDefined();
  });

  it("the 5s detail poll alone carries the advisory over the boundary — no data change, no memo freeze", async () => {
    // The load-bearing composition fact this test pins: `useConversation`
    // preserves the row's object REFERENCE when a poll answers identical
    // data, so the advisory cannot ride a data change — only the
    // poll's own re-render refreshes the wall-clock estimate. Wrapping
    // the workbench's advisory computation in a useMemo keyed on
    // [detail.conversation] — a plausible "cleanup" — freezes the warning
    // forever on a quiet conversation, and THIS test is what fails.
    const SEED = new Date("2026-08-08T12:00:00Z");
    // Explicit clock seed: the boundary math must not ride vitest's
    // toFake defaults.
    vi.useFakeTimers({ now: SEED });
    try {
      const staleRow = row({
        // 10 seconds inside the window at mount; the poll ticks cross it.
        lastCustomerMessageAt: timestampFromDate(
          new Date(SEED.getTime() - (24 * 60 * 60 * 1000 - 10_000)),
        ),
      });
      const client = createMockStigmer({
        getConversation: vi.fn().mockResolvedValue(staleRow),
      });
      render(
        <ConversationsWorkbench org="acme" selected={SELECTED} onSelectionChange={vi.fn()} />,
        { wrapper: wrapper(client) },
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByLabelText("Reply to the customer")).toBeDefined();
      expect(screen.queryByText(/closes free-form replies/)).toBeNull();

      // Three detail-poll ticks, every answer the SAME row object.
      await advanceInSlices(15_000);
      expect(screen.getByText(/closes free-form replies/)).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("disables the composer on Slack with the honest reason", async () => {
    const client = createMockStigmer({
      list: vi.fn().mockResolvedValue({ entries: [slackChannel()], nextPageToken: "" }),
      listConversations: vi.fn().mockResolvedValue({
        entries: [row({ channelId: "chn_sl", conversationKey: "1723012345.678900" })],
        nextPageToken: "",
      }),
      getConversation: vi
        .fn()
        .mockResolvedValue(row({ channelId: "chn_sl", conversationKey: "1723012345.678900" })),
      listTimeline: vi.fn().mockResolvedValue({ entries: [], nextPageToken: "" }),
    });
    render(
      <ConversationsWorkbench
        org="acme"
        selected={{ channelId: "chn_sl", conversationKey: "1723012345.678900" }}
        onSelectionChange={vi.fn()}
      />,
      { wrapper: wrapper(client) },
    );

    await waitFor(() =>
      expect(
        screen.getByText(/Staff replies aren't available on Slack channels yet/),
      ).toBeDefined(),
    );
    expect(screen.queryByLabelText("Reply to the customer")).toBeNull();
  });
});
