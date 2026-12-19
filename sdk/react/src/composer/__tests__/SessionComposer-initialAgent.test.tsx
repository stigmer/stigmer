/**
 * A composer opened for an agent (`initialAgentRef`: the agent page's Start
 * session, an embedded chat's agent) never sends without it, for every
 * audience, so a first message can never start a conversation with the
 * default assistant instead (stigmer#3481, stigmer#2748, stigmer#3550).
 * Send waits until the parent holds the agent, which reaches it from the
 * setup's state alone, and the line under the box says why it waits. Pins:
 * while the agent is being read, Send is disabled, says so, and Enter sends
 * nothing; once the setup is ready, the agent reaches the parent and the
 * message sent is the agent's; a setup that owes a sign-in or a key keeps
 * Send held, naming the agent to finish setting up, though the resolution's
 * own answer has come back; a read that fails keeps Send held in the
 * error's words, with Try again resolving the agent again; declining the
 * agent's setup removes it, and Send then sends with no agent, the person's
 * own choice; the agent is resolved once when the mount effect runs twice
 * (StrictMode); and a composer opened for no agent never holds Send for one.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, cleanup, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { StrictMode, useState, type ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import type { ResourceRef, Stigmer } from "@stigmer/client";
import { McpServerEntrySchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { StigmerContext } from "@stigmer/react-core";
import { noMyVaultClient } from "../../__tests__/helpers/no-my-vault";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";

vi.mock("../../portal-container", () => ({
  useStigmerPortalContainer: () => document.body,
}));

const mockAgentSetup = {
  state: { status: "idle", error: null } as Record<string, unknown>,
  resolveAgent: vi.fn(),
  submitEnvVars: vi.fn(),
  signInCompleted: vi.fn(),
  reset: vi.fn(),
};
vi.mock("../../agent/useAgentSetup", () => ({
  useAgentSetup: () => mockAgentSetup,
}));

import { SessionComposer } from "../SessionComposer";

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

function client(): Stigmer {
  return {
    file: { uploadFile: vi.fn(), delete: vi.fn().mockResolvedValue({}) },
    vault: noMyVaultClient(),
    plugin: { getByReference: vi.fn().mockRejectedValue(new Error("no backend in this test")) },
    baseUrl: "http://localhost:8080",
    getAuthCredential: vi.fn().mockResolvedValue("test-token"),
    config: { baseUrl: "http://localhost:8080", getAccessToken: vi.fn().mockResolvedValue("") },
  } as unknown as Stigmer;
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    // StrictMode, as a host's development build runs it: the mount effect
    // runs twice, and the agent is still resolved once.
    <StrictMode>
      <StigmerContext.Provider value={client()}>
        <ModelRegistryContext.Provider value={{ models: [], isLoading: false, error: null, refetch: vi.fn() }}>{children}</ModelRegistryContext.Provider>
      </StigmerContext.Provider>
    </StrictMode>
  );
}

const AGENT_REF = { org: "acme", slug: "variance-reporter" };
const AGENT_NAME = "Variance Reporter";
const HOLD = "Loading the agent…";
const FINISH = `Finish setting up ${AGENT_NAME} first.`;

const READY = { status: "ready", agentRef: AGENT_REF, agentName: AGENT_NAME, resolution: { mode: "direct" }, error: null };
const SIGN_IN = {
  address: "https://app-tools.example/mcp",
  name: "app-tools",
  home: { kind: "plugin", ref: { org: "acme", slug: "app-tools" }, pluginName: "app-tools" },
  server: create(McpServerEntrySchema, { name: "app-tools", transport: { case: "http", value: { url: "https://app-tools.example/mcp" } }, signIn: {} }),
};
const OWES_SIGN_IN = {
  status: "needsEnvVars",
  agentRef: AGENT_REF,
  agentId: "agt_1",
  agentName: AGENT_NAME,
  missingVariables: [],
  pendingSignIns: [SIGN_IN],
  signInVaults: { kind: "my-vault" },
  error: null,
};
const OWES_KEY = {
  ...OWES_SIGN_IN,
  missingVariables: [{ key: "LEDGER_API_KEY", isSecret: true }],
  pendingSignIns: [],
};

/** What the resolution itself answers for a setup state: the answer the setup's state may already have overtaken. */
function answerOf(state: Record<string, unknown>): Record<string, unknown> {
  const { error: _error, agentId: _agentId, ...answer } = state;
  return answer;
}

/** The launcher's flow, as far as the composer reaches it: the agent it holds, and what each send carried. */
function Launcher({ sent, initialAgentRef = AGENT_REF }: { readonly sent: (ResourceRef | null)[]; readonly initialAgentRef?: ResourceRef }) {
  const [agentRef, setAgentRef] = useState<ResourceRef | null>(null);
  return (
    <SessionComposer
      onSubmit={() => sent.push(agentRef)}
      org="acme"
      agentRef={agentRef}
      onAgentRefChange={setAgentRef}
      initialAgentRef={initialAgentRef}
      onSkillRefsChange={vi.fn()}
      skillRefs={[]}
    />
  );
}

/** Opens a launcher for the agent whose setup sits in `state`, its resolution having answered `answer`. */
async function openFor(state: Record<string, unknown>, answer: Promise<unknown> = Promise.resolve(answerOf(state))) {
  mockAgentSetup.state = { status: "resolving", agentRef: AGENT_REF, error: null };
  mockAgentSetup.resolveAgent.mockReturnValueOnce(answer);
  const sent: (ResourceRef | null)[] = [];
  const view = render(<Launcher sent={sent} />, { wrapper });
  await waitFor(() => expect(mockAgentSetup.resolveAgent).toHaveBeenCalledWith(AGENT_REF));
  type("Review this quarter's ledger.");
  return { sent, moveTo: (next: Record<string, unknown>) => settleSetup(view.rerender, next, sent) };
}

