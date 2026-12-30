/**
 * Pins the desktop From channels half's wiring: the route names the selected
 * conversation, a selection change navigates the hash router (leaving one
 * returns to this list by name), the route takes the area's column head
 * from the layout above it and draws it above the list, the header mounts the CHANNEL's access dialog (participant grants are per channel,
 * never per conversation), and a channel links to its agent's Channels tab.
 * The workbench itself is pinned in @stigmer/react-sdk.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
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
  workbench: [] as WorkbenchProps[],
  access: [] as Array<Record<string, unknown>>,
}));

const CHANNEL = { metadata: { name: "Support line", slug: "support" } };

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

import ChannelConversationsRoute from "../conversations/ChannelConversations";
import type { ConversationsOutletContext } from "../conversations/ConversationsArea";

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <span data-testid="location">{pathname + search}</span>;
}

/** What the Conversations area's layout hands its From channels routes. */
const AREA: ConversationsOutletContext = { listHeader: <h1>Conversations</h1> };

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Outlet context={AREA} />}>
          <Route path="/conversations" element={<ChannelConversationsRoute />} />
          <Route path="/conversations/:channelId/:key" element={<ChannelConversationsRoute />} />
        </Route>
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  page.workbench.length = 0;
  page.access.length = 0;
});

describe("desktop ChannelConversations", () => {
  it("draws the area's column head above the list", () => {
    renderAt("/conversations");
    expect(screen.getByRole("heading", { level: 1, name: "Conversations" })).toBeTruthy();
  });

  it("selects the conversation its route names and mounts that channel's access dialog", () => {
    renderAt(`/conversations/${encodeURIComponent("chn_1")}/${encodeURIComponent("wa:+15550100")}`);

    const props = page.workbench.at(-1);
    expect(props?.org).toBe("org_acme");
    expect(props?.selected).toEqual({ channelId: "chn_1", conversationKey: "wa:+15550100" });
    expect(page.access.at(-1)).toMatchObject({
      label: "Channel access",
      resource: {
        kind: ApiResourceKind.channel,
        kindString: "channel",
        id: "chn_1",
        org: "org_acme",
        name: "Support line",
      },
    });
  });

  it("mounts no access dialog until a conversation is selected", () => {
    renderAt("/conversations");

    expect(page.workbench.at(-1)?.selected).toBeNull();
    expect(page.access).toEqual([]);
  });

  it("navigates to the selected conversation and back to this list by name", () => {
    renderAt("/conversations");

    act(() => page.workbench.at(-1)?.onSelectionChange({ channelId: "ach/2", conversationKey: "k 1" }));
    expect(screen.getByTestId("location").textContent).toBe("/conversations/ach%2F2/k%201");

    act(() => page.workbench.at(-1)?.onSelectionChange(null));
    expect(screen.getByTestId("location").textContent).toBe("/conversations?list=channels");
  });

  it("links a channel to its agent's Channels tab, and an agentless channel nowhere", () => {
    renderAt("/conversations");
    const href = page.workbench.at(-1)?.channelHref;

    expect(href?.({ spec: { agentRef: { org: "", slug: "helper" } } })).toBe("#/library/agents/acme/helper?tab=channels");
    expect(href?.({ spec: { agentRef: { org: "other", slug: "helper" } } })).toBe("#/library/agents/other/helper?tab=channels");
    // A stored reference names its org by id; the link carries the slug.
    expect(href?.({ spec: { agentRef: { org: "org_acme", slug: "helper" } } })).toBe(
      "#/library/agents/acme/helper?tab=channels",
    );
    expect(href?.({ spec: {} })).toBeNull();
    // An agent deleted since the channel was made comes back with no slug.
    expect(href?.({ spec: { agentRef: { org: "org_acme", slug: "", id: "agt_gone" } } })).toBeNull();
  });
});
