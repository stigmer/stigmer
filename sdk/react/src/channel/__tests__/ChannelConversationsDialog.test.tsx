/**
 * The channel's Conversations dialog: the conversations a channel served
 * (its visitors' or its Slack or WhatsApp runtime's sessions), each with
 * its subject, external user and session link, the version it ran when
 * the host names versions, its activity in the inbox's compact words, and
 * the empty and refused reads. Its words say conversations throughout.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { ChannelConversationsDialog } from "../ChannelConversationsDialog";

const CHANNEL = {
  metadata: { id: "chn_1", org: "acme", name: "Leftbin Slack", slug: "leftbin-slack" },
  spec: { enabled: true },
} as unknown as Channel;

function makeChannelSession(id: string, subject: string, externalUser?: string, versionHash = "") {
  return {
    status: { agentVersionHash: versionHash },
    metadata: {
      id,
      org: "acme",
      labels: {
        "stigmer.ai/channel-id": "chn_1",
        ...(externalUser
          ? { "stigmer.ai/channel-external-user-key": externalUser }
          : {}),
      },
    },
    spec: { subject },
  };
}

function renderDialog(
  listByChannel: (input: unknown) => Promise<unknown>,
  props?: { sessionHref?: (id: string) => string; versionName?: (hash: string) => string },
) {
  const client = { session: { listByChannel } } as never;
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={client}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  }
  return render(
    <ChannelConversationsDialog
      open
      onOpenChange={vi.fn()}
      channel={CHANNEL}
      modal={false}
      {...props}
    />,
    { wrapper: Wrapper },
  );
}

describe("ChannelConversationsDialog", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("lists conversations with subject, external user, and session links", async () => {
    const listByChannel = vi.fn().mockResolvedValue({
      entries: [
        makeChannelSession("ses_1", "What is a skill?", "U0AB12CD3"),
        makeChannelSession("ses_2", "Deploy help"),
      ],
      nextPageToken: "",
    });

    renderDialog(listByChannel, { sessionHref: (id) => `/sessions/${id}` });

    await waitFor(() =>
      expect(screen.getByText("What is a skill?")).toBeDefined(),
    );
    expect(screen.getByText("U0AB12CD3")).toBeDefined();

    const link = screen.getByRole("link", { name: /What is a skill\?/ });
    expect(link.getAttribute("href")).toBe("/sessions/ses_1");
  });

  it("renders rows without links when the host provides no session route", async () => {
    const listByChannel = vi.fn().mockResolvedValue({
      entries: [makeChannelSession("ses_1", "What is a skill?", "U0AB12CD3")],
      nextPageToken: "",
    });

    renderDialog(listByChannel);

    await waitFor(() =>
      expect(screen.getByText("What is a skill?")).toBeDefined(),
    );
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("titles itself Conversations, says whose and in what order, with no version promised when the host names none, and falls back to Untitled conversation", async () => {
    // The contract's own word for what listByChannel returns, chat links' included.
    const listByChannel = vi.fn().mockResolvedValue({
      entries: [makeChannelSession("ses_1", "")],
      nextPageToken: "",
    });

    renderDialog(listByChannel);

    expect(screen.getByRole("heading", { name: "Conversations" })).toBeDefined();
    expect(
      screen.getByText(
        "The conversations in Leftbin Slack, newest first. Only the ones you may read are listed.",
      ),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Close conversations" })).toBeDefined();
    await waitFor(() => expect(screen.getByText("Untitled conversation")).toBeDefined());
    expect(screen.queryByText(/session/i)).toBeNull();
  });

  it("says the version each conversation ran, by the host's names, promising it in its description, and none for one that recorded none", async () => {
    const V7 = "7".repeat(64);
    const listByChannel = vi.fn().mockResolvedValue({
      entries: [
        makeChannelSession("ses_1", "Close the month", "U0AB12CD3", V7),
        makeChannelSession("ses_2", "Deploy help", undefined, V7),
        makeChannelSession("ses_3", "Earlier question"),
      ],
      nextPageToken: "",
    });

    renderDialog(listByChannel, { versionName: (hash) => (hash === V7 ? "Version 7" : "an older version") });

    expect(
      screen.getByText(
        "The conversations in Leftbin Slack, newest first, each on the version it ran. Only the ones you may read are listed.",
      ),
    ).toBeDefined();
    await waitFor(() => expect(screen.getByText("U0AB12CD3 \u00b7 on version 7")).toBeDefined());
    expect(screen.getByText("on version 7")).toBeDefined();
    const before = screen.getByText("Earlier question").closest("li") as HTMLElement;
    expect(before.textContent).not.toContain("version");
  });

  it("says no version when the host names none", async () => {
    const listByChannel = vi.fn().mockResolvedValue({
      entries: [makeChannelSession("ses_1", "Close the month", undefined, "7".repeat(64))],
      nextPageToken: "",
    });

    renderDialog(listByChannel);

    await waitFor(() => expect(screen.getByText("Close the month")).toBeDefined());
    expect(screen.queryByText(/on version/)).toBeNull();
  });

  it("formats activity in the shared compact style, matching the inbox", async () => {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000);
    const listByChannel = vi.fn().mockResolvedValue({
      entries: [
        {
          ...makeChannelSession("ses_1", "Deploy help"),
          status: {
            audit: { statusAudit: { updatedAt: timestampFromDate(fiveMinutesAgo) } },
          },
        },
      ],
      nextPageToken: "",
    });

    renderDialog(listByChannel);

    // The shared helper's compact single-unit style ("5m"), not the
    // retired local formatter's "5m ago" — one time vocabulary across
    // the channel dialog and the conversations inbox.
    await waitFor(() => expect(screen.getByText("5m")).toBeDefined());
    expect(screen.queryByText("5m ago")).toBeNull();
  });

  it("shows the empty state when nobody has messaged the channel", async () => {
    renderDialog(vi.fn().mockResolvedValue({ entries: [], nextPageToken: "" }));

    await waitFor(() =>
      expect(screen.getByText("No conversations yet")).toBeDefined(),
    );
    expect(screen.getByText("When someone messages this channel, their conversations appear here.")).toBeDefined();
  });

  it("surfaces a denial verbatim (caller cannot view the channel)", async () => {
    renderDialog(
      vi.fn().mockRejectedValue(new Error("unauthorized to list channel conversations")),
    );

    await waitFor(() =>
      expect(
        screen.getByText(/unauthorized to list channel conversations/),
      ).toBeDefined(),
    );
  });
});
