/**
 * Proves <AgentChat>'s `rememberSession` (stigmer/stigmer#4011): off, the
 * chat stores and reads nothing; on, the conversation a tab was showing is
 * there after a reload, once the server says this person may open it. Pins
 * every answer that read can give (opened, gone, somebody else's, not an
 * id, no sign-in, no connection), that a new conversation forgets the last
 * one, that a host's own conversation wins, that the server draws the
 * launcher and no message box shows before the conversation does, that the
 * popup doesn't announce an answer already read, and that two chats for one
 * agent don't move each other.
 *
 * A reload is the chat unmounted and mounted again over the same tab
 * storage. The two session views are probes, covered by their own tests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { useContext, type ReactNode } from "react";
import { StigmerError } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import type { ChatActivity } from "../chat-activity";

type Launcher = { readonly onSessionCreated: (id: string) => void };
const launcher: { current: Launcher | null } = { current: null };
vi.mock("../../session/NewSessionViewer", () => ({
  NewSessionViewer: (props: Launcher) => {
    launcher.current = props;
    return <div data-testid="new-chat" />;
  },
}));

const reporter: { current: ((activity: ChatActivity) => void) | null } = { current: null };
vi.mock("../../session/SessionViewer", async () => {
  const { ChatActivityReporterContext } = await import("../chat-activity");
  return {
    SessionViewer: ({ sessionId }: { sessionId: string }) => {
      reporter.current = useContext(ChatActivityReporterContext);
      return <div data-testid="conversation">{sessionId}</div>;
    },
  };
});

vi.mock("../../agent/useAgent", () => ({
  useAgent: () => ({ agent: { metadata: { name: "Billing agent" } }, isLoading: false, isRefetching: false, error: null, refetch: () => {} }),
}));

import { AgentChat, type AgentChatProps } from "../AgentChat";

const getSession = vi.fn(async (id: string): Promise<unknown> => ({ metadata: { id } }));
const client = { session: { get: getSession } };

function Provider({ children }: { readonly children: ReactNode }) {
  return <StigmerContext.Provider value={client as never}>{children}</StigmerContext.Provider>;
}
function chat(props: Partial<AgentChatProps> = {}) {
  return (
    <Provider>
      <AgentChat agent="acme/billing-agent" rememberSession {...props} />
    </Provider>
  );
}
const refused = (code: ConstructorParameters<typeof StigmerError>[0]) => async () => {
  throw new StigmerError(code, code, 0);
};
/** Shows a conversation, then takes the chat away, as closing the page does. */
async function talkThenLeave(props: Partial<AgentChatProps> = {}, id = "ses_1") {
  const { unmount } = render(chat(props));
  act(() => launcher.current!.onSessionCreated(id));
  await screen.findByTestId("conversation");
  unmount();
}
const ended = (runId: string): ChatActivity => ({ kind: "ended", runId, phase: "completed", filesMade: 0 });

beforeEach(() => {
  window.sessionStorage.clear();
  getSession.mockReset();
  getSession.mockImplementation(async (id: string) => ({ metadata: { id } }));
  reporter.current = null;
});
afterEach(cleanup);

