import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, cleanup, fireEvent } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Wiring-contract tests for the `audience` preset and the host slots on the
// session organisms.
//
// The composer and the Config facet (SetupTab) are replaced with
// prop-capturing probes so the tests assert exactly what `audience="endUser"`
// maps to: a locked agent, unwired MCP/skill/vault pickers, and a
// read-only Config facet. The Config facet lives in the session panel's rail,
// so the probe is reached by opening the panel (chip) and picking Config.
// NewSessionViewer forwards the host's `fileReview` to the flow, and a
// guest's SessionViewer offers no Undo on a turn's changed files.
// The molecules' own behavior is covered by their co-located tests.
// ---------------------------------------------------------------------------

type CapturedProps = Record<string, unknown>;

const composerProps: CapturedProps[] = [];
vi.mock("../../composer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../composer")>();
  return {
    ...actual,
    SessionComposer: (props: CapturedProps) => {
      composerProps.push(props);
      return <div data-testid="composer-probe" />;
    },
  };
});

const setupTabProps: CapturedProps[] = [];
vi.mock("../facets/SetupTab", () => ({
  SetupTab: (props: CapturedProps) => {
    setupTabProps.push(props);
    return <div data-testid="setup-probe" />;
  },
  RunConfigSection: (props: CapturedProps) => {
    setupTabProps.push(props);
    return <div data-testid="run-config-probe" />;
  },
}));

const threadProps: CapturedProps[] = [];
vi.mock("../../run/MessageThread", () => ({
  MessageThread: (props: CapturedProps) => {
    threadProps.push(props);
    return <div data-testid="thread-probe" />;
  },
}));

// ---------------------------------------------------------------------------
// Flow stubs — the organisms own these hooks; stub them to a loaded state.
// ---------------------------------------------------------------------------

const stubWorkspace = {
  entries: [],
  hasEntries: false,
  toInput: vi.fn().mockReturnValue([]),
  addGitRepo: vi.fn(),
  addLocalPath: vi.fn(),
  removeEntry: vi.fn(),
  clear: vi.fn(),
};

const stubNewSessionFlow = {
  harness: "stigmer" as const,
  setHarness: vi.fn(),
  agentHasComputer: true,
  modelId: undefined,
  setModelId: vi.fn(),
  agentRef: { org: "acme", slug: "support-bot" },
  setAgentRef: vi.fn(),
  resolution: null,
  setResolution: vi.fn(),
  agentVersion: {
    pinnedHash: "",
    currentHash: "",
    agentName: "",
    isOutdated: false,
    labelOf: (hash: string) => hash.slice(0, 12),
    update: vi.fn(),
    isUpdating: false,
    updateError: null,
  },
  pluginRefs: [],
  setPluginRefs: vi.fn(),
  skillRefs: [],
  setSkillRefs: vi.fn(),
  workspace: stubWorkspace,
  isSubmitting: false,
  submitError: null,
  submit: vi.fn(),
};
const mockUseNewSessionFlow = vi.fn((_options: unknown) => stubNewSessionFlow);
vi.mock("../useNewSessionFlow", () => ({
  useNewSessionFlow: (options: unknown) => mockUseNewSessionFlow(options),
}));

const stubConv = {
  org: "acme",
  session: { spec: {} } as Record<string, unknown>,
  isLoading: false,
  loadError: null,
  turns: [] as Turn[],
  runs: [],
  activeTurn: null,
  activeRun: null,
  activePhase: null,
  isStreaming: false,
  isConnecting: false,
  sendFollowUp: vi.fn(),
  canSendFollowUp: true,
  isSending: false,
  sendError: null as Error | null,
  clearSendError: vi.fn(),
  retryLastSend: vi.fn(),
  pendingUserMessage: null,
  resources: [],
  plugins: [],
  skillRefs: [],
  asks: [],
  answerToolUse: vi.fn(),
  answeringToolUseIds: new Set<string>(),
  fileReviewSets: [],
  fileChangeCaptures: new Map(),
  reviewFileChanges: vi.fn(),
  submittingFileDecisionKeys: new Set<string>(),
  fileDecisionErrors: new Map<string, Error>(),
  streamError: null,
  reconnectStream: vi.fn(),
  answerError: null,
};

const stubSessionPageFlow = {
  conv: stubConv,
  harness: "stigmer" as const,
  executionTarget: undefined,
  model: [undefined, vi.fn()] as const,
  interactionMode: ["agent" as const, vi.fn()] as const,
  agentRef: { org: "acme", slug: "support-bot" },
  setAgentRef: vi.fn(),
  resolution: null,
  setResolution: vi.fn(),
  agentVersion: {
    pinnedHash: "",
    currentHash: "",
    agentName: "",
    isOutdated: false,
    labelOf: (hash: string) => hash.slice(0, 12),
    update: vi.fn(),
    isUpdating: false,
    updateError: null,
  },
  pluginRefs: [],
  setPluginRefs: vi.fn(),
  skillRefs: [],
  setSkillRefs: vi.fn(),
  workspace: stubWorkspace,
  autoApproveAll: false,
  setAutoApproveAll: vi.fn(),
  answerToolUse: vi.fn(),
  handleSubmit: vi.fn(),
  displayRun: null,
  allRuns: [],
  sandboxWorkspaceRoot: undefined,
};
const mockUseSessionPageFlow = vi.fn((_options: unknown) => stubSessionPageFlow);
// Readiness has answered "unknown": the launcher draws its composer and
// nothing blocks Send (the readiness faces have their own suites).
vi.mock("../../models/hub/ModelsHub", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../models/hub/ModelsHub")>();
  return {
    ...actual,
    useModelsHubData: () => ({
      org: "acme",
      orgName: "acme",
      viewer: { canManage: false, local: false },
      providers: null,
      models: null,
      keyOf: () => undefined,
      parentOrgNameOf: () => undefined,
      readinessOf: () => undefined,
      isLoading: false,
      readinessLoading: false,
      error: null,
      refresh: () => {},
    }),
  };
});

