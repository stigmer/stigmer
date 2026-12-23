/**
 * The launcher's readiness before Send, over a fake server's readiness
 * answer. Pins the three states: nothing can run on any engine, so the
 * connect step takes the composer's place with this person's act (an
 * admin's form, a member's line, a laptop's command, and the first provider
 * the server reports missing when it judged none of this engine's models);
 * only the chosen model
 * cannot run, so one line above the composer says why and Send is held with
 * that reason; and everything else, an unknown provider included, blocks
 * nothing. Opened for an agent, the connect step names the provider that
 * agent needs, not the engine's default, and an app's user reads the plain
 * sentence in its place while the developer reads the provider in the
 * browser console. So does an app's user whose agent's own model alone cannot
 * run, above the box, or, where they can pick a model, the line that asks
 * them to. A guest is never judged. The composer is a probe that records
 * what the launcher hands it; the held Send itself is pinned on the real
 * composer in SessionComposer-sendBlocked. The suite's title holds CON-03 on
 * the UX bar (test/ux-bar.json). A host's header (`headerContent`, the
 * console's welcome for a teammate who just joined) sits above the plain
 * launcher's heading and never over the connect step.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi, afterEach, beforeAll, onTestFinished } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import type { ResourceRef } from "@stigmer/client";
import type { HarnessOption } from "@stigmer/react-core";
import { create } from "@bufbuild/protobuf";
import { AgentSchema, type Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { Computer, Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import {
  GetModelReadinessOutputSchema,
  ProviderAvailability,
} from "@stigmer/apis/ai/stigmer/platform/v1/model_readiness_pb";
import type { SessionComposerProps } from "../../composer";
import {
  ANTHROPIC_CONNECTED,
  LAPTOP_WITHOUT_KEYS,
  NOTHING_CONNECTED,
  NOTHING_CONNECTED_BESIDE_UNJUDGED,
  OPENAI_ONLY,
  ORG_ID,
  PARENT_ID,
  fakeClient,
  readiness,
  readinessWrapper,
  server,
  type FakeServer,
} from "../../models/__tests__/readiness-fixture";

const composerProps: SessionComposerProps[] = [];

vi.mock("../../composer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../composer")>();
  return {
    ...actual,
    SessionComposer: (props: SessionComposerProps) => {
      composerProps.push(props);
      return <div data-testid="composer-probe" />;
    },
  };
});

vi.mock("../facets/SetupTab", () => ({ SetupTab: () => null, RunConfigSection: () => null }));

const flow = {
  harness: "stigmer" as HarnessOption,
  setHarness: vi.fn(),
  agentHasComputer: true,
  modelId: undefined as string | undefined,
  setModelId: vi.fn(),
  clearModelPick: vi.fn(),
  agentRef: null,
  setAgentRef: vi.fn(),
  resolution: null,
  setResolution: vi.fn(),
  agentRunDefaults: undefined,
  pluginRefs: [] as ResourceRef[],
  setPluginRefs: vi.fn(),
  skillRefs: [] as ResourceRef[],
  setSkillRefs: vi.fn(),
  workspace: { entries: [], hasEntries: false, toInput: vi.fn(() => []), addGitRepo: vi.fn(), addLocalPath: vi.fn(), remove: vi.fn(), clear: vi.fn() },
  autoApproveAll: false,
  setAutoApproveAll: vi.fn(),
  offersEnvironment: false,
  environmentDefaults: undefined,
  isSubmitting: false,
  submitError: null,
  submitFailure: null,
  submit: vi.fn(),
};
let mockFlow = flow;

vi.mock("../useNewSessionFlow", () => ({ useNewSessionFlow: () => mockFlow }));

import { NewSessionViewer, type NewSessionViewerProps } from "../NewSessionViewer";
import { modelStorageKey } from "../usePersistedModel";

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(() => {
  cleanup();
  composerProps.length = 0;
  mockFlow = flow;
});

function renderLauncher(
  fake: FakeServer,
  options: { mode?: "cloud" | "local"; audience?: "guest"; modelsHubHref?: string; headerContent?: ReactNode } = {},
) {
  const calls = fakeClient(fake);
  render(
    <NewSessionViewer
      org={ORG_ID}
      onSessionCreated={vi.fn()}
      audience={options.audience}
      initialAgentRef={options.audience === "guest" ? { org: ORG_ID, slug: "helper" } : undefined}
      modelsHubHref={options.modelsHubHref}
      headerContent={options.headerContent}
    />,
    { wrapper: readinessWrapper(calls.client, options.mode) },
  );
  return calls;
}

const lastComposer = () => composerProps.at(-1);

/** An agent that names the model it runs on and its engine. */
function agentOn(harness: Harness, modelName: string): Agent {
  return create(AgentSchema, {
    metadata: { id: "agt-1", org: ORG_ID, slug: "helper" },
    spec: { harness, runConfig: { modelName } },
  });
}