describe("AgentChat's rememberSession", () => {
  it("is off unless asked for: nothing is stored, and a reload starts a new chat", async () => {
    await talkThenLeave({ rememberSession: undefined });
    expect(window.sessionStorage.length).toBe(0);
    render(chat({ rememberSession: undefined }));
    expect(screen.getByTestId("new-chat")).toBeTruthy();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("shows the same conversation after a reload, asking once, and tells the host", async () => {
    await talkThenLeave();
    const onSessionChange = vi.fn();
    render(chat({ onSessionChange }));
    // Neither the new chat nor its box shows while the server is asked.
    expect(screen.queryByTestId("new-chat")).toBeNull();
    expect((await screen.findByTestId("conversation")).textContent).toBe("ses_1");
    expect(getSession.mock.calls).toEqual([["ses_1"]]);
    expect(onSessionChange.mock.calls).toEqual([["ses_1"]]);
  });

  it("asks nothing when there is nothing to reopen", () => {
    render(chat());
    expect(screen.getByTestId("new-chat")).toBeTruthy();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("forgets the conversation when the person starts a new one", async () => {
    const { unmount } = render(chat({ variant: "panel" }));
    act(() => launcher.current!.onSessionCreated("ses_1"));
    await screen.findByTestId("conversation");
    act(() => screen.getByRole("button", { name: "New conversation" }).click());
    expect(screen.getByTestId("new-chat")).toBeTruthy();
    unmount();

    render(chat({ variant: "panel" }));
    expect(screen.getByTestId("new-chat")).toBeTruthy();
    expect(getSession).not.toHaveBeenCalled();
  });

  it.each(["not-found", "permission-denied", "invalid-argument"] as const)(
    "starts a new chat, and forgets the conversation, when the server answers %s",
    async (code) => {
      await talkThenLeave();
      getSession.mockImplementation(refused(code));
      const onSessionChange = vi.fn();
      render(chat({ onSessionChange }));
      expect(await screen.findByTestId("new-chat")).toBeTruthy();
      expect(window.sessionStorage.length).toBe(0);
      expect(onSessionChange).not.toHaveBeenCalled();
    },
  );

  it("starts a new chat but keeps the conversation when no sign-in reached Stigmer", async () => {
    await talkThenLeave();
    getSession.mockImplementationOnce(refused("unauthenticated"));
    const { unmount } = render(chat());
    expect(await screen.findByTestId("new-chat")).toBeTruthy();
    unmount();
    render(chat());
    expect((await screen.findByTestId("conversation")).textContent).toBe("ses_1");
  });

  it.each([
    ["the server can't be reached", refused("unavailable")],
    ["the read fails some other way", async () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("opens the conversation when %s, whose view offers Try again", async (_name, answer) => {
    await talkThenLeave();
    getSession.mockImplementation(answer);
    render(chat());
    expect((await screen.findByTestId("conversation")).textContent).toBe("ses_1");
  });

  it("leaves a host's own conversation alone, reading and writing nothing", async () => {
    await talkThenLeave();
    const stored = JSON.stringify({ ...window.sessionStorage });
    const { unmount } = render(chat({ sessionId: null }));
    expect(screen.getByTestId("new-chat")).toBeTruthy();
    unmount();
    render(chat({ defaultSessionId: "ses_7" }));
    expect((await screen.findByTestId("conversation")).textContent).toBe("ses_7");
    expect(getSession).not.toHaveBeenCalled();
    expect(JSON.stringify({ ...window.sessionStorage })).toBe(stored);
  });

  it("keeps the last answer the person read, so the closed popup doesn't announce it again", async () => {
    const { unmount } = render(chat({ variant: "popup", defaultOpen: true }));
    act(() => launcher.current!.onSessionCreated("ses_1"));
    await screen.findByTestId("conversation");
    act(() => reporter.current!(ended("run_1")));
    unmount();

    render(chat({ variant: "popup" }));
    await waitFor(() => expect(document.querySelector("[data-testid=conversation]")).not.toBeNull());
    act(() => reporter.current!(ended("run_1")));
    expect(screen.getByRole("button", { name: "Open the chat with Billing agent" })).toBeTruthy();
    act(() => reporter.current!(ended("run_2")));
    expect(screen.getByRole("button", { name: /^Open the chat\. Billing agent: Done/ })).toBeTruthy();
  });

  it("isn't moved by another chat for the same agent on the page", async () => {
    const first = render(chat());
    const second = render(chat());
    act(() => launcher.current!.onSessionCreated("ses_2"));
    await screen.findByTestId("conversation");
    first.rerender(chat());
    second.rerender(chat());
    expect(screen.getAllByTestId("conversation")).toHaveLength(1);
    expect(screen.getAllByTestId("new-chat")).toHaveLength(1);
  });

  it("hydrates what the server drew, then opens the conversation with no new chat in between answers", async () => {
    await talkThenLeave();
    const host = document.createElement("div");
    document.body.append(host);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    host.innerHTML = renderToString(chat());
    expect(host.querySelector("[data-testid=new-chat]")).not.toBeNull();
    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(host, chat());
    });
    await waitFor(() => expect(host.querySelector("[data-testid=conversation]")?.textContent).toBe("ses_1"));
    expect(errors).not.toHaveBeenCalled();
    act(() => root.unmount());
    errors.mockRestore();
    host.remove();
  });
});
