// The chat stays inside the space an app gives it (stigmer/stigmer#3610), in
// a real browser against the shipped stylesheet. The handed-over chat puts
// `<AgentChat>` straight inside the provider, whose own div has no height;
// without the kit's one sizing rule the chat's 100% has nothing to measure,
// a long answer grows it past the page, and the message box goes with it.
//
// Pinned here:
// - in each layout an app commonly has, the chat is exactly as tall as the
//   space it is given, the thread scrolls to its last line, and the message
//   area ends inside the space;
// - an open panel fills; a closed panel and a popup take no room;
// - the rule reaches nothing else: a provider that also holds the host's own
//   content, and one whose host sizes it, are as they would be without it.
//
// The conversation view is a stand-in shaped as SessionViewer's own column
// (the real thread, then a fixed block where its message box goes), because
// what is measured is the frame around it; the console's "In your app"
// journey (test/e2e/tests/in-your-app) holds the real one.

import "../../../dist/styles.css";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { page } from "@vitest/browser/context";
import type { Stigmer } from "@stigmer/client";
import { StigmerProvider } from "../../provider.js";
import { MessageThread } from "../../run/MessageThread.js";
import { samples } from "../../test/index.js";

const LAST_LINE = "That was the last invoice.";
const LONG_ANSWER = [...Array.from({ length: 150 }, (_, at) => `Invoice ${at + 1} adds up.`), LAST_LINE].join("\n\n");
const TURN = samples.turn({ message: "Audit last month's invoices.", reply: LONG_ANSWER });
const RUNS = [samples.run({ id: TURN.runId })];

vi.mock("../../session/SessionViewer.js", () => ({
  SessionViewer: () => (
    <div className="stg:@container/session stg:flex stg:h-full stg:min-w-0 stg:flex-col">
      <MessageThread turns={[TURN]} runs={RUNS} contentColumn="center" className="stg:flex-1" />
      <div data-testid="message-area" style={{ height: 120, flexShrink: 0 }} />
    </div>
  ),
}));

vi.mock("../../agent/useAgent.js", () => ({
  useAgent: () => ({ agent: null, isLoading: false, isRefetching: false, error: null, refetch: () => {} }),
}));

import { AgentChat, type AgentChatProps } from "../AgentChat.js";

const CLIENT = {
  baseUrl: "https://example.test",
  getAuthCredential: async () => null,
  fetch: (async () => {
    throw new Error("network disabled in test");
  }) as unknown as typeof globalThis.fetch,
} as unknown as Stigmer;

const PAGE_HEIGHT = 700;
const BAR_HEIGHT = 60;

let hostStyle: HTMLStyleElement | null = null;

beforeEach(async () => {
  await page.viewport(1000, PAGE_HEIGHT);
  hostStyle = document.createElement("style");
  hostStyle.textContent = "body { margin: 0 }";
  document.head.appendChild(hostStyle);
});

afterEach(() => {
  cleanup();
  hostStyle?.remove();
  hostStyle = null;
});

/** The chat as the handover writes it: alone in its provider, on an open conversation. */
function chat(props: Partial<AgentChatProps> = {}): ReactElement {
  return (
    <StigmerProvider client={CLIENT}>
      <AgentChat agent="acme/variance-reporter" defaultSessionId="ses_1" {...props} />
    </StigmerProvider>
  );
}

function one(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`nothing matches ${selector}`);
  return found;
}

const heightOf = (element: Element) => element.getBoundingClientRect().height;
const providerDiv = () => one("[data-stgm-root]");
/** The chat's own frame: the first thing its provider holds. */
const frame = () => one("[data-stgm-root] > :first-child");

/** Waits for the conversation, which loads as its own chunk. */
async function conversation(): Promise<{ thread: HTMLElement; messageArea: HTMLElement; lastLine: HTMLElement }> {
  return vi.waitFor(() => {
    const thread = one('[role="log"]');
    const lastLine = [...thread.querySelectorAll<HTMLElement>("p")].find((p) => p.textContent === LAST_LINE);
    if (lastLine === undefined) throw new Error("the answer's last line is not drawn");
    return { thread, messageArea: one('[data-testid="message-area"]'), lastLine };
  });
}