/** The launcher opened for the agent `helper`, which `read` answers. */
function renderForAgent(
  read: () => Promise<Agent>,
  audience: "endUser" | "integrator",
  fake: FakeServer = server({ readiness: NOTHING_CONNECTED }),
  props: Partial<NewSessionViewerProps> = { initialAgentRef: { org: ORG_ID, slug: "helper" } },
) {
  const calls = fakeClient(fake);
  const client = { ...calls.client, agent: { getByReference: vi.fn(read) } };
  render(
    <NewSessionViewer
      org={ORG_ID}
      onSessionCreated={vi.fn()}
      audience={audience}
      {...props}
    />,
    { wrapper: readinessWrapper(client) },
  );
}

const PLAIN_SENTENCE = "This assistant can't answer yet: whoever runs it needs to add a model key.";

describe("CON-03 the launcher says a provider is missing before a run fails", () => {
  it("puts the connect step in the composer's place when nothing can run, with an admin's key form", async () => {
    renderLauncher(server({ readiness: NOTHING_CONNECTED }));

    expect(await screen.findByRole("heading", { level: 1, name: "Connect a model provider to start" })).toBeTruthy();
    // The admin adds the key, so the lead says why Stigmer wants it first,
    // once the permission has said who is looking.
    expect(
      await screen.findByText(
        "Your agents think with a model. Stigmer uses your own Anthropic key, so you pay Anthropic directly. Once Acme Research has an Anthropic key, you can send your first task.",
      ),
    ).toBeTruthy();
    const card = await screen.findByRole("article", { name: "Anthropic" });
    await waitFor(() => expect(within(card).getByLabelText("Anthropic API key")).toBeTruthy());
    expect(within(card).getByRole("link", { name: /Get a key at console\.anthropic\.com/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "every provider is in Models & providers" }).getAttribute("href")).toBe("/models");
    expect(screen.getByText(/Or connect OpenAI/)).toBeTruthy();
    expect(screen.queryByTestId("composer-probe")).toBeNull();
    expect(screen.queryByText("Press Enter to send, Shift+Enter for a new line")).toBeNull();
  });

  it("puts the connect step there too beside a model the server judges no provider for", async () => {
    renderLauncher(server({ readiness: NOTHING_CONNECTED_BESIDE_UNJUDGED }));

    expect(await screen.findByRole("heading", { level: 1, name: "Connect a model provider to start" })).toBeTruthy();
    expect(screen.queryByTestId("composer-probe")).toBeNull();
  });

  it("tells a member who connects the provider, in the same place", async () => {
    renderLauncher(server({ readiness: NOTHING_CONNECTED, canManage: false }));

    const card = await screen.findByRole("article", { name: "Anthropic" });
    await waitFor(() => expect(within(card).getByText(/An admin of Acme Research connects Anthropic/)).toBeTruthy());
    expect(within(card).queryByLabelText("Anthropic API key")).toBeNull();
    // Someone else's key: no "your own key", and no link to get one.
    expect(
      await screen.findByText(
        "Claude Sonnet 4.6 on Stigmer runs on Anthropic. Once Acme Research has an Anthropic key, you can send your first task.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Stigmer uses your own/)).toBeNull();
    expect(within(card).queryByRole("link", { name: /Get a key/ })).toBeNull();
    expect(screen.queryByTestId("composer-probe")).toBeNull();
  });

  it("shows a laptop the command that gives its runner a key", async () => {
    renderLauncher(server({ readiness: LAPTOP_WITHOUT_KEYS }), { mode: "local" });

    expect(
      await screen.findByText(
        "Your agents think with a model. Stigmer uses your own Anthropic key, so you pay Anthropic directly. Give this machine's runner a key, and you can send your first task.",
      ),
    ).toBeTruthy();
    const card = await screen.findByRole("article", { name: "Anthropic" });
    expect(within(card).getByText(/stigmer setup\s+stigmer down && stigmer up/)).toBeTruthy();
    expect(within(card).getByRole("link", { name: /Get a key at console\.anthropic\.com/ }).getAttribute("href")).toBe(
      "https://console.anthropic.com/settings/keys",
    );
    expect(screen.queryByTestId("composer-probe")).toBeNull();
  });

  it("offers the first provider the server reports missing when it judged none of this engine's models", async () => {
    // Nothing runs, and only the Claude Agent engine's model was judged: the
    // launcher's engine (Stigmer) names no provider of its own.
    renderLauncher(
      server({
        readiness: create(GetModelReadinessOutputSchema, {
          providers: [
            { provider: "openai", availability: ProviderAvailability.missing_from_organization },
            { provider: "anthropic", availability: ProviderAvailability.missing_from_organization },
          ],
          models: [
            {
              harness: Harness.CLAUDE,
              model: "claude-sonnet-5",
              provider: "anthropic",
              availability: ProviderAvailability.missing_from_organization,
            },
          ],
        }),
      }),
    );

    expect(await screen.findByRole("heading", { level: 1, name: "Connect a model provider to start" })).toBeTruthy();
    expect(await screen.findByRole("article", { name: "OpenAI" })).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Anthropic" })).toBeNull();
    expect(screen.queryByTestId("composer-probe")).toBeNull();
  });

  it("holds Send with its reason, and says it in one line above the composer, when only the chosen model cannot run", async () => {
    renderLauncher(server({ readiness: OPENAI_ONLY }), { modelsHubHref: "#/models" });

    expect(await screen.findByText("Connect Anthropic to run Claude Sonnet 4.6.")).toBeTruthy();
    expect(screen.getByText("Send waits until Anthropic is connected, or pick a model marked ready.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Connect Anthropic" }).getAttribute("href")).toBe("#/models");
    expect(screen.getByTestId("composer-probe")).toBeTruthy();
    expect(lastComposer()?.sendBlockedReason).toBe("Connect Anthropic to run Claude Sonnet 4.6.");
    // The picker gets the same answer, to mark the model it shows.
    expect(lastComposer()?.modelReadinessOf?.("stigmer", "claude-sonnet-4.6")?.availability.state).toBe("missing");
    expect(lastComposer()?.modelReadinessOf?.("stigmer", "gpt-5")?.availability.state).toBe("served");
  });

  it("judges the model the person picked, not the engine's default", async () => {
    mockFlow = { ...flow, modelId: "gpt-5" };
    renderLauncher(server({ readiness: OPENAI_ONLY }));

    await waitFor(() => expect(lastComposer()?.modelReadinessOf?.("stigmer", "gpt-5")).toBeTruthy());
    expect(lastComposer()?.sendBlockedReason).toBeUndefined();
    expect(screen.queryByText(/Connect Anthropic to run/)).toBeNull();
  });

  it("says a laptop's fix in the line, for a provider its runner lacks", async () => {
    renderLauncher(
      server({
        readiness: readiness({
          anthropic: ProviderAvailability.missing_from_runners,
          openai: ProviderAvailability.served_by_runners,
          google: ProviderAvailability.missing_from_runners,
        }),
      }),
      { mode: "local" },
    );

    const reason = await screen.findByText("Connect Anthropic to run Claude Sonnet 4.6.");
    expect(reason.closest("p")?.textContent).toContain("Run stigmer setup, then stigmer down && stigmer up.");
    expect(screen.getByRole("link", { name: "Models & providers" }).getAttribute("href")).toBe("/models");
  });

  it("blocks nothing when the chosen model can run", async () => {
    const calls = renderLauncher(server({ readiness: ANTHROPIC_CONNECTED }));

    await waitFor(() => expect(calls.getModelReadiness).toHaveBeenCalled());
    await waitFor(() => expect(lastComposer()?.modelReadinessOf?.("stigmer", "claude-sonnet-4.6")).toBeTruthy());
    expect(lastComposer()?.sendBlockedReason).toBeUndefined();
    expect(screen.getByRole("heading", { level: 1, name: "What would you like to work on?" })).toBeTruthy();
    expect(screen.queryByText(/Connect Anthropic/)).toBeNull();
  });

  it("blocks nothing for a provider the server cannot see", async () => {
    renderLauncher(
      server({
        readiness: readiness({
          anthropic: ProviderAvailability.availability_unknown,
          openai: ProviderAvailability.availability_unknown,
          google: ProviderAvailability.availability_unknown,
        }),
      }),
      { mode: "local" },
    );

    await waitFor(() => expect(lastComposer()?.modelReadinessOf?.("stigmer", "claude-sonnet-4.6")).toBeTruthy());
    expect(lastComposer()?.sendBlockedReason).toBeUndefined();
    expect(screen.queryByText("Connect a model provider to start")).toBeNull();
  });

  it("never judges a guest, who cannot ask", async () => {
    const calls = renderLauncher(server({ readiness: NOTHING_CONNECTED }), { audience: "guest" });

    await waitFor(() => expect(screen.getByTestId("composer-probe")).toBeTruthy());
    expect(calls.getModelReadiness).not.toHaveBeenCalled();
    expect(lastComposer()?.sendBlockedReason).toBeUndefined();
    expect(lastComposer()?.modelReadinessOf).toBeUndefined();
  });

  it("draws neither the composer nor the connect step until readiness answers, so nothing typed is swapped away (stigmer#2699)", async () => {
    const calls = fakeClient(server({ readiness: NOTHING_CONNECTED }));
    let answer: (value: typeof NOTHING_CONNECTED) => void = () => {};
    calls.getModelReadiness.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    render(<NewSessionViewer org={ORG_ID} onSessionCreated={vi.fn()} />, { wrapper: readinessWrapper(calls.client) });

    expect(screen.queryByTestId("composer-probe")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Connect a model provider to start" })).toBeNull();

    await act(async () => {
      answer(NOTHING_CONNECTED);
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Connect a model provider to start" })).toBeTruthy();
    expect(composerProps).toHaveLength(0);
  });

  it("lets the late composer take focus only when nothing else on the page holds it", async () => {
    const calls = fakeClient(server({ readiness: ANTHROPIC_CONNECTED }));
    let answer: (value: typeof ANTHROPIC_CONNECTED) => void = () => {};
    calls.getModelReadiness.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const elsewhere = document.createElement("button");
    document.body.appendChild(elsewhere);
    try {
      render(<NewSessionViewer org={ORG_ID} onSessionCreated={vi.fn()} />, { wrapper: readinessWrapper(calls.client) });
      elsewhere.focus();
      await act(async () => {
        answer(ANTHROPIC_CONNECTED);
      });
      await waitFor(() => expect(composerProps.length).toBeGreaterThan(0));
      expect(composerProps[0]!.autoFocus).toBe(false);
    } finally {
      elsewhere.remove();
    }

    cleanup();
    composerProps.length = 0;
    renderLauncher(server({ readiness: ANTHROPIC_CONNECTED }));
    await waitFor(() => expect(composerProps.length).toBeGreaterThan(0));
    expect(composerProps[0]!.autoFocus).toBe(true);
  });
});

describe("the launcher's host header", () => {
  const welcome = <p>You've joined Acme Research.</p>;

  it("sits above the plain launcher's heading", async () => {
    renderLauncher(server({ readiness: ANTHROPIC_CONNECTED }), { headerContent: welcome });

    const heading = await screen.findByRole("heading", { level: 1, name: "What would you like to work on?" });
    const line = screen.getByText("You've joined Acme Research.");
    expect(line.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("is not drawn over the connect step", async () => {
    renderLauncher(server({ readiness: NOTHING_CONNECTED }), { headerContent: welcome });

    expect(await screen.findByRole("heading", { level: 1, name: "Connect a model provider to start" })).toBeTruthy();
    expect(screen.queryByText("You've joined Acme Research.")).toBeNull();
  });
});

describe("the connect step of a launcher opened for an agent (stigmer#4012)", () => {
  /** What the developer reads: the kit's own lines in the browser console. */
  function developerLines() {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => log.mockRestore());
    return () => log.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith("Stigmer: "));
  }

  it("tells an app's user the plain sentence, and the developer the provider the agent needs", async () => {
    const lines = developerLines();
    renderForAgent(async () => agentOn(Harness.STIGMER, "gpt-5"), "endUser");

    expect((await screen.findByRole("alert")).textContent).toBe(PLAIN_SENTENCE);
    await waitFor(() =>
      expect(lines()).toEqual([
        `Stigmer: the organization ${ORG_ID} has no OpenAI key, so its agents cannot answer; an admin adds one in the console's Models & providers`,
      ]),
    );
    expect(screen.queryByText(/Connect a model provider|Anthropic|OpenAI/)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByTestId("composer-probe")).toBeNull();
  });

  it("names no provider to the developer when the agent cannot be read", async () => {
    const lines = developerLines();
    renderForAgent(async () => {
      throw new Error("unavailable");
    }, "endUser");

    expect((await screen.findByRole("alert")).textContent).toBe(PLAIN_SENTENCE);
    await waitFor(() =>
      expect(lines()).toEqual([
        `Stigmer: the organization ${ORG_ID} has no model key, so its agents cannot answer; an admin adds one in the console's Models & providers`,
      ]),
    );
  });

  it("tells the developer it is the server's runners that lack the key, where they hold the keys", async () => {
    const lines = developerLines();
    renderForAgent(async () => agentOn(Harness.STIGMER, "gpt-5"), "endUser", server({ readiness: LAPTOP_WITHOUT_KEYS }));

    await waitFor(() =>
      expect(lines()).toEqual([
        "Stigmer: this server's runners have no OpenAI key, so its agents cannot answer; whoever runs them configures one",
      ]),
    );
    expect(screen.getByRole("alert").textContent).toBe(PLAIN_SENTENCE);
  });

  it("offers the console's people the agent's provider, and no key form until the agent is read", async () => {
    let answer: (agent: Agent) => void = () => {};
    const read = vi.fn(() => new Promise<Agent>((resolve) => (answer = resolve)));
    renderForAgent(read, "integrator");

    // The agent is read only once nothing is known to run, so from here on
    // the place is held for the agent alone.
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(screen.getByText("Loading")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Connect a model provider to start" })).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();

    await act(async () => {
      answer(agentOn(Harness.STIGMER, "gpt-5"));
    });
    expect(await screen.findByRole("article", { name: "OpenAI" })).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Anthropic" })).toBeNull();
    expect(screen.queryByTestId("composer-probe")).toBeNull();
  });

  it("names no provider to the developer when the server judges none for the agent's model", async () => {
    const lines = developerLines();
    renderForAgent(async () => agentOn(Harness.STIGMER, "qwen2.5-coder:7b"), "endUser", server({ readiness: NOTHING_CONNECTED_BESIDE_UNJUDGED }), {
      // Another organization than the tests above: the same line is written once in a page.
      org: PARENT_ID,
      initialAgentRef: { org: ORG_ID, slug: "helper" },
    });

    expect((await screen.findByRole("alert")).textContent).toBe(PLAIN_SENTENCE);
    await waitFor(() =>
      expect(lines()).toEqual([
        `Stigmer: the organization ${PARENT_ID} has no model key, so its agents cannot answer; an admin adds one in the console's Models & providers`,
      ]),
    );
  });

  describe("when only the agent's own model cannot run", () => {
    /** The launcher as the flow has it once it holds the agent, which runs GPT-5 where only Anthropic is connected. */
    async function onMissingModel(audience: "endUser" | "integrator", props: Partial<NewSessionViewerProps>) {
      mockFlow = {
        ...flow,
        agentRef: { org: ORG_ID, slug: "helper" } as never,
        agentRunDefaults: { modelName: "gpt-5" } as never,
      };
      renderForAgent(async () => agentOn(Harness.STIGMER, "gpt-5"), audience, server({ readiness: ANTHROPIC_CONNECTED }), {
        org: PARENT_ID,
        initialAgentRef: { org: ORG_ID, slug: "helper" },
        ...props,
      });
      await waitFor(() => expect(lastComposer()?.sendBlockedReason).toBeDefined());
    }

    it("tells an app's user the plain sentence once, over a box that stays, and the developer the provider", async () => {
      const lines = developerLines();
      await onMissingModel("endUser", { showModelSelector: false });

      expect((await screen.findByRole("alert")).textContent).toBe(PLAIN_SENTENCE);
      expect(screen.getByTestId("composer-probe")).toBeTruthy();
      expect(lastComposer()).toMatchObject({ sendBlockedReason: PLAIN_SENTENCE, sendBlockedReasonShown: true });
      expect(screen.queryByText(/OpenAI|Connect/)).toBeNull();
      expect(screen.queryByRole("link")).toBeNull();
      await waitFor(() =>
        expect(lines()).toEqual([
          `Stigmer: the organization ${PARENT_ID} has no OpenAI key, so its agents cannot answer; an admin adds one in the console's Models & providers`,
        ]),
      );
    });

    it("asks an app's user who can pick a model to pick another, and the picker names no key", async () => {
      const lines = developerLines();
      await onMissingModel("endUser", {});

      expect((await screen.findByRole("alert")).textContent).toBe("This model isn't available here. Pick another one.");
      expect(lastComposer()).toMatchObject({
        showModelSelector: true,
        sendBlockedReason: "This model isn't available here. Pick another one.",
        modelNotReadyLabel: "Not available here",
      });
      expect(lines().every((line) => !line.includes("Anthropic"))).toBe(true);
    });

    it("keeps the Console's people the line that says what to connect", async () => {
      await onMissingModel("integrator", {});

      expect(await screen.findByText(/Connect OpenAI to run GPT-5/)).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(lastComposer()).toMatchObject({ sendBlockedReasonShown: false, modelNotReadyLabel: undefined });
    });
  });

  it("goes by the agent a launch names", async () => {
    const launch = { key: "try", agentRef: { org: ORG_ID, slug: "helper" }, message: "Run it." };
    renderForAgent(async () => agentOn(Harness.STIGMER, "gpt-5"), "integrator", undefined, { launch });

    expect(await screen.findByRole("article", { name: "OpenAI" })).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Anthropic" })).toBeNull();
  });

  it("asks for the key of the model this browser remembers on the engine the agent names, else the account's", async () => {
    const onStigmer = create(AgentSchema, { metadata: { id: "agt-1" }, spec: { harness: Harness.STIGMER } });
    mockFlow = { ...flow, harness: "claude", modelId: "claude-sonnet-5" };
    const props = { initialAgentRef: { org: ORG_ID, slug: "helper" }, accountDefaults: { stigmerModel: "gpt-5" } };
    renderForAgent(async () => onStigmer, "integrator", undefined, props);
    expect(await screen.findByRole("article", { name: "OpenAI" })).toBeTruthy();
    cleanup();

    localStorage.setItem(modelStorageKey("stigmer"), "claude-sonnet-4.6");
    onTestFinished(() => localStorage.removeItem(modelStorageKey("stigmer")));
    renderForAgent(async () => onStigmer, "integrator", undefined, props);
    expect(await screen.findByRole("article", { name: "Anthropic" })).toBeTruthy();
  });

  it("reads the model on the engine the agent names", async () => {
    renderForAgent(async () => agentOn(Harness.CLAUDE, "claude-sonnet-5"), "integrator", server({ readiness: NOTHING_CONNECTED, canManage: false }));

    expect(await screen.findByText(/^Claude Sonnet 5 on Claude/)).toBeTruthy();
  });

  it("goes by the agent's model, not one the person's account or browser remembers", async () => {
    mockFlow = { ...flow, modelId: "claude-sonnet-4.6" };
    renderForAgent(async () => agentOn(Harness.STIGMER, "gpt-5"), "integrator");

    expect(await screen.findByRole("article", { name: "OpenAI" })).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Anthropic" })).toBeNull();
  });

  it("drops a remembered model of another engine than the agent's", async () => {
    mockFlow = { ...flow, harness: "claude", modelId: "claude-sonnet-5" };
    const agent = create(AgentSchema, { metadata: { id: "agt-1" }, spec: { harness: Harness.STIGMER } });
    renderForAgent(async () => agent, "integrator", server({ readiness: NOTHING_CONNECTED, canManage: false }));

    expect(await screen.findByText(/^Claude Sonnet 4\.6 on Stigmer/)).toBeTruthy();
  });

  it("reads an agent without a computer on Stigmer, the one engine that runs it", async () => {
    mockFlow = { ...flow, harness: "claude" };
    const agent = create(AgentSchema, { metadata: { id: "agt-1" }, spec: { computer: Computer.NONE } });
    renderForAgent(async () => agent, "integrator", server({ readiness: NOTHING_CONNECTED, canManage: false }));

    expect(await screen.findByText(/^Claude Sonnet 4\.6 on Stigmer/)).toBeTruthy();
  });
});