vi.mock("../useSessionPageFlow", () => ({
  useSessionPageFlow: (options: unknown) => mockUseSessionPageFlow(options),
}));

// The reader's own access to the conversation: an owner's, unless a case
// says otherwise.
// The ending notice's wiring asks the server (permissions, recover): its own tests prove it.
vi.mock("../useTurnEndingWiring", () => ({
  useTurnEndingWiring: () => ({
    wiring: { viewer: { canManageProviders: false, canOpenAgent: false, canAct: true, stoppedIt: false } },
    error: null,
    clearError: () => {},
  }),
}));

vi.mock("../useSessionAccess", () => ({
  useSessionAccess: () => ({ canSend: true, canDecide: true }),
}));

vi.mock("@stigmer/react-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stigmer/react-core")>()),
  // The conversation's Files read nothing here: the core's hook reads the
  // client from its own context, which this suite does not provide.
  useSessionFiles: () => ({ files: [], isLoading: false, error: null, refetch: () => {} }),
  useStigmer: () => stigmerStub,
}));

// What a pinned chat's setup failure is classified by: the caller's own
// organizations and whether the caller is an app user.
const caller = { orgSlugs: ["acme"], appUser: false };
const stigmerStub = {
  // Server info answers the Environment row: a server that predates the field.
  platform: { getServerInfo: async () => ({}) },
  run: {
    getArtifactContent: vi.fn(),
  },
  organization: {
    listMineAll: async function* () {
      for (const slug of caller.orgSlugs) yield { metadata: { id: `org_${slug}`, slug } };
    },
  },
  identityAccount: {
    whoAmI: async () => ({ spec: { provisioningMode: caller.appUser ? IdentityAccountProvisioningMode.app_user : 0 } }),
  },
};

import { Code, ConnectError } from "@connectrpc/connect";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";
import { StigmerContext } from "@stigmer/react-core";
import type { Stigmer } from "@stigmer/client";
import { AgentChatSetupError } from "../../agent-chat/setup-error";
import { samples } from "../../test";
import type { Turn } from "@stigmer/client";
import { renderOutcomeOf, undecidedTurn } from "./__fixtures__/undecided-turn";
import { NewSessionViewer } from "../NewSessionViewer";
import { SessionViewer } from "../SessionViewer";

const AGENT_REF = { org: "acme", slug: "support-bot" };

function lastComposerProps(): CapturedProps {
  expect(composerProps.length).toBeGreaterThan(0);
  return composerProps.at(-1)!;
}

function lastThreadProps(): CapturedProps {
  expect(threadProps.length).toBeGreaterThan(0);
  return threadProps.at(-1)!;
}

/**
 * The run settings the composer's configure menu offers (engine, model,
 * target, the auto-approve switch): the row's id, and the props its panel's
 * (mocked) run section receives once drawn.
 */
function offeredRunSettings(): { readonly ids: readonly string[]; readonly section: { autoApprove?: unknown } | undefined } {
  const settings = (lastComposerProps().extraSettings ?? []) as readonly { item: { id: string }; panel: React.ReactElement }[];
  setupTabProps.length = 0;
  if (settings[0] !== undefined) render(settings[0].panel);
  return { ids: settings.map((setting) => setting.item.id), section: setupTabProps.at(-1) as { autoApprove?: unknown } | undefined };
}

