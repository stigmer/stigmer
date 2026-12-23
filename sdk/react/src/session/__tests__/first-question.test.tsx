/**
 * The launcher's first question, over a fake server: who sees it (a person
 * who may make agents, in an organization where nothing has ever run, when
 * the host asks for it, and never under a deep link, a guest or a pending
 * answer), what a pick does (the example's agent made with create, a taken
 * name read and used as it is and never applied over, "Describe your own"
 * under the next free name), what the chosen state shows (the key step first
 * when nothing can run, then the composer holding the agent, the sample
 * files and the first message, and of the toolbar only Attach and Send:
 * every later composer gets back the mode, engine, model, workspace and
 * configure menu), the ways out ("Change", "Just chat") and
 * the failures' words, and that the question ends once its session is
 * created. The composer is a probe that shows what it was mounted with; the
 * real composer's starting message is pinned in useComposer's own suite.
 * The suite's title holds CON-06 on the UX bar (test/ux-bar.json). Under the
 * cards, the coding-agent door (CON-11): the prompt a person pastes into
 * Claude Code, Cursor or Codex, open from the start with this console's own
 * public address in it, and Copy, under one line that closes and reopens it
 * (only a reopen scrolls it into view); a member who may not make agents
 * never meets it, since they never meet the question.
 */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { StigmerError, type AgentInput, type ResourceRef } from "@stigmer/client";
import { EXAMPLES } from "@stigmer/examples";
import { ProviderKeyCheck } from "@stigmer/apis/ai/stigmer/billing/providerkey/v1/api_pb";
import type { SessionComposerProps } from "../../composer";
import {
  ANTHROPIC_CONNECTED,
  NOTHING_CONNECTED,
  ORG_ID,
  PARENT_ID,
  fakeClient,
  readinessWrapper,
  server,
  storedKey,
} from "../../models/__tests__/readiness-fixture";
import type { UseNewSessionFlowOptions } from "../useNewSessionFlow";
import { OWN_AGENT_FILE_LINE } from "../first-question/useStartFromExample";
import { CODING_AGENT_PROMPT, codingAgentPrompt, consoleAddressFor } from "../first-question/FirstQuestion";

const flow = vi.hoisted(() => ({ setAgentRef: vi.fn(), setResolution: vi.fn() }));

vi.mock("../../composer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../composer")>();
  return {
    ...actual,
    // Shows what the composer was mounted with; Send is free when the launcher holds nothing.
    SessionComposer: ({ onSubmit, sendBlockedReason, initialAgentRef, initialFiles, initialMessage, placeholder, ...props }: SessionComposerProps) => (
      <div role="group" aria-label="Composer">
        <p>agent: {initialAgentRef ? `${initialAgentRef.org}/${initialAgentRef.slug}` : "none"}</p>
        <p>
          controls:{" "}
          {[
            props.showInteractionModePicker && "mode",
            props.showHarnessSelector && "engine",
            props.showModelSelector !== false && "model",
            props.workspace !== undefined && "workspace",
            props.enableFiles !== false && "attach",
            (props.extraSettings?.length ?? 0) > 0 && "settings",
            props.enableVaultPicker && "vaults",
            props.enableEnvironmentPicker && "environment",
            props.onPluginRefsChange !== undefined && "plugins",
            props.onSkillRefsChange !== undefined && "skills",
            props.lockAgent && "agent locked",
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
        <p>files: {(initialFiles ?? []).map((file) => file.name).join(", ")}</p>
        <p>message: {initialMessage ?? ""}</p>
        <p>placeholder: {placeholder}</p>
        <button type="button" aria-label="Send message" disabled={sendBlockedReason !== undefined} onClick={() => void onSubmit(initialMessage ?? "hello")} />
      </div>
    ),
  };
});

vi.mock("../facets/SetupTab", () => ({ SetupTab: () => null, RunConfigSection: () => null }));

