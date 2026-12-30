/**
 * Pins the web From channels half's console concerns: selection lives in
 * the path (`/conversations/<channelId>/<key>`, both segments URI-encoded,
 * and leaving one returns to this list by name), the area's column head is
 * drawn above the list, the header mounts the CHANNEL's access dialog
 * (participant grants are per channel, never per conversation), and a
 * channel links to its agent's Channels tab. The workbench is pinned in
 * @stigmer/react-sdk.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

interface WorkbenchProps {
  org: string;
  selected: { channelId: string; conversationKey: string } | null;
  onSelectionChange: (selection: { channelId: string; conversationKey: string } | null) => void;
  headerAccessory?: (args: { channel: unknown }) => ReactNode;
  channelHref: (channel: unknown) => string | null;
  listHeader?: ReactNode;
}

const page = vi.hoisted(() => ({
  path: "/conversations",
  navigated: [] as string[],
  workbench: [] as WorkbenchProps[],
  access: [] as Array<Record<string, unknown>>,
}));

const CHANNEL = { metadata: { slug: "support" } };

vi.mock("@stigmer/react-sdk", () => ({
  ConversationsWorkbench: (props: WorkbenchProps) => {
    page.workbench.push(props);
    return (
      <>
        {props.listHeader}
        {props.headerAccessory?.({ channel: CHANNEL })}
      </>
    );
  },
  ManageAccessButton: (props: Record<string, unknown>) => {
    page.access.push(props);
    return null;
  },
  useActiveOrgId: () => "org_acme",
  // The person's organizations: org_acme reads "acme" in a URL.
  useOrgSlugForId: () => (id: string) => (id === "org_acme" ? "acme" : id),
}));

vi.mock("@/domain/_shared/navigation/app-navigation", () => ({
  useAppNavigation: () => ({
    currentPath: page.path,
    navigate: (to: string) => page.navigated.push(to),
  }),
}));

import { ChannelConversations } from "../ChannelConversations";

beforeEach(() => {
  page.path = "/conversations";
  page.navigated.length = 0;
  page.workbench.length = 0;
  page.access.length = 0;
});

describe("web ChannelConversations", () => {
  it("draws the area's column head above the list", () => {
    render(<ChannelConversations listHeader={<h1>Conversations</h1>} />);
    expect(screen.getByRole("heading", { level: 1, name: "Conversations" })).toBeTruthy();
  });

  it("reads the selection from the path and mounts that channel's access dialog", () => {
    page.path = `/conversations/${encodeURIComponent("chn_1")}/${encodeURIComponent("1712.0001")}/`;
    render(<ChannelConversations />);

    expect(page.workbench.at(-1)?.selected).toEqual({ channelId: "chn_1", conversationKey: "1712.0001" });
    expect(page.access.at(-1)).toMatchObject({
      label: "Channel access",
      resource: {
        kind: ApiResourceKind.channel,
        kindString: "channel",
        id: "chn_1",
        org: "org_acme",
        name: "support",
      },
    });
  });

  it("has no selection and no access dialog on the inbox path", () => {
    render(<ChannelConversations />);

    expect(page.workbench.at(-1)?.selected).toBeNull();
    expect(page.access).toEqual([]);
  });

  it("writes a selection change into the path, encoded, and leaves one for this list by name", () => {
    render(<ChannelConversations />);

    page.workbench.at(-1)?.onSelectionChange({ channelId: "ach/2", conversationKey: "k 1" });
    page.workbench.at(-1)?.onSelectionChange(null);

    expect(page.navigated).toEqual(["/conversations/ach%2F2/k%201", "/conversations?list=channels"]);
  });

  it("links a channel to its agent's Channels tab, and an agentless channel nowhere", () => {
    render(<ChannelConversations />);
    const href = page.workbench.at(-1)?.channelHref;

    expect(href?.({ spec: { agentRef: { org: "", slug: "helper" } } })).toBe("/library/agents/acme/helper?tab=channels");
    // A stored reference names its org by id; the link carries the slug.
    expect(href?.({ spec: { agentRef: { org: "org_acme", slug: "helper" } } })).toBe(
      "/library/agents/acme/helper?tab=channels",
    );
    expect(href?.({ spec: {} })).toBeNull();
    // An agent deleted since the channel was made comes back with no slug.
    expect(href?.({ spec: { agentRef: { org: "org_acme", slug: "", id: "agt_gone" } } })).toBeNull();
  });
});