beforeEach(() => {
  composerProps.length = 0;
  setupTabProps.length = 0;
  threadProps.length = 0;
  stubConv.sendError = null;
  stubConv.session = { spec: {} };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("NewSessionViewer — audience wiring", () => {
  it("integrator (default): full configuration surface, agent unlocked", () => {
    render(
      <NewSessionViewer
        org="acme"
        onSessionCreated={vi.fn()}
        initialAgentRef={AGENT_REF}
      />,
    );

    const props = lastComposerProps();
    expect(props.lockAgent).toBe(false);
    expect(props.onPluginRefsChange).toBeDefined();
    expect(props.onSkillRefsChange).toBeDefined();
    expect(props.enableVaultPicker).toBe(true);
    // The console's own composer offers the harness beside the model.
    expect(props.showHarnessSelector).toBe(true);
    // Run settings, with the auto-approve switch, sit in the composer.
    const run = offeredRunSettings();
    expect(run.ids).toEqual(["run-settings"]);
    expect(run.section?.autoApprove).toBeDefined();
  });

  it("names the agent beside Configure only when the host asks, and never in a curated chat", () => {
    const view = render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} initialAgentRef={AGENT_REF} />);
    expect(lastComposerProps().nameAgent).toBe(false);
    view.rerender(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} initialAgentRef={AGENT_REF} nameAgent />);
    expect(lastComposerProps().nameAgent).toBe(true);
    view.rerender(
      <NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} nameAgent />,
    );
    expect(lastComposerProps().nameAgent).toBe(false);
  });

  it("endUser with a pinned agent: locked agent, integrator pickers unwired", () => {
    render(
      <NewSessionViewer
        org="acme"
        onSessionCreated={vi.fn()}
        audience="endUser"
        initialAgentRef={AGENT_REF}
      />,
    );

    const props = lastComposerProps();
    expect(props.lockAgent).toBe(true);
    expect(props.onPluginRefsChange).toBeUndefined();
    expect(props.onSkillRefsChange).toBeUndefined();
    expect(props.enableVaultPicker).toBe(false);
    // End-user controls survive the curation; the harness is not one.
    expect(props.showHarnessSelector).toBe(false);
    expect(props.showInteractionModePicker).toBe(true);
    // The run settings are offered to an end user too, beside the model picker.
    expect(offeredRunSettings().ids).toEqual(["run-settings"]);
  });

  describe("endUser with a pinned agent that cannot be set up: the cause in the end user's words, and the developer's to onError and the console", () => {
    const cases: readonly {
      readonly reason: string;
      readonly failure: Error;
      readonly caller: { orgSlugs: string[]; appUser: boolean };
      readonly line: string;
      readonly developer: string;
    }[] = [
      {
        reason: "agent-not-found",
        failure: new ConnectError("agent not found", Code.NotFound),
        caller: { orgSlugs: ["acme"], appUser: false },
        line: "This agent isn't available. It may have been renamed or removed.",
        developer: 'acme has no agent named "support-bot"; check the agent prop against the agent\'s slug',
      },
      {
        reason: "no-access",
        failure: new ConnectError("agent not found", Code.NotFound),
        caller: { orgSlugs: [], appUser: true },
        line: "Your account can't use this agent yet. Ask the app's team for access.",
        developer: "your app signs its users in with no role in acme, so they can't see this agent; set a sign-in role in Settings → Embedding",
      },
      {
        reason: "no-access",
        failure: new ConnectError("denied", Code.PermissionDenied),
        caller: { orgSlugs: ["acme"], appUser: false },
        line: "Your account can't use this agent yet. Ask the app's team for access.",
        developer: 'the signed-in account has no access to the agent "support-bot" in acme',
      },
      {
        reason: "organization-not-found",
        failure: new ConnectError("agent not found", Code.NotFound),
        caller: { orgSlugs: ["globex"], appUser: false },
        line: "This chat isn't set up yet, so it can't start.",
        developer: 'none of the signed-in account\'s organizations is named "acme"; check the organization in the agent prop',
      },
      {
        reason: "unreachable",
        failure: new TypeError("Failed to fetch"),
        caller: { orgSlugs: ["acme"], appUser: false },
        line: "Can't reach Stigmer right now. Check your connection and try again.",
        developer: "Stigmer's server can't be reached; check the client's baseUrl and that the server is running",
      },
      {
        reason: "no-credential",
        failure: new ConnectError("no token", Code.Unauthenticated),
        caller: { orgSlugs: ["acme"], appUser: false },
        line: "Sign in to this app to use its chat.",
        developer: "no sign-in reached Stigmer: the client's getAccessToken gave no token, or Stigmer refused the one it gave",
      },
    ];

    it.each(cases)("$reason ($developer)", async ({ reason, failure, caller: who, line, developer }) => {
      Object.assign(caller, who);
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      mockUseNewSessionFlow.mockImplementation(() => ({ ...stubNewSessionFlow, agentRef: null }) as unknown as typeof stubNewSessionFlow);
      try {
        const onError = vi.fn();
        render(
          <StigmerContext.Provider value={stigmerStub as unknown as Stigmer}>
            <NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} onError={onError} />
          </StigmerContext.Provider>,
        );
        // The composer holds Send while the pin resolves and says so itself;
        // the launcher adds words only for a pin that cannot resolve.
        expect(lastComposerProps().sendBlockedReason).toBeUndefined();
        expect(lastComposerProps().initialAgentRef).toEqual(AGENT_REF);

        const reportError = lastComposerProps().onAgentSetupErrorChange as (error: Error | null) => void;
        await act(async () => reportError(failure));
        await vi.waitFor(() => expect(lastComposerProps().sendBlockedReason).toBe(line));
        // Printed once, under the box: no second line of its own.
        expect(screen.queryByRole("alert")).toBeNull();

        expect(onError).toHaveBeenCalledTimes(1);
        const [message, error] = onError.mock.calls[0]! as [string, AgentChatSetupError];
        expect(message).toBe(developer);
        expect(error).toBeInstanceOf(AgentChatSetupError);
        expect(error.reason).toBe(reason);
        expect(error.cause).toBe(failure);
        expect(consoleError).toHaveBeenCalledWith(`Stigmer: ${developer}`, failure);
      } finally {
        Object.assign(caller, { orgSlugs: ["acme"], appUser: false });
        consoleError.mockRestore();
        mockUseNewSessionFlow.mockImplementation(() => stubNewSessionFlow);
      }
    });
  });

  it("any audience: Send waits while the picked agent's engine and run defaults load (stigmer#3481)", () => {
    mockUseNewSessionFlow.mockImplementation(() => ({ ...stubNewSessionFlow, isAgentLoading: true }) as unknown as typeof stubNewSessionFlow);
    try {
      render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} initialAgentRef={AGENT_REF} />);
      expect(lastComposerProps().sendBlockedReason).toBe("Loading the agent\u2026");
      cleanup();
      render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} />);
      expect(lastComposerProps().sendBlockedReason).toBe("Loading the agent\u2026");
    } finally {
      mockUseNewSessionFlow.mockImplementation(() => stubNewSessionFlow);
    }
  });

  it("endUser with a pinned agent that resolved: nothing holds Send", () => {
    render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} />);
    expect(lastComposerProps().sendBlockedReason).toBeUndefined();
    expect(lastComposerProps().onAgentSetupErrorChange).toBeDefined();
  });

  it("integrator with a pinned agent: the composer holds Send for it and says why; the launcher adds no words, and the pin's error is the Configure menu's", () => {
    mockUseNewSessionFlow.mockImplementation(() => ({ ...stubNewSessionFlow, agentRef: null }) as unknown as typeof stubNewSessionFlow);
    try {
      render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} initialAgentRef={AGENT_REF} />);
      expect(lastComposerProps().sendBlockedReason).toBeUndefined();
      expect(lastComposerProps().initialAgentRef).toEqual(AGENT_REF);
      expect(lastComposerProps().onAgentRefChange).toBeDefined();
      expect(lastComposerProps().onAgentSetupErrorChange).toBeUndefined();
    } finally {
      mockUseNewSessionFlow.mockImplementation(() => stubNewSessionFlow);
    }
  });

  it("endUser without a pinned agent: pickers hidden but agent not locked", () => {
    render(
      <NewSessionViewer
        org="acme"
        onSessionCreated={vi.fn()}
        audience="endUser"
      />,
    );

    expect(lastComposerProps().lockAgent).toBe(false);
  });

  it("forwards the host's vault choice and defaultHarness to the flow, and the vault choice to the composer", () => {
    const vaults = [{ org: "acme", slug: "support-tools" }];
    render(
      <NewSessionViewer
        org="acme"
        onSessionCreated={vi.fn()}
        includeMyVault={false}
        vaults={vaults}
        defaultHarness="claude"
      />,
    );

    expect(mockUseNewSessionFlow).toHaveBeenCalledWith(
      expect.objectContaining({ includeMyVault: false, vaults, defaultHarness: "claude" }),
    );
    expect(lastComposerProps()).toMatchObject({ initialIncludeMyVault: false, initialVaultRefs: vaults });
  });

  it.each([
    ["integrator", true],
    ["endUser", true],
    ["guest", false],
  ] as const)("a %s conversation includes My vault by default: %s", (audience, includes) => {
    render(
      <NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience={audience} initialAgentRef={AGENT_REF} />,
    );

    expect(mockUseNewSessionFlow).toHaveBeenCalledWith(expect.objectContaining({ includeMyVault: includes }));
    expect(lastComposerProps().initialIncludeMyVault).toBe(includes);
  });

  it("forwards the host's fileReview to the flow, and leaves it to the audience's default when unset", () => {
    render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} fileReview />);
    expect(mockUseNewSessionFlow).toHaveBeenLastCalledWith(expect.objectContaining({ fileReview: true, audience: "endUser" }));
    cleanup();

    render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} />);
    expect(mockUseNewSessionFlow).toHaveBeenLastCalledWith(expect.objectContaining({ fileReview: undefined }));
  });

  it("forwards the host's own tools to the flow that creates the conversation", () => {
    const tools = [{ name: "register_cloud_account", description: "Show the account form, filled in.", inputSchema: { type: "object", properties: { account_name: { type: "string" } } } }];
    render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} customTools={tools} />);
    expect(mockUseNewSessionFlow).toHaveBeenLastCalledWith(expect.objectContaining({ customTools: tools }));
  });

  it("forwards the host's session context to the flow that creates the conversation", () => {
    render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} sessionContext="Page: March invoices" />);
    expect(mockUseNewSessionFlow).toHaveBeenLastCalledWith(expect.objectContaining({ sessionContext: "Page: March invoices" }));
  });

  it("guest: pure chat — every picker hidden, file uploads and workspace off", () => {
    render(
      <NewSessionViewer
        org="acme"
        onSessionCreated={vi.fn()}
        audience="guest"
        initialAgentRef={AGENT_REF}
      />,
    );

    const props = lastComposerProps();
    expect(props.lockAgent).toBe(true);
    expect(props.onPluginRefsChange).toBeUndefined();
    expect(props.onSkillRefsChange).toBeUndefined();
    expect(props.enableVaultPicker).toBe(false);
    // Guest-only restrictions on top of the endUser curation.
    expect(props.showHarnessSelector).toBe(false);
    expect(props.showInteractionModePicker).toBe(false);
    expect(props.showModelSelector).toBe(false);
    expect(props.enableFiles).toBe(false);
    expect(props.enableGitHub).toBe(false);
    expect(props.workspace).toBeUndefined();
    // The session panel's only toggle is absent for guests.
    expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();
  });

  it("guest: agent binding bypasses the composer's picker machinery", () => {
    render(
      <NewSessionViewer
        org="acme"
        onSessionCreated={vi.fn()}
        audience="guest"
        initialAgentRef={AGENT_REF}
      />,
    );

    // The composer's agent machinery is fully unwired (no picker, no
    // resolution flow — those perform org reads a guest token cannot make)…
    const props = lastComposerProps();
    expect(props.onAgentRefChange).toBeUndefined();
    expect(props.onAgentResolutionChange).toBeUndefined();
    expect(props.initialAgentRef).toBeUndefined();
    // …and the launcher pins the flow to the chat link's agent reference
    // directly, as given.
    expect(stubNewSessionFlow.setAgentRef).toHaveBeenCalledWith(AGENT_REF);
    expect(stubNewSessionFlow.setResolution).toHaveBeenCalledWith({ mode: "direct" });
    // A guest has no My vault, so nothing is disclosed.
    expect(props.disclosePersonalKeys).toBe(false);
  });

  it("guest: forwards the audience to the flow", () => {
    render(
      <NewSessionViewer
        org="acme"
        onSessionCreated={vi.fn()}
        audience="guest"
        initialAgentRef={AGENT_REF}
      />,
    );

    expect(mockUseNewSessionFlow).toHaveBeenCalledWith(
      expect.objectContaining({ audience: "guest" }),
    );
  });
});