interface HostLayout {
  readonly name: string;
  readonly space: { readonly top: number; readonly bottom: number };
  readonly around: (chat: ReactElement) => ReactElement;
}

const BAR = <header style={{ height: BAR_HEIGHT, flexShrink: 0 }} />;

const LAYOUTS: readonly HostLayout[] = [
  {
    name: "the handed-over page",
    space: { top: 0, bottom: PAGE_HEIGHT },
    around: (inside) => <main style={{ height: "100vh" }}>{inside}</main>,
  },
  {
    name: "a clipped area under a top bar",
    space: { top: BAR_HEIGHT, bottom: PAGE_HEIGHT },
    around: (inside) => (
      <div style={{ display: "flex", flexDirection: "column", height: "100vh", overflow: "hidden" }}>
        {BAR}
        <main style={{ flex: "1 1 0%", overflow: "hidden" }}>{inside}</main>
      </div>
    ),
  },
  {
    name: "a flex column, straight under a top bar",
    space: { top: BAR_HEIGHT, bottom: PAGE_HEIGHT },
    around: (inside) => (
      <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
        {BAR}
        {inside}
      </div>
    ),
  },
  {
    name: "a grid of one cell",
    space: { top: 0, bottom: 500 },
    around: (inside) => <div style={{ display: "grid", height: 500 }}>{inside}</div>,
  },
];

describe("KIT-02 the chat drops into an app and stays inside the space it is given", () => {
  it.each(LAYOUTS)("fills $name, and a long answer scrolls inside it", async ({ space, around }) => {
    render(around(chat()));
    const { thread, messageArea, lastLine } = await conversation();

    const box = frame().getBoundingClientRect();
    expect({ top: box.top, bottom: box.bottom }).toEqual(space);
    expect(messageArea.getBoundingClientRect().bottom).toBe(space.bottom);

    expect(thread.scrollHeight).toBeGreaterThan(thread.clientHeight);
    thread.scrollTop = thread.scrollHeight;
    const line = lastLine.getBoundingClientRect();
    expect(line.top).toBeGreaterThanOrEqual(space.top);
    expect(line.bottom).toBeLessThanOrEqual(messageArea.getBoundingClientRect().top);
  });

  it("fills its dock as an open panel", async () => {
    render(<aside style={{ width: 400, height: 500 }}>{chat({ variant: "panel" })}</aside>);
    const { messageArea } = await conversation();
    expect(heightOf(frame())).toBe(500);
    expect(messageArea.getBoundingClientRect().bottom).toBe(500);
  });

  it.each([
    ["a closed panel", { variant: "panel", defaultOpen: false }],
    ["a popup", { variant: "popup", defaultOpen: false }],
  ] as const)("takes no room in the page as %s", (_name, props) => {
    render(<div style={{ height: 500 }}>{chat(props)}</div>);
    expect(heightOf(providerDiv())).toBe(0);
  });
});

describe("the provider's div keeps its own size otherwise", () => {
  it("sizes to its content when it also holds the host's own content", async () => {
    render(
      <div style={{ height: 500 }}>
        <StigmerProvider client={CLIENT}>
          <AgentChat agent="acme/variance-reporter" defaultSessionId="ses_1" />
          <footer style={{ height: 40 }} />
        </StigmerProvider>
      </div>,
    );
    await conversation();
    expect(heightOf(providerDiv())).toBe(heightOf(frame()) + 40);
    expect(heightOf(providerDiv())).toBeGreaterThan(500);
  });

  it("yields to any rule of the host's, in a layer or not", async () => {
    hostStyle!.textContent += " @layer utilities { .assistant > * { height: 300px } }";
    render(
      <div className="assistant" style={{ height: 500 }}>
        {chat()}
      </div>,
    );
    await conversation();
    expect(heightOf(providerDiv())).toBe(300);
  });
});
