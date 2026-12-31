/**
 * The console's side panel: a page's Start session opens the agent's chat
 * beside it as an app's users meet it, Open as a page leads to the new
 * conversation's screen and then to the conversation, the line under it says
 * whose conversation it is, Escape from inside and Close shut it with focus
 * back where it was, and leaving the page it was opened for closes it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { AgentChatProps } from "../../agent-chat/AgentChat";
import type { RenderNavLink } from "../types";
import {
  ConsoleSidePanel,
  ConsoleSidePanelProvider,
  useConsoleSidePanel,
  type ConsoleSidePanelAgent,
} from "../ConsoleSidePanel";

const chatProps: AgentChatProps[] = [];

vi.mock("../../agent-chat/AgentChat.js", async () => {
  const { DialogShell } = await import("../../internal/DialogShell");
  return {
    AgentChat: (props: AgentChatProps) => {
      chatProps.push(props);
      const [count, setCount] = useState(0);
      return (
        <section aria-label="Agent chat">
          <header>
            {props.headerActions}
            <button type="button" onClick={() => props.onOpenChange?.(false)}>
              Close the chat
            </button>
          </header>
          <button type="button" onClick={() => props.onSessionChange?.("ses_7")}>
            Send
          </button>
          <button type="button" onClick={() => setCount(count + 1)}>
            Typed {count}
          </button>
          {/* A composer menu lives in a portal outside the panel; a dialog the chat opens stays inside it. */}
          {createPortal(
            <button type="button" role="menuitem">
              Claude Sonnet 4.6
            </button>,
            document.body,
          )}
          <DialogShell open modal={false} onOpenChange={() => {}} aria-label="Run settings">
            <button type="button">Save the settings</button>
          </DialogShell>
        </section>
      );
    },
  };
});

afterEach(cleanup);
beforeEach(() => {
  chatProps.length = 0;
});

const renderLink: RenderNavLink = ({ id, href, children, active: _active, entry: _entry, ...rest }) => (
  <a key={id} href={href} {...rest}>
    {children}
  </a>
);

const LEDGER: ConsoleSidePanelAgent = { org: "acme", slug: "ledger-reviewer" };
const REFUNDS: ConsoleSidePanelAgent = { org: "acme", slug: "refund-checker" };

function StartSession({ agent, scope }: { agent: ConsoleSidePanelAgent; scope: string }) {
  const { tryAgent } = useConsoleSidePanel();
  return (
    <button type="button" onClick={() => tryAgent(agent, { scope })}>
      Start session with {agent.slug}
    </button>
  );
}

function Shell({ pathname, children }: { pathname: string; children: ReactNode }) {
  return (
    <ConsoleSidePanelProvider>
      <main>{children}</main>
      <ConsoleSidePanel
        pathname={pathname}
        org="org_acme"
        sessionHref={(id) => `/sessions/${id}`}
        newSessionHref={({ org, slug }) => `/?agent=${org}/${slug}`}
        renderLink={renderLink}
      />
    </ConsoleSidePanelProvider>
  );
}

const PAGE = "/library/agents/acme/ledger-reviewer";

function renderPage(pathname = PAGE) {
  const view = render(
    <Shell pathname={pathname}>
      <StartSession agent={LEDGER} scope={PAGE} />
      <StartSession agent={REFUNDS} scope={PAGE} />
    </Shell>,
  );
  return view;
}

function panel() {
  return document.querySelector<HTMLElement>("[data-stgm-side-panel]");
}