describe("SessionViewer — audience wiring", () => {
  it("integrator (default): full configuration surface, agent unlocked", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" />);

    const props = lastComposerProps();
    expect(props.lockAgent).toBe(false);
    expect(props.onPluginRefsChange).toBeDefined();
    expect(props.onSkillRefsChange).toBeDefined();
    expect(props.enableVaultPicker).toBe(true);
    // Run settings, with the auto-approve switch, sit in the composer.
    const run = offeredRunSettings();
    expect(run.ids).toEqual(["run-settings"]);
    expect(run.section?.autoApprove).toBeDefined();
  });

  it("endUser: locked agent, integrator pickers unwired, read-only Setup tab", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" />);

    const props = lastComposerProps();
    expect(props.lockAgent).toBe(true);
    expect(props.onPluginRefsChange).toBeUndefined();
    expect(props.onSkillRefsChange).toBeUndefined();
    expect(props.enableVaultPicker).toBe(false);
    // End-user controls survive the curation.
    expect(props.showInteractionModePicker).toBe(true);
    expect(offeredRunSettings().ids).toEqual(["run-settings"]);
  });

  it("guest: pure chat — every picker hidden, file uploads and workspace off", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" audience="guest" />);

    const props = lastComposerProps();
    expect(props.lockAgent).toBe(true);
    expect(props.onPluginRefsChange).toBeUndefined();
    expect(props.onSkillRefsChange).toBeUndefined();
    expect(props.enableVaultPicker).toBe(false);
    // Guest-only restrictions on top of the endUser curation.
    expect(props.showInteractionModePicker).toBe(false);
    expect(props.showModelSelector).toBe(false);
    expect(props.enableFiles).toBe(false);
    expect(props.enableGitHub).toBe(false);
    expect(props.workspace).toBeUndefined();
    // Agent machinery is fully unwired — the session's agent is bound
    // server-side and its resolution reads are FGA-denied for guests.
    expect(props.onAgentRefChange).toBeUndefined();
    expect(props.onAgentResolutionChange).toBeUndefined();
    // The session panel's only toggle is absent for guests.
    expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();
  });

  it("guest: forwards the audience to the flow", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" audience="guest" />);

    expect(mockUseSessionPageFlow).toHaveBeenCalledWith(
      expect.objectContaining({ audience: "guest" }),
    );
  });

  it("guest: approval mechanics are withheld from the thread", () => {
    // The HITL gate protects the ORG's tools; an anonymous visitor is not
    // its trustee. Guest runs run unattended server-side, so nothing
    // is ever pending on a new run — withholding the callback is the
    // belt-and-braces for pre-existing sessions and direct SDK embedders.
    render(<SessionViewer sessionId="ses_1" org="acme" audience="guest" />);

    const props = lastThreadProps();
    expect(props.onAnswerToolUse).toBeUndefined();
    // Chat interaction survives — a guest owns their own conversation.
    expect(props.onRetrySend).toBeDefined();
  });

  it("integrator: approvals stay wired on the thread", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" />);

    expect(lastThreadProps().onAnswerToolUse).toBeDefined();
  });

  it("hands the composer the conversation's vault choice and who created it", () => {
    stubConv.session = {
      spec: { includeMyVault: true, vaults: [{ org: "acme", slug: "support-tools", kind: 59 }] },
      status: { audit: { specAudit: { createdBy: { id: "ida_creator" } } } },
    };
    render(<SessionViewer sessionId="ses_1" org="acme" />);

    expect(lastComposerProps()).toMatchObject({
      initialIncludeMyVault: true,
      initialVaultRefs: [{ org: "acme", slug: "support-tools" }],
      vaultPickCreatorId: "ida_creator",
    });
  });

  it("puts accessSlot in the header, with no inspector needed", () => {
    render(
      <SessionViewer
        sessionId="ses_1"
        org="acme"
        accessSlot={<button type="button">Manage access</button>}
      />,
    );

    expect(screen.getByRole("button", { name: "Manage access" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();
  });

  it.each([
    ["integrator", true],
    ["observer", true],
    ["endUser", false],
    ["guest", false],
  ] as const)("%s: the thread shows run scores = %s", (audience, shows) => {
    render(<SessionViewer sessionId="ses_1" org="acme" audience={audience} />);
    expect(lastThreadProps().runScores).toBe(shows);
  });

  it("says a session that didn't open in words, with Try again", () => {
    const conv = stubConv as { loadError: Error | null };
    conv.loadError = new Error("Unable to connect to the server.");
    try {
      render(<SessionViewer sessionId="ses_1" org="acme" />);
      expect(screen.getByRole("heading", { name: "This session didn’t open" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    } finally {
      conv.loadError = null;
    }
  });

  it("says the stream is reconnecting, and that the agent keeps working meanwhile", () => {
    const conv = stubConv as { isReconnecting?: boolean };
    const was = conv.isReconnecting;
    conv.isReconnecting = true;
    try {
      render(<SessionViewer sessionId="ses_1" org="acme" />);
      expect(screen.getByText(/Reconnecting… The agent keeps working/)).toBeTruthy();
    } finally {
      conv.isReconnecting = was;
    }
  });

  it("says a plain send failure once, on the unsent bubble, and hands the thread why", () => {
    stubConv.sendError = new Error("the run could not start");
    (stubConv as { pendingUserMessage: string | null }).pendingUserMessage = "Invoices are off by a cent.";
    try {
      render(<SessionViewer sessionId="ses_1" org="acme" />);
      expect(screen.queryByRole("alert")).toBeNull();
      const last = threadProps.at(-1)!;
      expect(last.pendingMessageFailed).toBe(true);
      expect(last.pendingMessageError).toBe(stubConv.sendError);
    } finally {
      (stubConv as { pendingUserMessage: string | null }).pendingUserMessage = null;
    }
  });

  it("still shows a refusal's own notice above the composer when the message stays unsent", async () => {
    const { refusal } = await import("../../billing/__tests__/fixtures");
    stubConv.sendError = refusal("no key", "PROVIDER_KEY_REQUIRED", { org: "acme", provider: "anthropic", model: "m" });
    (stubConv as { pendingUserMessage: string | null }).pendingUserMessage = "Invoices are off by a cent.";
    try {
      render(<SessionViewer sessionId="ses_1" org="acme" />);
      expect(screen.getByRole("alert").textContent).toContain("This organization has no Anthropic key yet.");
    } finally {
      (stubConv as { pendingUserMessage: string | null }).pendingUserMessage = null;
    }
  });

  it("renders the conversation's send error through the send-error banner", () => {
    stubConv.sendError = new Error("the run could not start");
    render(<SessionViewer sessionId="ses_1" org="acme" />);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("the run could not start");
  });

  it("renders a secret-flow refusal as the guide to the missing keys, on the session's gutter", async () => {
    const { StigmerError } = await import("@stigmer/client");
    stubConv.sendError = new StigmerError("failed-precondition", "Linear needs LINEAR_API_KEY: set it in a vault the agent reads", 9);
    render(<SessionViewer sessionId="ses_1" org="acme" />);

    // The guide names the missing key and sits on the session's one gutter.
    const key = screen.getByText("LINEAR_API_KEY");
    expect(key.closest('[class*="@min-[40rem]/session:px-6"]')).not.toBeNull();
  });

  it("renders a provider-key refusal with the link to Models & providers", async () => {
    const { refusal } = await import("../../billing/__tests__/fixtures");
    stubConv.sendError = refusal("This organization has no Anthropic key.", "PROVIDER_KEY_REQUIRED", {
      org: "acme",
      provider: "anthropic",
      model: "claude-sonnet-4-6",
    });
    render(<SessionViewer sessionId="ses_1" org="acme" />);

    expect(screen.getByRole("alert").textContent).toContain("This organization has no Anthropic key yet.");
    expect(screen.getByRole("link", { name: "Open Models & providers" }).getAttribute("href")).toBe("/models");
  });

  it("links the refusal to the host's Models & providers, as the desktop app's hash router needs (stigmer#2698)", async () => {
    const { refusal } = await import("../../billing/__tests__/fixtures");
    stubConv.sendError = refusal("This organization has no Anthropic key.", "PROVIDER_KEY_REQUIRED", {
      org: "acme",
      provider: "anthropic",
      model: "claude-sonnet-4-6",
    });
    render(<SessionViewer sessionId="ses_1" org="acme" modelsHubHref="#/models" />);

    expect(screen.getByRole("link", { name: "Open Models & providers" }).getAttribute("href")).toBe("#/models");
  });

  it("withholds the calls a guest credential is refused: no build from a plan, no file decisions (stigmer#1481)", () => {
    const turn = undecidedTurn("run_1");
    stubConv.turns = [turn];
    try {
      render(<SessionViewer sessionId="ses_1" org="acme" audience="guest" />);
      expect(threadProps.at(-1)!.onBuildFromPlan).toBeUndefined();
      renderOutcomeOf(threadProps.at(-1)!, turn);
      expect(screen.queryByRole("button", { name: "Undo a.ts" })).toBeNull();

      cleanup();
      render(<SessionViewer sessionId="ses_1" org="acme" />);
      expect(threadProps.at(-1)!.onBuildFromPlan).toBeDefined();
      renderOutcomeOf(threadProps.at(-1)!, turn);
      expect(screen.getByRole("button", { name: "Undo a.ts" })).toBeTruthy();
    } finally {
      stubConv.turns = [];
    }
  });

  it("renders a used-up agent hours refusal with the link to the plans", async () => {
    const { refusal } = await import("../../billing/__tests__/fixtures");
    stubConv.sendError = refusal("This organization has used the 10 agent hours its Free plan includes.", "AGENT_HOURS_USED_UP", {
      org: "acme",
      plan: "Free",
      included_hours: "10",
      resets_at: "2026-11-01T00:00:00.000Z",
    });
    render(<SessionViewer sessionId="ses_1" org="acme" />);

    expect(screen.getByRole("alert").textContent).toContain("Your organization has used this month's agent hours.");
    expect(screen.getByRole("link", { name: "View plans" }).getAttribute("href")).toBe("/settings/billing");
  });

  it("tells an app's user whose reply met used-up hours only that the assistant reached its limit (stigmer#3638)", async () => {
    const { refusal } = await import("../../billing/__tests__/fixtures");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    stubConv.sendError = refusal("This organization has used its agent hours.", "AGENT_HOURS_USED_UP", { org: "acme", plan: "Free" });
    render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" />);

    expect(screen.getByRole("alert").textContent).toBe("This assistant has reached its limit for now. Try again later.");
    expect(screen.queryByRole("link", { name: "View plans" })).toBeNull();
    log.mockRestore();
  });
});

describe("owner-pinned runConfig wiring (#664)", () => {
  const PIN = { modelName: "pinned-model", serviceTier: "fast" } as const;

  it("SessionViewer forwards runConfig to the flow and hides the model picker (no dead controls)", () => {
    render(
      <SessionViewer sessionId="ses_1" org="acme" audience="endUser" runConfig={PIN} />,
    );

    expect(mockUseSessionPageFlow).toHaveBeenCalledWith(
      expect.objectContaining({ runConfig: PIN }),
    );
    expect(lastComposerProps().showModelSelector).toBe(false);
  });

  it("SessionViewer keeps the picker for endUser without a pin (the #167 curation contract)", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" />);

    expect(lastComposerProps().showModelSelector).toBe(true);
  });

  it("SessionViewer honors showModelSelector={false} alone — hidden picker, no pin", () => {
    render(
      <SessionViewer sessionId="ses_1" org="acme" showModelSelector={false} />,
    );

    expect(mockUseSessionPageFlow).toHaveBeenCalledWith(
      expect.objectContaining({ runConfig: undefined }),
    );
    expect(lastComposerProps().showModelSelector).toBe(false);
  });

  it("SessionViewer: a tier-only pin (no model) keeps the picker — nothing pins the model", () => {
    // The flow hook itself rejects this shape at render (fail-fast, covered
    // by its own suite); the wiring contract here is only that picker
    // visibility keys on the MODEL pin, never on the tier.
    render(
      <SessionViewer
        sessionId="ses_1"
        org="acme"
        runConfig={{ serviceTier: "standard" }}
      />,
    );

    expect(lastComposerProps().showModelSelector).toBe(true);
  });

  it("NewSessionViewer forwards runConfig to the flow and hides the model picker, as SessionViewer does", () => {
    render(
      <NewSessionViewer
        org="acme"
        onSessionCreated={vi.fn()}
        audience="endUser"
        initialAgentRef={AGENT_REF}
        runConfig={PIN}
      />,
    );

    expect(mockUseNewSessionFlow).toHaveBeenCalledWith(
      expect.objectContaining({ runConfig: PIN }),
    );
    expect(lastComposerProps().showModelSelector).toBe(false);
  });

  it("NewSessionViewer honors showModelSelector={false} alone, as SessionViewer does", () => {
    render(
      <NewSessionViewer
        org="acme"
        onSessionCreated={vi.fn()}
        showModelSelector={false}
      />,
    );

    expect(lastComposerProps().showModelSelector).toBe(false);
  });
});

describe("the mode toggle: kept for an app's users, the host's to turn off, never a guest's", () => {
  it("SessionViewer keeps it for endUser, hides it on showInteractionModePicker={false}, and never gives it to a guest", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" />);
    expect(lastComposerProps().showInteractionModePicker).toBe(true);
    cleanup();

    render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" showInteractionModePicker={false} />);
    expect(lastComposerProps().showInteractionModePicker).toBe(false);
    cleanup();

    render(<SessionViewer sessionId="ses_1" org="acme" audience="guest" showInteractionModePicker />);
    expect(lastComposerProps().showInteractionModePicker).toBe(false);
  });

  it("NewSessionViewer keeps it for endUser, hides it on showInteractionModePicker={false}, and never gives it to a guest", () => {
    render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} />);
    expect(lastComposerProps().showInteractionModePicker).toBe(true);
    cleanup();

    render(
      <NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} showInteractionModePicker={false} />,
    );
    expect(lastComposerProps().showInteractionModePicker).toBe(false);
    cleanup();

    render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="guest" initialAgentRef={AGENT_REF} showInteractionModePicker />);
    expect(lastComposerProps().showInteractionModePicker).toBe(false);
  });
});

