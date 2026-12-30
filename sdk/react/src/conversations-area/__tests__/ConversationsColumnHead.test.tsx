/**
 * Pins the head of Conversations' left column and the rule that picks a
 * plain address's list. The head: its heading at the level asked, New
 * session through the host's link, the switch always Yours then From
 * channels (the halves never trade places), the badge's count with a name
 * that says what it counts, and the line saying who can see the list, drawn
 * only once a list is chosen. The rule: a named list is followed; with none
 * named it waits for the count's first answer, opens From channels when a
 * conversation wants a person and Yours otherwise, and never flips when the
 * count changes later. The console's addresses name their lists the same
 * way in every host.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, renderHook } from "@testing-library/react";
import {
  ConversationsColumnHead,
  conversationsListForAddress,
  useConversationsListChoice,
  type ConversationsList,
  type ConversationsListChoiceCount,
} from "../ConversationsColumnHead";
import type { RenderSidebarLink } from "../../sidebar/types";

afterEach(cleanup);

const anchor: RenderSidebarLink = ({ id, href, className, children }) => (
  <a href={href} data-row-id={id} className={className}>
    {children}
  </a>
);

function head(props: Partial<Parameters<typeof ConversationsColumnHead>[0]> = {}) {
  const onListChange = vi.fn();
  render(<ConversationsColumnHead list="yours" onListChange={onListChange} renderLink={anchor} {...props} />);
  return { onListChange };
}

describe("ConversationsColumnHead", () => {
  it("heads the page with Conversations and starts a session through the host's link", () => {
    head();
    expect(screen.getByRole("heading", { level: 1, name: "Conversations" })).toBeTruthy();
    const link = screen.getByRole("link", { name: "New session" });
    expect(link.getAttribute("href")).toBe("/");
    expect(link.getAttribute("data-row-id")).toBe("new-session");
  });

  it("drops to a second-level heading when the open item carries the page's own", () => {
    head({ headingLevel: 2 });
    expect(screen.getByRole("heading", { level: 2, name: "Conversations" })).toBeTruthy();
  });

  it("keeps Yours first and From channels second, whichever is chosen", () => {
    head({ list: "channels", channelsBadgeCount: 3 });
    const halves = screen.getAllByRole("radio");
    expect(halves.map((h) => h.textContent)).toEqual(["Yours", "From channels · 3"]);
    expect(halves[1].getAttribute("aria-checked")).toBe("true");
  });

  it("names the badge's meaning and caps the visible count at 99+", () => {
    head({ channelsBadgeCount: 1 });
    expect(screen.getByRole("radio", { name: "From channels, 1 conversation needs a person" })).toBeTruthy();
    cleanup();
    head({ channelsBadgeCount: 140 });
    expect(screen.getByRole("radio", { name: "From channels, 140 conversations need a person" }).textContent).toBe(
      "From channels · 99+",
    );
  });

  it("says who can see each list", () => {
    head({ list: "yours" });
    expect(screen.getByText("Only you can see your sessions.")).toBeTruthy();
    cleanup();
    head({ list: "channels" });
    expect(
      screen.getByText(
        "Your customers' chats on Slack, WhatsApp and chat links. Everyone who watches the channel sees them.",
      ),
    ).toBeTruthy();
  });

  it("presses no half and says nothing about who sees while the list is still being chosen", () => {
    head({ list: null });
    for (const half of screen.getAllByRole("radio")) expect(half.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText("Only you can see your sessions.")).toBeNull();
  });

  it("reports a press on the other half, and nothing for the half already shown", () => {
    const { onListChange } = head({ list: "yours" });
    fireEvent.click(screen.getByRole("radio", { name: "Yours" }));
    expect(onListChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "From channels" }));
    expect(onListChange).toHaveBeenCalledWith("channels");
  });

  it("fills the column with the switch, each half an equal share", () => {
    head();
    expect(screen.getByRole("radiogroup", { name: "Which conversations" }).className).toContain("stg:w-full");
    expect(screen.getByRole("radio", { name: "Yours" }).className).toContain("stg:flex-1");
  });
});

describe("useConversationsListChoice", () => {
  function choose(named: ConversationsList | null, count: ConversationsListChoiceCount) {
    return renderHook(({ n, c }) => useConversationsListChoice(n, c), { initialProps: { n: named, c: count } });
  }

  it("follows the list the address names, whatever the count", () => {
    const { result } = choose("yours", { count: 4, isLoading: false });
    expect(result.current).toBe("yours");
  });

  it("chooses nothing until the count's first answer", () => {
    const { result } = choose(null, { count: 0, isLoading: true });
    expect(result.current).toBeNull();
  });

  it("opens From channels when a conversation wants a person, and Yours when none does", () => {
    expect(choose(null, { count: 2, isLoading: false }).result.current).toBe("channels");
    expect(choose(null, { count: 0, isLoading: false }).result.current).toBe("yours");
  });

  it("never flips once chosen: a count that arrives later only lights the badge", () => {
    const { result, rerender } = choose(null, { count: 0, isLoading: true });
    rerender({ n: null, c: { count: 0, isLoading: false } });
    expect(result.current).toBe("yours");
    rerender({ n: null, c: { count: 5, isLoading: false } });
    expect(result.current).toBe("yours");
  });

  it("goes back to its own choice when the address stops naming a list", () => {
    const { result, rerender } = choose(null, { count: 1, isLoading: false });
    expect(result.current).toBe("channels");
    rerender({ n: "yours", c: { count: 1, isLoading: false } });
    expect(result.current).toBe("yours");
    rerender({ n: null, c: { count: 0, isLoading: false } });
    expect(result.current).toBe("channels");
  });
});

describe("conversationsListForAddress", () => {
  it("names Yours for a new session and a session, whatever the query says", () => {
    expect(conversationsListForAddress("/", "")).toBe("yours");
    expect(conversationsListForAddress("/sessions/ses_1", "?list=channels")).toBe("yours");
  });

  it("names From channels for a channel conversation", () => {
    expect(conversationsListForAddress("/conversations/chn_1/k", "")).toBe("channels");
  });

  it("follows ?list= on a plain address, and names nothing without one or with a stray value", () => {
    expect(conversationsListForAddress("/conversations", "?list=yours")).toBe("yours");
    expect(conversationsListForAddress("/conversations/", "list=channels")).toBe("channels");
    expect(conversationsListForAddress("/conversations", "")).toBeNull();
    expect(conversationsListForAddress("/conversations", "?list=all")).toBeNull();
  });
});