vi.mock("../useNewSessionFlow", () => ({
  useNewSessionFlow: (options: UseNewSessionFlowOptions) => ({
    harness: "stigmer" as const,
    setHarness: vi.fn(),
    agentHasComputer: true,
    modelId: undefined,
    setModelId: vi.fn(),
    clearModelPick: vi.fn(),
    agentRef: null,
    setAgentRef: flow.setAgentRef,
    resolution: null,
    setResolution: flow.setResolution,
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
    submit: async () => options.onSessionCreated("ses_first"),
  }),
}));

import { NewSessionViewer, type NewSessionViewerProps } from "../NewSessionViewer";

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

beforeEach(() => {
  flow.setAgentRef.mockClear();
  flow.setResolution.mockClear();
});
afterEach(cleanup);

const QUESTION = "What should your agent do for your users?";
const TODAY = "What would you like to work on?";
const VARIANCE = EXAMPLES.find((example) => example.id === "variance-report")!;
const INVOICE = EXAMPLES.find((example) => example.id === "invoice-match")!;

/** What has run in the organization, as the all-time run summary answers it. */
function summary(completed: number) {
  return { activeCount: 0, phaseCounts: completed > 0 ? { completed } : {} };
}

interface Setup {
  readonly readiness?: typeof ANTHROPIC_CONNECTED;
  readonly canManage?: boolean;
  readonly ran?: number;
  /** Never answers "has anything run", so the gate stays pending. */
  readonly summaryNeverAnswers?: boolean;
  /** "Has anything run" fails. */
  readonly summaryFails?: boolean;
  readonly create?: (input: AgentInput) => Promise<unknown>;
  /** What the provider said of a saved key, as the stored key carries it. */
  readonly keyCheck?: ProviderKeyCheck;
}

/** The fake server, with the reads and writes the first question adds. */
function setup({ readiness = ANTHROPIC_CONNECTED, canManage = true, ran = 0, summaryNeverAnswers = false, summaryFails = false, create, keyCheck }: Setup = {}) {
  const fake = server({ readiness, canManage });
  const calls = fakeClient(fake);
  calls.setKey.mockImplementation(async (input: { provider: string }) => {
    fake.readiness = ANTHROPIC_CONNECTED;
    fake.keys = [storedKey(input.provider, { check: keyCheck })];
    return storedKey(input.provider, { check: keyCheck });
  });
  const getRunSummary = vi.fn(() =>
    summaryNeverAnswers ? new Promise(() => {}) : summaryFails ? Promise.reject(new Error("unavailable")) : Promise.resolve(summary(ran)),
  );
  const made = (input: AgentInput) => ({ metadata: { org: ORG_ID, slug: input.slug ?? "", name: input.name } });
  const agent = {
    create: vi.fn(create ?? (async (input: AgentInput) => made(input))),
    getByReference: vi.fn(async (ref: ResourceRef) => ({ metadata: { org: ORG_ID, slug: ref.slug, name: "Variance Reporter" } })),
    apply: vi.fn(),
  };
  const client = { ...calls.client, run: { getRunSummary }, agent };
  return { calls, client, agent, getRunSummary };
}

function launch(client: unknown, props: Partial<NewSessionViewerProps> = {}) {
  const onSessionCreated = vi.fn();
  const view = render(<NewSessionViewer org={ORG_ID} onSessionCreated={onSessionCreated} firstQuestion {...props} />, {
    wrapper: readinessWrapper(client),
  });
  const relaunch = (next: Partial<NewSessionViewerProps>) =>
    view.rerender(<NewSessionViewer org={ORG_ID} onSessionCreated={onSessionCreated} firstQuestion {...props} {...next} />);
  return { onSessionCreated, relaunch };
}

/** The Connect codes the refusals carry (connectrpc's `Code`, which this package does not depend on). */
const Code = { AlreadyExists: 6, PermissionDenied: 7, Unavailable: 14 } as const;

const taken = () => new StigmerError("already-exists", "Agent slug 'taken' already exists in Acme Research", Code.AlreadyExists);