describe("the host's five switches, in each place a composer is assembled: each false takes its control from an app's users", () => {
  /** Each composer control, by the host's switch that hides it. */
  const SWITCHES = [
    ["interactionModePicker", "showInteractionModePicker"],
    ["modelSelector", "showModelSelector"],
    ["workspace", "enableWorkspace"],
    ["files", "enableFiles"],
    ["runSettings", "showRunSettings"],
  ] as const;
  type Control = (typeof SWITCHES)[number][0];
  type Switches = Partial<Record<(typeof SWITCHES)[number][1], boolean>>;

  /** What the last composer drawn offers, control by control. */
  function offeredControls(): Record<Control, boolean> {
    const props = lastComposerProps();
    return {
      interactionModePicker: props.showInteractionModePicker === true,
      modelSelector: props.showModelSelector === true,
      workspace: props.workspace !== undefined,
      // The composer's own default is on.
      files: props.enableFiles !== false,
      runSettings: offeredRunSettings().ids.length > 0,
    };
  }

  const PLACES: readonly {
    readonly place: string;
    readonly draw: (switches: Switches) => void;
    /** Today's composer there, for an app's users. */
    readonly today: Record<Control, boolean>;
  }[] = [
    {
      place: "the new conversation",
      draw: (switches) => {
        render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="endUser" initialAgentRef={AGENT_REF} {...switches} />);
      },
      today: { interactionModePicker: true, modelSelector: true, workspace: true, files: true, runSettings: true },
    },
    {
      place: "the conversation before its session exists",
      draw: (switches) => {
        (stubConv as { session: unknown }).session = null;
        render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" {...switches} />);
      },
      // Closed until the session exists, it carries no run settings.
      today: { interactionModePicker: true, modelSelector: true, workspace: true, files: true, runSettings: false },
    },
    {
      place: "the live conversation",
      draw: (switches) => {
        render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" {...switches} />);
      },
      today: { interactionModePicker: true, modelSelector: true, workspace: true, files: true, runSettings: true },
    },
  ];

  describe.each(PLACES)("$place", ({ draw, today }) => {
    it("keeps today's composer when the host says nothing", () => {
      draw({});
      expect(offeredControls()).toEqual(today);
    });

    it.each(SWITCHES)("takes %s away on %s={false}, and nothing else", (control, prop) => {
      draw({ [prop]: false });
      expect(offeredControls()).toEqual({ ...today, [control]: false });
    });

    it("with every switch off, as the handover writes it, offers a message box and Send alone", () => {
      draw({
        showInteractionModePicker: false,
        showModelSelector: false,
        enableWorkspace: false,
        enableFiles: false,
        showRunSettings: false,
      });
      expect(offeredControls()).toEqual({
        interactionModePicker: false,
        modelSelector: false,
        workspace: false,
        files: false,
        runSettings: false,
      });
    });
  });

  it("a guest's composer gets none of them back from a host's true", () => {
    const every = { showInteractionModePicker: true, showModelSelector: true, enableWorkspace: true, enableFiles: true, showRunSettings: true };
    render(<SessionViewer sessionId="ses_1" org="acme" audience="guest" {...every} />);
    expect(Object.values(offeredControls())).toEqual([false, false, false, false, false]);
    cleanup();
    render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} audience="guest" initialAgentRef={AGENT_REF} {...every} />);
    expect(Object.values(offeredControls())).toEqual([false, false, false, false, false]);
  });
});

