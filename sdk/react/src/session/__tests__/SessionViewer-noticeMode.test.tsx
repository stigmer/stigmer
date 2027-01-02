/**
 * The last turn's ending notice sends from outside the chat box — Continue,
 * Run again, Send it again — so the composer's context (which carries the
 * interaction mode the picker shows) is absent. The session view hands the
 * notice's send the picker's mode itself, so the next turn runs in Plan when
 * the picker is on Plan, not the server's Agent default
 * (stigmer/stigmer#4477).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, cleanup } from "@testing-library/react";

vi.mock("../../composer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../composer")>();
  return {
    ...actual,
    SessionComposer: () => <div data-testid="composer-probe" />,
  };
});
vi.mock("../../run/MessageThread", () => ({
  MessageThread: () => <div data-testid="thread-probe" />,
}));
vi.mock("../SessionSummary", () => ({
  SessionSummary: () => <div data-testid="summary-probe" />,
}));

const pageFlow = vi.hoisted(() => ({
  handleSubmit: vi.fn(),
  mode: { current: "plan" as "plan" | "agent" },
}));

const noticeInputs = vi.hoisted(() => [] as Array<{ send: (message: string) => void }>);
vi.mock("../useTurnEndingWiring", () => ({
  useTurnEndingWiring: (input: { send: (message: string) => void }) => {
    noticeInputs.push(input);
    return {
      wiring: { viewer: { canManageProviders: false, canOpenAgent: false, canAct: true, stoppedIt: false } },
      error: null,
      clearError: () => {},
    };
  },
}));

const access = { canSend: true, canDecide: true };
vi.mock("../useSessionAccess", () => ({
  useSessionAccess: () => access,
}));

const stubWorkspace = {
  entries: [],
  hasEntries: false,
  toInput: vi.fn().mockReturnValue([]),
  addGitRepo: vi.fn(),
  addLocalPath: vi.fn(),
  removeEntry: vi.fn(),
  clear: vi.fn(),
};

const stubConv = {
  org: "acme",
  session: { metadata: { id: "ses_1", org: "acme" }, spec: { agentRef: { org: "org_acme", slug: "variance-reporter" } } } as unknown,
  isLoading: false,
  loadError: null,
  turns: [{ executionId: "run_1" }] as unknown[],
  runs: [],
  activeTurn: null,
  activeRun: null,
  activePhase: null as number | null,
  isStreaming: false,
  isConnecting: false,
  sendFollowUp: vi.fn(),
  canSendFollowUp: true,
  isSending: false,
  sendError: null,
  clearSendError: vi.fn(),
  pendingUserMessage: null as string | null,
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
  retryLastSend: vi.fn(),
};

vi.mock("../useSessionPageFlow", () => ({
  useSessionPageFlow: () => ({
    conv: stubConv,
    harness: "stigmer" as const,
    executionTarget: undefined,
    model: [undefined, vi.fn()] as const,
    interactionMode: [pageFlow.mode.current, vi.fn()] as const,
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
    sessionVariables: { entries: [], isEmpty: true, clear: vi.fn(), nextPageToken: "" },
    autoApproveAll: false,
    setAutoApproveAll: vi.fn(),
    answerToolUse: vi.fn(),
    handleSubmit: pageFlow.handleSubmit,
    submitError: null as Error | null,
    displayRun: null,
    allRuns: [],
    sandboxWorkspaceRoot: undefined,
  }),
}));

vi.mock("@stigmer/react-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stigmer/react-core")>()),
  useSessionFiles: () => ({ files: [], isLoading: false, error: null, refetch: () => {} }),
  useStigmer: () => ({
    session: { get: vi.fn() },
    platform: { getServerInfo: async () => ({}) },
    run: {
      getArtifactContent: vi.fn(),
      listBySession: vi.fn(),
    },
  }),
}));

import { SessionViewer } from "../SessionViewer";

beforeEach(() => {
  pageFlow.mode.current = "plan";
  noticeInputs.length = 0;
  access.canSend = true;
  access.canDecide = true;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SessionViewer ending notice send", () => {
  it.each(["plan", "agent"] as const)(
    "sends the notice's acts in the %s mode the picker shows",
    (mode) => {
      pageFlow.mode.current = mode;
      render(<SessionViewer sessionId="ses_1" org="acme" />);

      const input = noticeInputs.at(-1);
      expect(input).toBeDefined();
      input!.send("Continue");

      expect(pageFlow.handleSubmit).toHaveBeenCalledWith("Continue", undefined, { interactionMode: mode });
    },
  );
});
