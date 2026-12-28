// ChatLinkCard: one chat link's card in an agent's Channels tab. Pins what
// the card shows (one line saying who it's for and who made it when, never
// its path or token, and Active, in the ready colour the theme contract
// measures as text, or Paused, an omitted audience read as the
// organization's), its Conversations (on a public link the edition serves) and Copy link, what Copy link copies (the tokened URL on a
// public link, the clean URL on an organization link, the relative
// /chat/<channel id> when the host builds no URL, and no Copy link at all
// when the host knows no address), that its switch
// changes `spec.enabled` alone on the card's own channel, that Reset link
// rotates the card's own channel and only on a public link, that off
// Stigmer Cloud a public link made earlier says its visitors can't get in,
// and that the switch and menu follow the viewer's permissions. The list around it, its
// count, empty state, create, edit and delete flows, is pinned in
// ChannelsPanel.test.tsx.

import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { ReactNode } from "react";
import { ChannelAudience } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/spec_pb";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { sentUpdate } from "../../internal/__tests__/sent-update";
import type { DeploymentMode } from "@stigmer/client";
import { DeploymentModeContext, StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { openMenu } from "../../__tests__/helpers/open-menu";
import { toast } from "../../feedback/toast";
import { ChatLinkCard, type ChatLinkCardProps } from "../ChatLinkCard";

// Toasts are visual feedback owned by the feedback module; keep them inert.
vi.mock("../../feedback/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

beforeAll(() => {
  // Base UI's menu positioner observes its anchor; happy-dom lacks
  // ResizeObserver, so provide a no-op shim.
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
  }
});

afterEach(() => {
  cleanup();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

interface MockOverrides {
  update?: (resource: Channel, paths: string[]) => Promise<unknown>;
  rotateLink?: (input: unknown) => Promise<unknown>;
  /** Per-relation authorization; every relation is allowed when omitted. */
  checkPermission?: (relation: string) => boolean;
}

function createMockStigmer(overrides: MockOverrides = {}) {
  return {
    channel: {
      update: overrides.update ?? vi.fn().mockResolvedValue({}),
      rotateLink: overrides.rotateLink ?? vi.fn().mockResolvedValue({}),
    },
    grant: {
      checkMyPermission: vi
        .fn()
        .mockImplementation((input: { relation: string }) =>
          Promise.resolve({
            isAuthorized: overrides.checkPermission
              ? overrides.checkPermission(input.relation)
              : true,
          }),
        ),
    },
  } as never;
}

function Providers({ client, mode = "cloud", children }: { client: unknown; mode?: DeploymentMode; children: ReactNode }) {
  return (
    <DeploymentModeContext.Provider value={mode}>
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={client as never}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    </DeploymentModeContext.Provider>
  );
}

function makeChatLink(overrides?: {
  id?: string;
  name?: string;
  enabled?: boolean;
  audience?: ChannelAudience;
  allowedOrigins?: string[];
  linkToken?: string;
  /** Who made it and when, as the server stamps it. */
  made?: { readonly by?: string; readonly at?: Date };
}): Channel {
  const made = overrides?.made;
  return {
    metadata: {
      id: overrides?.id ?? "chn_1",
      org: "acme",
      slug: "support-agent",
      name: overrides?.name ?? "Support Agent",
    },
    spec: {
      agentRef: { org: "acme", slug: "support-agent" },
      enabled: overrides?.enabled ?? true,
      type: {
        case: "web",
        value: {
          // A public link unless the case says otherwise; `audience: undefined`
          // leaves it unset, the omitted case.
          ...(overrides !== undefined && "audience" in overrides
            ? overrides.audience !== undefined && { audience: overrides.audience }
            : { audience: ChannelAudience.public }),
          ...(overrides?.allowedOrigins && { allowedOrigins: overrides.allowedOrigins }),
        },
      },
    },
    status: {
      ...(overrides?.linkToken !== undefined ? { typeStatus: { case: "web", value: { linkToken: overrides.linkToken } } } : {}),
      ...(made !== undefined
        ? {
            audit: {
              specAudit: {
                ...(made.by !== undefined ? { createdBy: { id: "ida_ada", displayName: made.by } } : {}),
                ...(made.at !== undefined ? { createdAt: timestampFromDate(made.at) } : {}),
              },
            },
          }
        : {}),
    },
  } as unknown as Channel;
}

// A link names the channel by its id alone — never its organization or slug.
const buildChatLinkUrl = (channelId: string) =>
  `https://app.example.com/chat/${channelId}`;

function renderCard(
  client: unknown,
  channel: Channel,
  props: Partial<Omit<ChatLinkCardProps, "channel">> = {},
  mode: DeploymentMode = "cloud",
) {
  const handlers = {
    onEditClick: vi.fn(),
    onDeleteClick: vi.fn(),
    refetch: vi.fn(),
  };
  render(
    <Providers client={client} mode={mode}>
      <ChatLinkCard
        channel={channel}
        buildChatLinkUrl={buildChatLinkUrl}
        {...handlers}
        {...props}
      />
    </Providers>,
  );
  return handlers;
}

function stubClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  return writeText;
}

describe("ChatLinkCard", () => {
  it("says in one line who a public link is for and who made it when, its Active state, and never its path or token", () => {
    renderCard(createMockStigmer(), makeChatLink({ linkToken: "tok123", made: { by: "Ada Lovelace", at: new Date(2026, 4, 2, 12) } }));

    expect(screen.getByRole("group", { name: "Chat link: Support Agent" })).toBeTruthy();
    // The kind is the row's, beside the name; the line doesn't repeat it.
    expect(screen.getByText(/^Anyone with the link · made by Ada Lovelace, May 2(, 2026)?$/)).toBeTruthy();
    expect(screen.queryByText("/chat/chn_1")).toBeNull();
    expect(screen.queryByText(/tok123/)).toBeNull();
    expect(screen.getByText("Active").className.split(" ")).toContain("stg:text-[var(--stgm-status-ready)]");
  });

  it("says when a link was made with no maker, and only who it's for with neither", () => {
    renderCard(createMockStigmer(), makeChatLink({ made: { at: new Date(2026, 4, 2, 12) } }));
    expect(screen.getByText(/^Anyone with the link · made May 2(, 2026)?$/)).toBeTruthy();
    cleanup();
    renderCard(createMockStigmer(), makeChatLink());
    expect(screen.getByText("Anyone with the link")).toBeTruthy();
  });

  it("off Stigmer Cloud, says a public link made earlier can't let its visitors in, and how to fix it", () => {
    renderCard(createMockStigmer(), makeChatLink(), {}, "local");
    expect(screen.getByText("Anyone with the link")).toBeTruthy();
    expect(screen.getByText("This server can\u2019t let its visitors in. Edit it to make it for people signed in.")).toBeTruthy();
  });

  it("says an organization link is for the organization's members who have the link, and a paused link's state", () => {
    renderCard(
      createMockStigmer(),
      makeChatLink({ id: "chn_2", name: "Help Desk", enabled: false, audience: ChannelAudience.org }),
    );

    expect(screen.getByText("The organization\u2019s members who have the link")).toBeTruthy();
    expect(screen.getByText("Paused")).toBeTruthy();
  });

  it("says an organization link on the open-source edition is for people signed in to this server", () => {
    renderCard(createMockStigmer(), makeChatLink({ audience: ChannelAudience.org }), {}, "local");
    expect(screen.getByText("People signed in to this server")).toBeTruthy();
  });

  it("reads a link with no audience as the organization's, never public", () => {
    renderCard(createMockStigmer(), makeChatLink({ audience: undefined }));

    expect(screen.getByText("The organization\u2019s members who have the link")).toBeTruthy();
    expect(screen.queryByText(/Anyone with the link/)).toBeNull();
  });

  it("offers Conversations and Copy link as words under a public link's card, each naming the link for assistive tech", () => {
    const onViewConversations = vi.fn();
    renderCard(createMockStigmer(), makeChatLink(), { onViewConversations }, "cloud");
    const card = screen.getByRole("group", { name: "Chat link: Support Agent" });
    const conversations = within(card).getByRole("button", { name: "Conversations in Support Agent" });
    expect(conversations.textContent).toBe("Conversations");
    expect(conversations.getAttribute("data-cursor-target")).toBe("channel-conversations");
    fireEvent.click(conversations);
    expect(onViewConversations).toHaveBeenCalledTimes(1);
    expect(within(card).getByRole("button", { name: "Copy link for Support Agent" }).textContent).toBe("Copy link");
  });

  it("offers only Copy link on a members' link and on a public link this edition can't serve, whose conversations aren't tied to it", () => {
    const onViewConversations = vi.fn();
    renderCard(createMockStigmer(), makeChatLink({ audience: ChannelAudience.org }), { onViewConversations }, "cloud");
    expect(screen.queryByRole("button", { name: /^Conversations/ })).toBeNull();
    // A link for people signed in is still a link: Copy link on every edition.
    expect(screen.getByRole("button", { name: "Copy link for Support Agent" })).toBeTruthy();
    cleanup();
    renderCard(createMockStigmer(), makeChatLink(), { onViewConversations }, "local");
    expect(screen.queryByRole("button", { name: /^Conversations/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy link for Support Agent" })).toBeTruthy();
  });

  it("offers no Conversations without the host's handler", () => {
    renderCard(createMockStigmer(), makeChatLink());
    expect(screen.queryByRole("button", { name: /^Conversations/ })).toBeNull();
  });

  describe("copy", () => {
    it("copies the tokened URL for a public link", async () => {
      const writeText = stubClipboard();
      renderCard(createMockStigmer(), makeChatLink({ linkToken: "tok123" }));

      fireEvent.click(screen.getByRole("button", { name: "Copy link for Support Agent" }));
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith("https://app.example.com/chat/chn_1?k=tok123"),
      );
    });

    it("copies the clean URL for an organization link", async () => {
      const writeText = stubClipboard();
      renderCard(
        createMockStigmer(),
        makeChatLink({ id: "chn_2", name: "Internal", audience: ChannelAudience.org, linkToken: "tok456" }),
      );

      fireEvent.click(screen.getByRole("button", { name: "Copy link for Internal" }));
      // Org access is gated by membership, not the token — the member link
      // stays clean.
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith("https://app.example.com/chat/chn_2"),
      );
    });

    it("falls back to the relative /chat/<channel id> link when the host builds no URL", async () => {
      const writeText = stubClipboard();
      renderCard(createMockStigmer(), makeChatLink({ linkToken: "tok123" }), {
        buildChatLinkUrl: undefined,
      });

      fireEvent.click(screen.getByRole("button", { name: "Copy link for Support Agent" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("/chat/chn_1?k=tok123"));
    });

    it("is not offered when the host knows no address for the link", () => {
      renderCard(createMockStigmer(), makeChatLink({ linkToken: "tok123" }), { buildChatLinkUrl: null });

      expect(screen.getByRole("switch", { name: "Turn Support Agent off" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Copy link/ })).toBeNull();
    });
  });

  describe("the on/off switch", () => {
    it("pauses by naming spec.enabled alone, on the channel's id", async () => {
      const update = vi.fn().mockResolvedValue({});
      const handlers = renderCard(
        createMockStigmer({ update }),
        makeChatLink({ allowedOrigins: ["https://example.com"] }),
      );

      const toggle = screen.getByRole("switch", { name: "Turn Support Agent off" });
      fireEvent.click(toggle);

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      const sent = sentUpdate<Channel>(update);
      expect(sent.resource.spec?.enabled).toBe(false);
      // The flag alone: the origins and every other field keep their
      // stored values without being sent back.
      expect(sent.paths).toEqual(["spec.enabled"]);
      // Addressed by the card's own id — never a new channel.
      expect(sent.id).toBe("chn_1");
      await waitFor(() => expect(handlers.refetch).toHaveBeenCalledTimes(1));
      expect(toast.success).toHaveBeenCalledWith("Chat link paused");
    });

    it("resumes a paused link", async () => {
      const update = vi.fn().mockResolvedValue({});
      renderCard(createMockStigmer({ update }), makeChatLink({ enabled: false }));

      fireEvent.click(screen.getByRole("switch", { name: "Turn Support Agent on" }));

      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      expect(sentUpdate<Channel>(update).resource.spec?.enabled).toBe(true);
      expect(toast.success).toHaveBeenCalledWith("Chat link resumed");
    });

    it("reports a refused switch and leaves the list as it was", async () => {
      const update = vi.fn().mockRejectedValue(new Error("permission denied"));
      const handlers = renderCard(createMockStigmer({ update }), makeChatLink());

      fireEvent.click(screen.getByRole("switch", { name: "Turn Support Agent off" }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      expect(toast.success).not.toHaveBeenCalled();
      expect(handlers.refetch).not.toHaveBeenCalled();
    });
  });

  describe("the menu", () => {
    it("opens the editor and asks to delete through the panel's handlers", async () => {
      const handlers = renderCard(createMockStigmer(), makeChatLink());

      await openMenu(screen.getByRole("button", { name: "Actions for Support Agent" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
      expect(handlers.onEditClick).toHaveBeenCalledTimes(1);

      await openMenu(screen.getByRole("button", { name: "Actions for Support Agent" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
      expect(handlers.onDeleteClick).toHaveBeenCalledTimes(1);
    });

    it("Reset link rotates the card's own channel", async () => {
      const rotateLink = vi.fn().mockResolvedValue(makeChatLink());
      const handlers = renderCard(createMockStigmer({ rotateLink }), makeChatLink());

      await openMenu(screen.getByRole("button", { name: "Actions for Support Agent" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Reset link" }));

      await waitFor(() => expect(rotateLink).toHaveBeenCalledTimes(1));
      expect((rotateLink.mock.calls[0]![0] as { resourceId: string }).resourceId).toBe("chn_1");
      await waitFor(() => expect(handlers.refetch).toHaveBeenCalledTimes(1));
    });

    it("reports a refused reset and keeps the current link", async () => {
      const rotateLink = vi.fn().mockRejectedValue(new Error("permission denied"));
      const handlers = renderCard(createMockStigmer({ rotateLink }), makeChatLink());

      await openMenu(screen.getByRole("button", { name: "Actions for Support Agent" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Reset link" }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      expect(toast.success).not.toHaveBeenCalled();
      expect(handlers.refetch).not.toHaveBeenCalled();
    });

    it("does not offer Reset link on an organization link (membership gates access, not the token)", async () => {
      renderCard(createMockStigmer(), makeChatLink({ audience: ChannelAudience.org }));

      await openMenu(screen.getByRole("button", { name: "Actions for Support Agent" }));
      expect(screen.getByRole("menuitem", { name: "Edit" })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: "Reset link" })).toBeNull();
    });
  });

  describe("permissions", () => {
    it("hides the switch and the menu entirely when the viewer can neither edit nor delete", async () => {
      renderCard(createMockStigmer({ checkPermission: () => false }), makeChatLink());

      // The card still renders; only its controls collapse away — an empty
      // menu would be worse than none. The permission self-check resolves
      // asynchronously (optimistic-visible first), so wait for the denial.
      expect(screen.getByText("Support Agent")).toBeTruthy();
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull(),
      );
      expect(screen.queryByRole("switch")).toBeNull();
      // Copying needs no permission beyond seeing the card.
      expect(screen.getByRole("button", { name: "Copy link for Support Agent" })).toBeTruthy();
    });

    it("offers only Delete, and no switch, when the viewer can delete but not edit", async () => {
      renderCard(
        createMockStigmer({ checkPermission: (relation) => relation === "can_delete" }),
        makeChatLink(),
      );

      await waitFor(() => expect(screen.queryByRole("switch")).toBeNull());
      await openMenu(screen.getByRole("button", { name: /^Actions for/ }));
      expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "Reset link" })).toBeNull();
    });
  });
});