describe("SessionViewer — the agent version notice and the personal-key disclosure", () => {
  const outdated = {
    ...stubSessionPageFlow.agentVersion,
    pinnedHash: "h_old",
    currentHash: "h_new",
    agentName: "Support Bot",
    isOutdated: true,
    update: vi.fn(),
  };

  afterEach(() => {
    mockUseSessionPageFlow.mockImplementation(() => stubSessionPageFlow);
  });

  it("offers Update only when the conversation runs an older version, and Update moves it", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" />);
    expect(screen.queryByText(/runs an older version/)).toBeNull();
    cleanup();

    mockUseSessionPageFlow.mockImplementation(() => ({ ...stubSessionPageFlow, agentVersion: outdated }));
    render(<SessionViewer sessionId="ses_1" org="acme" />);
    expect(screen.getByText("A newer version of Support Bot is out")).toBeTruthy();
    expect(outdated.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(outdated.update).toHaveBeenCalledTimes(1);
  });

  it.each(["guest", "observer"] as const)("never offers Update to the %s audience", (audience) => {
    mockUseSessionPageFlow.mockImplementation(() => ({ ...stubSessionPageFlow, agentVersion: outdated }));
    render(<SessionViewer sessionId="ses_1" org="acme" audience={audience} />);
    expect(screen.queryByText(/runs an older version/)).toBeNull();
  });

  it("discloses the personal keys before a conversation's first message, never to a guest", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" />);
    expect(lastComposerProps().disclosePersonalKeys).toBe(true);
    cleanup();

    render(<SessionViewer sessionId="ses_1" org="acme" audience="guest" />);
    expect(lastComposerProps().disclosePersonalKeys).toBe(false);
  });

  it("names the keys of the session's pinned version while the next message runs the session's own agent", () => {
    const pinnedSession = {
      spec: { agentRef: { org: "acme", slug: "support-bot" } },
      status: { agentId: "agt_1", agentVersionHash: "h_pinned" },
    };
    // A conversation with no turn yet, on its own agent: disclosed, from the pin.
    mockUseSessionPageFlow.mockImplementation(() => ({
      ...stubSessionPageFlow,
      conv: { ...stubConv, session: pinnedSession },
    }));
    render(<SessionViewer sessionId="ses_1" org="acme" />);
    expect(lastComposerProps().disclosePersonalKeys).toBe(true);
    expect(lastComposerProps().personalKeysVersionHash).toBe("h_pinned");
    cleanup();

    // Turns already ran on that agent: nothing new to disclose.
    mockUseSessionPageFlow.mockImplementation(() => ({
      ...stubSessionPageFlow,
      conv: { ...stubConv, session: pinnedSession, turns: [samples.turn()] },
    }));
    render(<SessionViewer sessionId="ses_1" org="acme" />);
    expect(lastComposerProps().disclosePersonalKeys).toBe(false);
    cleanup();

    // The person picked another agent: disclosed, from that agent's current version.
    mockUseSessionPageFlow.mockImplementation(() => ({
      ...stubSessionPageFlow,
      agentRef: { org: "acme", slug: "other-bot" },
      conv: { ...stubConv, session: pinnedSession, turns: [samples.turn()] },
    }));
    render(<SessionViewer sessionId="ses_1" org="acme" />);
    expect(lastComposerProps().disclosePersonalKeys).toBe(true);
    expect(lastComposerProps().personalKeysVersionHash).toBeUndefined();
  });

  it("the launcher discloses the personal keys for a signed-in person", () => {
    render(<NewSessionViewer org="acme" onSessionCreated={vi.fn()} />);
    expect(lastComposerProps().disclosePersonalKeys).toBe(true);
  });
});