describe("CON-06 a new person's first screen asks what their agent should do for their users; one pick makes the agent and puts its sample and first message in front of them", () => {
  describe("who sees the question", () => {
    it("asks it in an organization where nothing has run, of a person who may make agents", async () => {
      const { client } = setup();
      launch(client);
      expect(await screen.findByRole("heading", { level: 1, name: QUESTION })).toBeTruthy();
      expect(screen.getByText(/Stigmer runs agents inside your product, doing jobs for your users/)).toBeTruthy();
      for (const example of EXAMPLES) expect(screen.getByRole("button", { name: example.name })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Describe it" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Just chat with Stigmer" })).toBeTruthy();
      expect(screen.queryByRole("group", { name: "Composer" })).toBeNull();
    });

    it("describes each card by whose product it is and what goes in and comes out", async () => {
      const { client } = setup();
      launch(client);
      const card = await screen.findByRole("button", { name: VARIANCE.name });
      expect(card.getAttribute("aria-describedby")).toBeTruthy();
      expect(within(card).getByText(VARIANCE.for)).toBeTruthy();
      expect(within(card).getByText(VARIANCE.gives)).toBeTruthy();
      expect(within(card).getByText(VARIANCE.gets)).toBeTruthy();
      expect(within(card).getByText("ledger.csv")).toBeTruthy();
    });

    it("is off unless the host asks for it", async () => {
      const { client } = setup();
      launch(client, { firstQuestion: false });
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
    });

    it("is not asked where something has run", async () => {
      const { client } = setup({ ran: 3 });
      launch(client);
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
    });

    it("is not asked of a member who may not make agents", async () => {
      const { client } = setup({ canManage: false });
      launch(client);
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
    });

    it("never meets a person a deep link sends to a specific agent", async () => {
      const { client, getRunSummary } = setup();
      launch(client, { initialAgentRef: { org: "acme", slug: "reviewer" } });
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
      expect(getRunSummary).not.toHaveBeenCalled();
    });

    it("never meets a person a plugin page's Start a chat sends to chat with that plugin", async () => {
      const { client, getRunSummary } = setup();
      launch(client, { initialPluginRefs: [{ org: "acme", slug: "ledger-tools" }] });
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
      expect(getRunSummary).not.toHaveBeenCalled();
    });

    it("never meets a curated audience, whose agent the platform chose", async () => {
      const { client, getRunSummary } = setup();
      launch(client, { audience: "endUser" });
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
      expect(getRunSummary).not.toHaveBeenCalled();
    });

    it("is not asked when whether anything has run cannot be read", async () => {
      const { client, getRunSummary } = setup({ summaryFails: true });
      launch(client);
      await waitFor(() => expect(getRunSummary).toHaveBeenCalled());
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
    });

    it("gives way to a deep link that arrives after the question showed", async () => {
      const { client } = setup();
      const { relaunch } = launch(client);
      await screen.findByRole("heading", { level: 1, name: QUESTION });
      relaunch({ initialAgentRef: { org: "acme", slug: "reviewer" } });
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
    });

    it("asks another organization afresh: one organization's Just chat or pick never carries over", async () => {
      const { client } = setup();
      const { relaunch } = launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));
      await screen.findByText("files: ledger.csv");
      relaunch({ org: PARENT_ID });
      expect(await screen.findByRole("heading", { level: 1, name: QUESTION })).toBeTruthy();
      expect(screen.queryByText("files: ledger.csv")).toBeNull();
      expect(flow.setAgentRef).toHaveBeenCalledWith(null);
    });

    it("never meets a guest", async () => {
      const { client, getRunSummary } = setup();
      launch(client, { audience: "guest", initialAgentRef: { org: "acme", slug: "helper" } });
      await screen.findByRole("group", { name: "Composer" });
      expect(screen.queryByText(QUESTION)).toBeNull();
      expect(getRunSummary).not.toHaveBeenCalled();
    });

    it("holds its place while the answer is pending: neither the question nor the composer flashes", async () => {
      const { client, getRunSummary } = setup({ summaryNeverAnswers: true });
      launch(client);
      await waitFor(() => expect(getRunSummary).toHaveBeenCalled());
      expect(screen.getByText("Loading").closest("[aria-busy=true]")).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
      expect(screen.queryByText(TODAY)).toBeNull();
      expect(screen.queryByRole("group", { name: "Composer" })).toBeNull();
    });
  });

  describe("a pick", () => {
    it("makes the example's agent with create, and the composer holds the agent, its sample and its first message", async () => {
      const { client, agent } = setup();
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));

      expect(await screen.findByRole("heading", { level: 1, name: "Send it the sample" })).toBeTruthy();
      expect(agent.create).toHaveBeenCalledTimes(1);
      expect(agent.create.mock.calls[0]![0]).toMatchObject({
        name: "Variance Reporter",
        slug: "variance-reporter",
        org: ORG_ID,
        instructions: VARIANCE.agent.instructions,
        disallowedTools: ["Bash"],
      });
      expect(agent.apply).not.toHaveBeenCalled();
      const composer = screen.getByRole("group", { name: "Composer" });
      expect(within(composer).getByText(`agent: ${ORG_ID}/variance-reporter`)).toBeTruthy();
      expect(within(composer).getByText("files: ledger.csv")).toBeTruthy();
      expect(within(composer).getByText(`message: ${VARIANCE.message}`)).toBeTruthy();
      // The first run asks for nothing but Send: no mode, engine, model,
      // workspace or configure item, and the agent just made stays put.
      expect(within(composer).getByText("controls: attach, agent locked")).toBeTruthy();
      expect(await screen.findByText("Variance Reporter is made. Its sample ledger is attached.")).toBeTruthy();
    });

    it("lands focus on what was made and says so politely", async () => {
      const { client } = setup();
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));
      const line = await screen.findByText("Variance Reporter is made. Its sample ledger is attached.");
      await waitFor(() => expect(document.activeElement?.contains(line)).toBe(true));
      expect(screen.getByText("Variance Reporter is made.", { selector: "[aria-live=polite]" })).toBeTruthy();
    });

    it("attaches every sample of a two-file example and says so", async () => {
      const { client } = setup();
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: INVOICE.name }));
      expect(await screen.findByText("files: invoice-4471.csv, po-2210.csv")).toBeTruthy();
      expect(await screen.findByText("Invoice Matcher is made. Its sample invoice and purchase order are attached.")).toBeTruthy();
    });

    it("uses an agent whose name is taken as it is: read by its name, never applied over", async () => {
      const { client, agent } = setup({
        create: async () => {
          throw taken();
        },
      });
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));
      expect(await screen.findByText(`agent: ${ORG_ID}/variance-reporter`)).toBeTruthy();
      expect(agent.getByReference).toHaveBeenCalledWith({ org: ORG_ID, slug: "variance-reporter" });
      expect(agent.apply).not.toHaveBeenCalled();
    });

    it("shows the key step under the chosen bar when nothing can run, then the composer once the key is in", async () => {
      const { client, calls } = setup({ readiness: NOTHING_CONNECTED });
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));

      expect(await screen.findByRole("heading", { level: 1, name: "One more thing before it runs" })).toBeTruthy();
      expect(await screen.findByText("Variance Reporter is made. Its sample ledger is attached.")).toBeTruthy();
      expect(screen.queryByText("Connect a model provider to start")).toBeNull();
      expect(screen.queryByRole("group", { name: "Composer" })).toBeNull();
      const card = await screen.findByRole("article", { name: "Anthropic" });
      fireEvent.change(await within(card).findByLabelText("Anthropic API key"), { target: { value: "sk-ant-first" } });
      fireEvent.click(within(card).getByRole("button", { name: "Connect Anthropic" }));

      expect(await screen.findByRole("heading", { level: 1, name: "Send it the sample" })).toBeTruthy();
      expect(calls.setKey).toHaveBeenCalled();
      const composer = screen.getByRole("group", { name: "Composer" });
      expect(within(composer).getByText("files: ledger.csv")).toBeTruthy();
      expect(within(composer).getByText(`message: ${VARIANCE.message}`)).toBeTruthy();
      expect(within(composer).getByRole("button", { name: "Send message" })).toHaveProperty("disabled", false);
    });

    it("asks for the key the chosen agent's own model needs (stigmer/stigmer#4064)", async () => {
      const { client, agent } = setup({ readiness: NOTHING_CONNECTED });
      agent.getByReference.mockImplementation(
        async () => create(AgentSchema, { metadata: { org: ORG_ID }, spec: { harness: Harness.STIGMER, runConfig: { modelName: "gpt-5" } } }) as never,
      );
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));

      expect(await screen.findByRole("article", { name: "OpenAI" })).toBeTruthy();
      expect(screen.queryByRole("article", { name: "Anthropic" })).toBeNull();
    });

    it("says why under the chosen bar instead of a second line about the model", async () => {
      const { client } = setup({ readiness: NOTHING_CONNECTED });
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));

      expect(await screen.findByRole("heading", { level: 1, name: "One more thing before it runs" })).toBeTruthy();
      expect(
        await screen.findByText(/^Your agents think with a model\. Stigmer uses your own Anthropic key, so you pay Anthropic directly\./),
      ).toBeTruthy();
      expect(screen.queryByText(/It needs a model to think with/)).toBeNull();
    });

    it("goes back to the cards on Change, clearing the picked agent, and a second pick mounts its own composer", async () => {
      const { client } = setup();
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));
      await screen.findByText("files: ledger.csv");
      fireEvent.click(screen.getByRole("button", { name: "Change" }));

      expect(await screen.findByRole("heading", { level: 1, name: QUESTION })).toBeTruthy();
      expect(flow.setAgentRef).toHaveBeenCalledWith(null);
      fireEvent.click(screen.getByRole("button", { name: INVOICE.name }));
      expect(await screen.findByText(`agent: ${ORG_ID}/invoice-matcher`)).toBeTruthy();
      expect(screen.getByText("files: invoice-4471.csv, po-2210.csv")).toBeTruthy();
    });
  });

  describe("describe your own", () => {
    it("makes their words the instructions, with the line about files, under the next free name", async () => {
      const { client, agent } = setup({
        create: async (input) => {
          if (input.slug === "your-agent") throw taken();
          return { metadata: { org: ORG_ID, slug: input.slug, name: input.name } };
        },
      });
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: "Describe it" }));
      const words = "Read a user's shipping manifest and list every late parcel.";
      fireEvent.change(screen.getByLabelText("Describe your own"), { target: { value: words } });
      fireEvent.click(screen.getByRole("button", { name: "Make this agent" }));

      expect(await screen.findByRole("heading", { level: 1, name: "Give it a first job" })).toBeTruthy();
      expect(agent.create.mock.calls.map(([input]) => input.slug)).toEqual(["your-agent", "your-agent-2"]);
      expect(agent.create.mock.calls[1]![0]).toMatchObject({ name: "Your agent 2", instructions: `${words}\n\n${OWN_AGENT_FILE_LINE}` });
      expect(agent.getByReference).not.toHaveBeenCalled();
      const composer = screen.getByRole("group", { name: "Composer" });
      expect(within(composer).getByText(`agent: ${ORG_ID}/your-agent-2`)).toBeTruthy();
      expect(within(composer).getByText("files:")).toBeTruthy();
      expect(within(composer).getByText("placeholder: Attach one of your own files and say what you need")).toBeTruthy();
    });

    it("describes the agent by the first line of their words, cut at a word when it runs long", async () => {
      const { client, agent } = setup();
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: "Describe it" }));
      const words = `${"Read every shipping manifest a user uploads and ".repeat(5)}list the late parcels.\nThen sort them by how late they are.`;
      fireEvent.change(screen.getByLabelText("Describe your own"), { target: { value: words } });
      fireEvent.click(screen.getByRole("button", { name: "Make this agent" }));
      await screen.findByRole("heading", { level: 1, name: "Give it a first job" });
      const description = agent.create.mock.calls[0]![0].description ?? "";
      expect(description.endsWith("\u2026")).toBe(true);
      expect(description.length).toBeLessThanOrEqual(161);
      expect(words.startsWith(description.slice(0, -1))).toBe(true);
      expect(description.slice(0, -1).endsWith(" ")).toBe(false);
    });

    it("goes back to the examples from the open box", async () => {
      const { client } = setup();
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: "Describe it" }));
      fireEvent.click(screen.getByRole("button", { name: "Back to examples" }));
      expect(await screen.findByRole("button", { name: "Describe it" })).toBeTruthy();
      expect(screen.queryByLabelText("Describe your own")).toBeNull();
    });

    it("says who can when the server refuses a described agent", async () => {
      const { client } = setup({
        create: async () => {
          throw new StigmerError("permission-denied", "not allowed", Code.PermissionDenied);
        },
      });
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: "Describe it" }));
      fireEvent.change(screen.getByLabelText("Describe your own"), { target: { value: "Summarize a report." } });
      fireEvent.click(screen.getByRole("button", { name: "Make this agent" }));
      const alert = await screen.findByRole("alert");
      expect(within(alert).getByText("Your agent wasn't made.")).toBeTruthy();
      expect(within(alert).getByText(/You can't make agents in this organization/)).toBeTruthy();
    });

    it("says so after ten taken names instead of trying forever", async () => {
      const { client, agent } = setup({
        create: async () => {
          throw taken();
        },
      });
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: "Describe it" }));
      fireEvent.change(screen.getByLabelText("Describe your own"), { target: { value: "Summarize a report." } });
      fireEvent.click(screen.getByRole("button", { name: "Make this agent" }));
      const alert = await screen.findByRole("alert");
      expect(within(alert).getByText("Your agent wasn't made.")).toBeTruthy();
      expect(within(alert).getByText(/already has 10 agents named Your agent/)).toBeTruthy();
      expect(agent.create).toHaveBeenCalledTimes(10);
    });
  });

  describe("the ways out and the failures", () => {
    it("Just chat returns today's launcher, with no agent picked", async () => {
      const { client } = setup();
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: "Just chat with Stigmer" }));
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.getByText("agent: none")).toBeTruthy();
      expect(flow.setAgentRef).toHaveBeenCalledWith(null);
      // Every later composer has its controls back (whether the engine
      // shows is the launcher's own rule, not the first run's).
      expect(screen.getByText(/^controls: mode, (engine, )?model, workspace, attach, settings, vaults, plugins, skills$/)).toBeTruthy();
    });

    it("says who can when the server refuses, with Try again and Just chat", async () => {
      const { client, agent } = setup({
        create: async () => {
          throw new StigmerError("permission-denied", "not allowed", Code.PermissionDenied);
        },
      });
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));
      const alert = await screen.findByRole("alert");
      expect(within(alert).getByText("Variance Reporter wasn't made.")).toBeTruthy();
      expect(within(alert).getByText("You can't make agents in this organization. An admin can make it and share it with you.")).toBeTruthy();
      fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(agent.create).toHaveBeenCalledTimes(2));
      expect(within(alert).getByRole("button", { name: "Just chat with Stigmer" })).toBeTruthy();
    });

    it("says what the server said for any other failure, and that nothing changed", async () => {
      const { client } = setup({
        create: async () => {
          throw new StigmerError("unavailable", "The server is restarting", Code.Unavailable);
        },
      });
      launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));
      const alert = await screen.findByRole("alert");
      expect(within(alert).getByText("The server is restarting. Nothing in your organization changed.")).toBeTruthy();
    });

    it("ends once its session is created: the launcher, kept mounted, does not ask again", async () => {
      const { client } = setup();
      const { onSessionCreated } = launch(client);
      fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));
      fireEvent.click(await screen.findByRole("button", { name: "Send message" }));
      await waitFor(() => expect(onSessionCreated).toHaveBeenCalledWith("ses_first"));
      expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
      expect(screen.queryByText(QUESTION)).toBeNull();
    });
  });
});