describe("ConsoleSidePanel", () => {
  it("draws nothing until a page opens it", () => {
    renderPage();
    expect(panel()).toBeNull();
  });

  it("opens the agent's chat as an app's users meet it, in the person's organization, and takes the focus", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Start session with ledger-reviewer" }));
    expect(chatProps.at(-1)).toMatchObject({ agent: LEDGER, org: "org_acme", variant: "panel", audience: "endUser" });
    expect(document.activeElement).toBe(panel());
    expect(panel()!.className).toContain("stg:w-96");
    expect(panel()!.className).toContain("stg:max-lg:inset-0");
  });

  it("says how the agent is met before the first message, and whose conversation it is after", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Start session with ledger-reviewer" }));
    expect(panel()!.textContent).toContain("As your app's users meet it: its current version and its own settings.");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(panel()!.textContent).toContain("This is one of your sessions: only you can see it. It's in Conversations, under Yours.");
    expect(panel()!.textContent).not.toContain("As your app's users meet it");
  });

  it("opens as a page at the new conversation's screen, then at the conversation once it starts", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Start session with ledger-reviewer" }));
    const link = () => screen.getByRole("link", { name: "Open as a page" });
    expect(link().getAttribute("href")).toBe("/?agent=acme/ledger-reviewer");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(link().getAttribute("href")).toBe("/sessions/ses_7");
  });

  it("closes from the chat's Close, with focus back on the Start session pressed", () => {
    renderPage();
    const start = screen.getByRole("button", { name: "Start session with ledger-reviewer" });
    start.focus();
    fireEvent.click(start);
    fireEvent.click(screen.getByRole("button", { name: "Close the chat" }));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(start);
  });

  it("closes on an Escape from inside it, and leaves one handled already, or pressed on the page, alone", () => {
    renderPage();
    const start = screen.getByRole("button", { name: "Start session with ledger-reviewer" });
    start.focus();
    fireEvent.click(start);

    fireEvent.keyDown(start, { key: "Escape" });
    expect(panel()).not.toBeNull();

    const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    handled.preventDefault();
    act(() => {
      screen.getByRole("button", { name: "Send" }).dispatchEvent(handled);
    });
    expect(panel()).not.toBeNull();

    fireEvent.keyDown(screen.getByRole("button", { name: "Send" }), { key: "Escape" });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(start);
  });

  it("leaves an Escape to a menu the chat portals out of it and to a dialog the chat opens inside it", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Start session with ledger-reviewer" }));

    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Claude Sonnet 4.6" }), { key: "Escape" });
    expect(panel()).not.toBeNull();

    fireEvent.keyDown(screen.getByRole("button", { name: "Save the settings" }), { key: "Escape" });
    expect(panel()).not.toBeNull();
  });

  it("keeps the conversation when the same agent is asked for again, and starts afresh for another", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Start session with ledger-reviewer" }));
    fireEvent.click(screen.getByRole("button", { name: "Typed 0" }));
    fireEvent.click(screen.getByRole("button", { name: "Start session with ledger-reviewer" }));
    expect(screen.getByRole("button", { name: "Typed 1" })).toBeTruthy();
    expect(document.activeElement).toBe(panel());

    fireEvent.click(screen.getByRole("button", { name: "Start session with refund-checker" }));
    expect(screen.getByRole("button", { name: "Typed 0" })).toBeTruthy();
    expect(chatProps.at(-1)).toMatchObject({ agent: REFUNDS });
  });

  it("stays open on the pages under its scope and closes once the address leaves it", () => {
    const list = (pathname: string) => (
      <Shell pathname={pathname}>
        <StartSession agent={LEDGER} scope="/library/agents" />
      </Shell>
    );
    const { rerender } = render(list("/library/agents"));
    fireEvent.click(screen.getByRole("button", { name: "Start session with ledger-reviewer" }));
    rerender(list(PAGE));
    expect(panel()).not.toBeNull();
    rerender(list("/library/skills"));
    expect(panel()).toBeNull();
    rerender(list("/library/agents"));
    expect(panel()).toBeNull();
  });

  it("closes on another agent's page whose slug begins with its own, matching the scope on whole segments", () => {
    const page = (pathname: string) => (
      <Shell pathname={pathname}>
        <StartSession agent={LEDGER} scope={PAGE} />
      </Shell>
    );
    const { rerender } = render(page(PAGE));
    fireEvent.click(screen.getByRole("button", { name: "Start session with ledger-reviewer" }));
    rerender(page(`${PAGE}/quality`));
    expect(panel()).not.toBeNull();
    rerender(page(`${PAGE}-2`));
    expect(panel()).toBeNull();
  });

  it("refuses to open or draw outside its provider, naming where it belongs", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<StartSession agent={LEDGER} scope={PAGE} />)).toThrow(/ConsoleSidePanelProvider/);
    expect(() =>
      render(
        <ConsoleSidePanel
          pathname={PAGE}
          org="org_acme"
          sessionHref={(id) => `/sessions/${id}`}
          newSessionHref={({ org, slug }) => `/?agent=${org}/${slug}`}
          renderLink={renderLink}
        />,
      ),
    ).toThrow(/ConsoleSidePanelProvider/);
    quiet.mockRestore();
  });
});
