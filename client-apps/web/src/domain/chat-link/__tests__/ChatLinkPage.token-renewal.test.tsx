// ---------------------------------------------------------------------------
// ChatLinkPage through a member's token renewal (stigmer#3691)
//
// A signed-in member chats on their own token, which arrives once their
// stored session is read and is renewed while they type. The page acts for
// them through one client: the chat's first read already carries the token,
// and a renewal leaves the chat standing, with what is typed in it.
//
// The kit's chat is the real one here (ChatLinkPage.test.tsx stands a probe
// in its place), over the real SDK client. Only the API is stubbed: it has no
// public chat at this link, and answers the member's read with the agent.
// ---------------------------------------------------------------------------

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { ChannelAgentProfileSchema } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { answer, fakeApi, refusal } from "@/__test-utils__/fake-api";
import { AuthContext } from "@/auth/context";
import type { AuthState } from "@/auth/types";
import ChatLinkPage from "../ChatLinkPage";

vi.mock("@/config/env", () => ({
  getApiBaseUrl: () => "https://api.example.test",
}));
vi.mock("@/domain/_shared/hooks/useStaticRouteParam", () => ({
  useStaticRouteParam: () => "chn_01j9z3k8f2q4m6n7p8r9s0t1v2",
}));
vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

const TYPED = "Please check the invoice from";

let api: ReturnType<typeof fakeApi>;

beforeEach(() => {
  api = fakeApi({
    getAgentProfile: () => refusal(Code.NotFound),
    getAgentProfileForMember: () =>
      answer(
        ChannelAgentProfileSchema,
        create(ChannelAgentProfileSchema, {
          org: "org_acme",
          slug: "support",
          name: "Support",
          agentRef: {
            kind: ApiResourceKind.agent,
            org: "org_acme",
            slug: "support-bot",
          },
        }),
      ),
  });
  vi.stubGlobal("fetch", api.fetch);
});

afterEach(() => vi.unstubAllGlobals());

/** The page for a member: before their stored session is read, then on a token. */
function page(accessToken: string | null) {
  const session: AuthState = {
    isAuthenticated: accessToken !== null,
    isLoading: accessToken === null,
    user: null,
    accessToken,
    login: () => {},
    logout: () => {},
  };
  return (
    <AuthContext.Provider value={session}>
      <ChatLinkPage />
    </AuthContext.Provider>
  );
}

describe("a signed-in member's hosted chat", () => {
  it("reads the agent on the member's token, and stays as it is when the token is renewed", async () => {
    const { rerender } = render(page(null));
    // The link's public answer comes first here, so the chat and the token
    // arrive in one render.
    await act(() => new Promise<void>((answered) => setTimeout(answered)));
    rerender(page("token-1"));
    const message =
      await screen.findByPlaceholderText<HTMLTextAreaElement>("Ask anything…");
    fireEvent.change(message, { target: { value: TYPED } });

    await act(async () => rerender(page("token-2")));

    expect(
      screen.queryByPlaceholderText("Ask anything…"),
      "the chat was taken down",
    ).toBe(message);
    expect(message.value).toBe(TYPED);
    expect(
      api.calls.filter((call) => call.rpc === "getAgentProfileForMember"),
    ).toEqual([
      { rpc: "getAgentProfileForMember", authorization: "Bearer token-1" },
    ]);
  });
});