describe("CON-11 the console offers the coding-agent door from the first question, with its own address in the prompt", () => {
  const LINK = "Let your coding agent set it up";
  const PROMPT =
    "Set up Stigmer for this project. Install the latest command line (`npm install -g @stigmer/cli@latest`, or `brew install stigmer/tap/stigmer`), and if `stigmer version` is older than `npm view @stigmer/cli version`, update it first. Then run `stigmer coding-agent` and follow what it prints.";

  it("shows the prompt open under the cards, naming this console's address; its line closes and reopens it", async () => {
    const { client } = setup();
    launch({ ...client, baseUrl: "https://stigmer.acme.test/" });
    const link = await screen.findByRole("button", { name: LINK });
    expect(screen.getByText(/Rather hand it to Claude Code, Cursor or Codex\?/)).toBeTruthy();
    expect(link.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(`${PROMPT} Use the Stigmer at https://stigmer.acme.test.`)).toBeTruthy();
    expect(screen.getByText(/Paste this into your coding agent, in your app's folder/)).toBeTruthy();

    fireEvent.click(link);
    expect(link.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/stigmer coding-agent/)).toBeNull();

    fireEvent.click(link);
    expect(link.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(`${PROMPT} Use the Stigmer at https://stigmer.acme.test.`)).toBeTruthy();
  });

  it("never scrolls the page to the prompt on load, and brings it into view when the person reopens it", async () => {
    const scrollIntoView = vi.fn();
    const was = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Object.defineProperty(Element.prototype, "scrollIntoView", { value: scrollIntoView, configurable: true, writable: true });
    try {
      const { client } = setup();
      launch(client);
      const link = await screen.findByRole("button", { name: LINK });
      expect(link.getAttribute("aria-expanded")).toBe("true");
      expect(scrollIntoView).not.toHaveBeenCalled();

      fireEvent.click(link);
      expect(scrollIntoView).not.toHaveBeenCalled();
      fireEvent.click(link);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    } finally {
      if (was) Object.defineProperty(Element.prototype, "scrollIntoView", was);
      else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("copies the prompt as shown", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { client } = setup();
    launch({ ...client, baseUrl: "https://stigmer.acme.test" });
    await screen.findByRole("button", { name: LINK });
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${PROMPT} Use the Stigmer at https://stigmer.acme.test.`));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("leaves the address out when the console does not know its public one", async () => {
    const { client } = setup();
    launch(client);
    await screen.findByRole("button", { name: LINK });
    expect(screen.getByText(PROMPT)).toBeTruthy();
  });

  it("is never shown to a member who may not make agents", async () => {
    const { client } = setup({ canManage: false });
    launch({ ...client, baseUrl: "https://stigmer.acme.test" });
    expect(await screen.findByRole("heading", { level: 1, name: TODAY })).toBeTruthy();
    expect(screen.queryByRole("button", { name: LINK })).toBeNull();
  });
});

describe("the coding-agent prompt names the console when it is not the server's own address (stigmer#3229)", () => {
  it("adds the console's address to the server's sentence only when they differ", () => {
    expect(codingAgentPrompt("https://api.dev.stigmer.ai", "https://app.dev.stigmer.ai")).toBe(
      `${CODING_AGENT_PROMPT} Use the Stigmer at https://api.dev.stigmer.ai; its console is https://app.dev.stigmer.ai.`,
    );
    expect(codingAgentPrompt("https://stigmer.acme.test", null)).toBe(
      `${CODING_AGENT_PROMPT} Use the Stigmer at https://stigmer.acme.test.`,
    );
    // No server address, no console sentence: the guide's defaults apply.
    expect(codingAgentPrompt(null, "https://app.dev.stigmer.ai")).toBe(CODING_AGENT_PROMPT);
  });

  it("takes the page's https origin as the console only when the API is elsewhere", () => {
    expect(consoleAddressFor("https://app.dev.stigmer.ai", "https://api.dev.stigmer.ai")).toBe(
      "https://app.dev.stigmer.ai",
    );
    // One origin for both, as an open-source server serves its console.
    expect(consoleAddressFor("https://stigmer.acme.test", "https://stigmer.acme.test/")).toBeNull();
    // A desktop app's webview and a local development page are no address to open.
    expect(consoleAddressFor("http://tauri.localhost", "http://localhost:7234")).toBeNull();
    expect(consoleAddressFor("tauri://localhost", "http://localhost:7234")).toBeNull();
    expect(consoleAddressFor("http://localhost:3000", "http://localhost:7234")).toBeNull();
    expect(consoleAddressFor("https://app.stigmer.ai", null)).toBeNull();
    expect(consoleAddressFor("https://app.stigmer.ai", "not a url")).toBeNull();
  });
});

describe("CON-07 the key step says why, where to get a key, and checks it live; a rejected key is refused in plain words and an unchecked one is said", () => {
  const REJECTED = "Anthropic rejected this key. Check that it is a valid, active API key and try again.";
  const UNCHECKED = "Anthropic didn't answer, so the key is saved but not checked. You can send now; if the key doesn't work, the run stops and says why.";

  async function pickAndSaveKey(key: string) {
    fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));
    const card = await screen.findByRole("article", { name: "Anthropic" });
    expect(within(card).getByRole("link", { name: /Get a key at console\.anthropic\.com/ })).toBeTruthy();
    fireEvent.change(await within(card).findByLabelText("Anthropic API key"), { target: { value: key } });
    fireEvent.click(within(card).getByRole("button", { name: "Connect Anthropic" }));
    return card;
  }

  it("refuses a rejected key in the provider check's words and keeps the box, then takes the right one", async () => {
    const { client, calls } = setup({ readiness: NOTHING_CONNECTED, keyCheck: ProviderKeyCheck.checked });
    const accept = calls.setKey.getMockImplementation()!;
    calls.setKey.mockImplementationOnce(async () => {
      throw new StigmerError("invalid-argument", REJECTED, 3);
    });
    launch(client);
    const card = await pickAndSaveKey("sk-ant-typo");

    expect((await within(card).findByRole("alert")).textContent).toContain(REJECTED);
    expect((within(card).getByLabelText("Anthropic API key") as HTMLInputElement).value).toBe("sk-ant-typo");
    expect(screen.queryByRole("group", { name: "Composer" })).toBeNull();

    calls.setKey.mockImplementation(accept);
    fireEvent.change(within(card).getByLabelText("Anthropic API key"), { target: { value: "sk-ant-right" } });
    fireEvent.click(within(card).getByRole("button", { name: "Connect Anthropic" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Send it the sample" })).toBeTruthy();
    expect(screen.queryByText(UNCHECKED)).toBeNull();
  });

  it("says once, above the composer, that a key the provider did not answer for is saved but not checked", async () => {
    const { client } = setup({ readiness: NOTHING_CONNECTED, keyCheck: ProviderKeyCheck.unchecked });
    launch(client);
    await pickAndSaveKey("sk-ant-quiet");

    expect(await screen.findByRole("heading", { level: 1, name: "Send it the sample" })).toBeTruthy();
    expect((await screen.findByRole("status")).textContent).toBe(UNCHECKED);
    expect(screen.getByRole("button", { name: "Send message" })).toHaveProperty("disabled", false);
  });

  it("says nothing of the check on a later visit, when the key was saved elsewhere", async () => {
    const { client, calls } = setup();
    calls.listKeys.mockResolvedValue({ entries: [storedKey("anthropic", { check: ProviderKeyCheck.unchecked })], nextPageToken: "" });
    launch(client);
    fireEvent.click(await screen.findByRole("button", { name: VARIANCE.name }));

    expect(await screen.findByRole("heading", { level: 1, name: "Send it the sample" })).toBeTruthy();
    expect(screen.queryByText(UNCHECKED)).toBeNull();
  });
});