/** Moves the setup to `next`, as its newest resolution writes it, and lets the composer draw it. */
async function settleSetup(rerender: (ui: ReactNode) => void, next: Record<string, unknown>, sent: (ResourceRef | null)[]) {
  mockAgentSetup.state = next;
  await act(async () => {
    rerender(<Launcher sent={sent} />);
  });
}

function sendButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement;
}

/** The text Send is described by (its held reason), or "" when it has none. */
function sendDescription(): string {
  const ids = sendButton().getAttribute("aria-describedby");
  return ids === null ? "" : ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
}

function type(text: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
}

/** Tries both ways a person sends; returns what went. */
function trySend(sent: readonly (ResourceRef | null)[]): readonly (ResourceRef | null)[] {
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
  fireEvent.click(sendButton());
  return sent;
}

beforeEach(() => {
  mockAgentSetup.state = { status: "idle", error: null };
  mockAgentSetup.resolveAgent.mockReset();
  mockAgentSetup.reset.mockReset();
});

afterEach(cleanup);

describe("SessionComposer — opened for an agent", () => {
  it("holds Send, saying why, while the agent is read; then the message is the agent's", async () => {
    let answer!: (value: unknown) => void;
    const { sent, moveTo } = await openFor(READY, new Promise((resolve) => (answer = resolve)));

    expect(sendButton().disabled).toBe(true);
    expect(sendDescription()).toBe(HOLD);
    // A sighted person reads the same words under the box.
    expect(screen.getByText(HOLD).className).not.toContain("stg:sr-only");
    expect(trySend(sent)).toEqual([]);

    await act(async () => answer(answerOf(READY)));
    await moveTo(READY);
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    expect(sendDescription()).toBe("");
    expect(trySend(sent)[0]).toEqual(AGENT_REF);
  });

  it.each([
    ["a sign-in", OWES_SIGN_IN],
    ["a key", OWES_KEY],
  ])("keeps Send held while the agent owes %s, naming the agent to finish setting up", async (_owed, owes) => {
    const { sent, moveTo } = await openFor(owes);
    await moveTo(owes);

    expect(sendButton().disabled).toBe(true);
    expect(sendDescription()).toBe(FINISH);
    expect(trySend(sent)).toEqual([]);

    // The person finishes the setup; the newest resolution is ready.
    await moveTo(READY);
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    expect(trySend(sent)[0]).toEqual(AGENT_REF);
  });

  it("keeps Send held when the agent cannot be read, in the error's words, and Try again resolves it again", async () => {
    const failed = { status: "resolving", agentRef: AGENT_REF, error: new Error("agent not found") };
    const { sent, moveTo } = await openFor(failed, Promise.reject(failed.error));
    await moveTo(failed);

    expect(sendButton().disabled).toBe(true);
    expect(sendDescription()).toBe("agent not found");
    expect(trySend(sent)).toEqual([]);

    mockAgentSetup.resolveAgent.mockReturnValueOnce(Promise.resolve(answerOf(READY)));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mockAgentSetup.resolveAgent).toHaveBeenCalledTimes(2);
    expect(mockAgentSetup.resolveAgent).toHaveBeenLastCalledWith(AGENT_REF);
    await moveTo(READY);
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(trySend(sent)[0]).toEqual(AGENT_REF);
  });

  it("keeps the waited agent's failure when its panel closes, so the held line still says why", async () => {
    const { sent, moveTo } = await openFor(OWES_KEY);
    await moveTo(OWES_KEY);
    // The agent's panel opened on what it owes; the read then fails.
    await screen.findByRole("button", { name: "Back" });
    const failed = { status: "resolving", agentRef: AGENT_REF, error: new Error("agent not found") };
    await moveTo(failed);

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mockAgentSetup.reset).not.toHaveBeenCalled();
    expect(sendDescription()).toBe("agent not found");
    expect(trySend(sent)).toEqual([]);
  });

  it("releases Send once the person declines the agent's setup: the agent is removed, by their own hand", async () => {
    const { sent, moveTo } = await openFor(OWES_KEY);
    await moveTo(OWES_KEY);
    // The agent's panel opened on what it owes; the person backs out of it.
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    expect(mockAgentSetup.reset).toHaveBeenCalled();
    await moveTo({ status: "idle", error: null });

    await waitFor(() => expect(sendButton().disabled).toBe(false));
    expect(sendDescription()).toBe("");
    expect(trySend(sent)[0]).toBeNull();
  });

  it("resolves the agent once when the mount effect runs again for an equal ref", async () => {
    const { moveTo } = await openFor(READY);
    expect(mockAgentSetup.resolveAgent).toHaveBeenCalledTimes(1);
    await moveTo(READY);
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    expect(mockAgentSetup.resolveAgent).toHaveBeenCalledTimes(1);
  });

  it("never holds Send when opened for no agent", () => {
    render(
      <SessionComposer onSubmit={vi.fn()} org="acme" agentRef={null} onAgentRefChange={vi.fn()} onSkillRefsChange={vi.fn()} skillRefs={[]} />,
      { wrapper },
    );
    type("Hello");
    expect(sendButton().disabled).toBe(false);
    expect(sendDescription()).toBe("");
    expect(mockAgentSetup.resolveAgent).not.toHaveBeenCalled();
  });
});
