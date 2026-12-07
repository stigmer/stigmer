// SessionViewer's parts around the messages (stigmer/stigmer#3628): the
// summary above the thread, the header's download and the "How it got
// there" line each follow sessionChrome, so a host can take one away. With
// no summary the thread's own tail says "Thinking…", since no status pill
// does; and a header with nothing in it draws no empty row above the thread.

import type { ReactNode } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock("../../composer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../composer")>();
  return {
    ...actual,
    SessionComposer: () => <div data-testid="composer-probe" />,
  };
});
const threadProps: Record<string, unknown>[] = [];
vi.mock("../../run/MessageThread", () => ({
  MessageThread: (props: Record<string, unknown>) => {
    threadProps.push(props);
    return <div data-testid="thread-probe" />;
  },
}));
vi.mock("../SessionSummary", () => ({
  SessionSummary: (props: { readonly actions?: ReactNode }) => <div data-testid="summary-probe">{props.actions}</div>,
}));
// The header menu is asserted through its real trigger.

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
  session: { metadata: { id: "ses_1", org: "acme" }, spec: {} },
  isLoading: false,
  loadError: null,
  turns: [{ runId: "run_1", items: [], todos: [] }],
  runs: [],
  activeTurn: null,
  activeRun: null,
  activePhase: null,
  isStreaming: false,
  isConnecting: false,
  sendFollowUp: vi.fn(),
  canSendFollowUp: true,
  isSending: false,
  sendError: null,
  clearSendError: vi.fn(),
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
  retryLastSend: vi.fn(),
};

vi.mock("../useSessionPageFlow", () => ({
  useSessionPageFlow: () => ({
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
    sessionVariables: { entries: [], isEmpty: true, clear: vi.fn(), nextPageToken: "" },
    autoApproveAll: false,
    setAutoApproveAll: vi.fn(),
    answerToolUse: vi.fn(),
    handleSubmit: vi.fn(),
    submitError: null as Error | null,
    displayRun: null,
    allRuns: [],
    sandboxWorkspaceRoot: undefined,
  }),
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
  useStigmer: () => ({
    session: { get: vi.fn() },
    // Server info answers the Environment row: a server that predates the field.
    platform: { getServerInfo: async () => ({}) },
    run: {
      getArtifactContent: vi.fn(),
      listBySession: vi.fn(),
    },
  }),
}));

import { SessionViewer } from "../SessionViewer";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  threadProps.length = 0;
});

const exportTrigger = () => screen.queryByRole("button", { name: "Export transcript" });
/** The layout's own control row, drawn only when the header has something to hold. */
const controlRow = (container: HTMLElement) => container.querySelector(".stg\\:justify-end.stg\\:pt-2");

describe("SessionViewer parts", () => {
  it("draws the summary with the header's controls on its title row, and the thread's tail leaves the working state to it", () => {
    const { container } = render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" />);
    expect(screen.getByTestId("summary-probe").contains(exportTrigger())).toBe(true);
    expect(controlRow(container)).toBeNull();
    expect(threadProps.at(-1)!.ambientLiveness).toBe(false);
    expect(threadProps.at(-1)!.showWorkingSteps).toBe(true);
  });

  it("without the summary, the thread's own tail says the agent is thinking, and the download keeps a row of its own", () => {
    const { container } = render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" showSessionSummary={false} />);
    expect(screen.queryByTestId("summary-probe")).toBeNull();
    expect(threadProps.at(-1)!.ambientLiveness).toBe(true);
    expect(controlRow(container)?.contains(exportTrigger())).toBe(true);
  });

  it("without the summary or the download, and nothing else in the header, draws no empty row above the thread", () => {
    const { container } = render(
      <SessionViewer sessionId="ses_1" org="acme" audience="endUser" showSessionSummary={false} transcriptExport={false} />,
    );
    expect(exportTrigger()).toBeNull();
    expect(controlRow(container)).toBeNull();
  });

  it("keeps the host's own actions in the row when the summary and download are gone", () => {
    const { container } = render(
      <SessionViewer
        sessionId="ses_1"
        org="acme"
        showSessionSummary={false}
        transcriptExport={false}
        headerActions={<button type="button">Share</button>}
      />,
    );
    expect(controlRow(container)?.contains(screen.getByRole("button", { name: "Share" }))).toBe(true);
  });

  it("hands the thread the host's word on the How it got there line", () => {
    render(<SessionViewer sessionId="ses_1" org="acme" audience="endUser" showWorkingSteps={false} />);
    expect(threadProps.at(-1)!.showWorkingSteps).toBe(false);
  });
});
