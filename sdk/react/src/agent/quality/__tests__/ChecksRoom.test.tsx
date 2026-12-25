/**
 * Pins Quality's Checks room (`ChecksRoom`) around the AI judge: the
 * judge's line says what it does and costs while on, what turning it on
 * would do while off, who sets it and whose key it runs on for a guest, and
 * that its settings couldn't be read when the read fails, with Try again;
 * Change (or Turn it on) opens a pop-up holding the judge's settings form,
 * and closing it reads the judge again, so the line follows a save; while
 * the judge's model has no key a notice says so with an Add a key link to
 * Models & providers, and while the month's limit is reached a notice says
 * when grading starts again; a person who can't edit the agent gets none of
 * the acts; the window picker hands the days to the frame. The room's
 * report (`AgentQualityReportView`) is mounted over an empty report; its
 * counts are pinned by `score/__tests__/AgentQualityReportView.test.tsx`,
 * and the form inside the pop-up by `JudgeSettings.test.tsx`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import type { ModelInfo } from "@stigmer/react-core";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ScoringRuleSchema } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import {
  GetModelReadinessOutputSchema,
  ProviderAvailability,
} from "@stigmer/apis/ai/stigmer/platform/v1/model_readiness_pb";
import { ModelRegistryContext } from "../../../models/ModelRegistryContext";
import { orgWrapper } from "../../../organization/__tests__/org-fixture";
import { emptyReport } from "../../../score/__tests__/quality-fixture";
import type { QualityWindow } from "../../../score/quality-view";
import { ChecksRoom } from "../ChecksRoom";
import { JUDGE_LIMIT_REACHED_REASON, JUDGE_NO_KEY_REASON } from "../JudgeSettings";
import type { AgentViewerNames } from "../../useAgentViewer";

vi.mock("../../../models/ModelSelector.js", () => ({
  ModelSelector: ({ placeholderLabel }: { placeholderLabel?: string }) => <span>{placeholderLabel}</span>,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const agent = create(AgentSchema, { metadata: { id: "agt_1", org: "org_acme", name: "triage" } });

/** Someone in the agent's own organization. */
const MEMBER: AgentViewerNames = { guest: false };

/** Someone in Globex, which the agent of Acme Corp is shared with. */
const GUEST: AgentViewerNames = { guest: true, owner: "Acme Corp", here: "globex" };

const HUB = "/acme/models";

function stored(spec: { readonly modelName?: string } = {}, lastNotGradedReason = "judge timed out") {
  return create(ScoringRuleSchema, {
    metadata: { id: "srl_1", name: "srl_1", org: "org_acme" },
    spec: { agentId: "agt_1", enabled: true, sampleRate: 0.5, monthlyLimitUsd: 20, ...spec },
    status: {
      period: "2026-10",
      spentUsd: 1.5,
      reservedUsd: 0.25,
      graded: 12,
      notGraded: 1,
      lastNotGradedReason,
    },
  });
}

/** What the SDK client throws for NOT_FOUND (its error mapping): grading is off. */
function off() {
  return new StigmerError("not-found", "agent agt_1 has no scoring rule: AI grading is off", Code.NotFound);
}

/** The organization holds no Anthropic key: the picker's model cannot run. */
const NO_ANTHROPIC_KEY = create(GetModelReadinessOutputSchema, {
  providers: [{ provider: "anthropic", availability: ProviderAvailability.missing_from_organization }],
  models: [
    {
      harness: Harness.STIGMER,
      model: "claude-haiku-4-5",
      provider: "anthropic",
      availability: ProviderAvailability.missing_from_organization,
    },
  ],
});

function client(scoringRule: ReturnType<typeof stored> | null, readiness = NO_ANTHROPIC_KEY) {
  return {
    scoringrule: {
      getByAgent: scoringRule === null ? vi.fn().mockRejectedValue(off()) : vi.fn().mockResolvedValue(scoringRule),
      create: vi.fn().mockImplementation(async () => stored()),
      update: vi.fn().mockImplementation(async () => stored()),
    },
    score: {
      getAgentQualityReport: vi.fn(async () => emptyReport()),
      listFlaggedByAgent: vi.fn(async () => ({ entries: [], nextPageToken: "" })),
    },
    identityAccount: {
      whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })),
    },
    platform: { getModelReadiness: vi.fn(async () => readiness) },
  };
}

/** The engine's default as the registry lists it: featured and standard cost. */
const SONNET = {
  modelId: "claude-sonnet-4-6",
  displayName: "Claude Sonnet 4.6",
  provider: "anthropic",
  harness: "stigmer",
  featured: true,
  costTier: "standard",
} as unknown as ModelInfo;

/** The organization wrapper under a model registry that lists the engine's default. */
function wrapWithRegistry(mock: ReturnType<typeof client>) {
  const Base = orgWrapper(mock);
  return function Registry({ children }: { children: ReactNode }) {
    return (
      <ModelRegistryContext.Provider value={{ models: [SONNET], isLoading: false, error: null, refetch: () => {} }}>
        <Base>{children}</Base>
      </ModelRegistryContext.Provider>
    );
  };
}

function renderRoom(
  mock: ReturnType<typeof client>,
  {
    viewer = MEMBER,
    editable = true,
    onDaysChange = vi.fn<(days: QualityWindow) => void>(),
  }: {
    readonly viewer?: AgentViewerNames;
    readonly editable?: boolean;
    readonly onDaysChange?: (days: QualityWindow) => void;
  } = {},
) {
  return render(
    <ChecksRoom
      agent={agent}
      viewer={viewer}
      editable={editable}
      modelsHubHref={HUB}
      days={30}
      onDaysChange={onDaysChange}
    />,
    { wrapper: wrapWithRegistry(mock) },
  );
}

/** The paragraph whose whole text starts with `start`. */
function paragraph(start: string): string {
  return (
    screen.getByText((_, node) => node?.tagName === "P" && node.textContent?.startsWith(start) === true).textContent ??
    ""
  );
}

describe("ChecksRoom", () => {
  it("says what the judge does and costs while it is on, and offers Change", async () => {
    renderRoom(client(stored()));
    await screen.findByText(/^An AI model reads/);
    expect(paragraph("An AI model reads")).toBe(
      "An AI model reads about 1 in 2 finished runs, up to $20 a month, with Claude Sonnet 4.6. $1.50 used in October.",
    );
    expect(screen.getByRole("button", { name: "Change" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Turn it on" })).toBeNull();
  });

  it("says what turning the judge on would do while it is off, and offers Turn it on", async () => {
    renderRoom(client(null));
    await screen.findByText(/^Off\./);
    expect(paragraph("Off.")).toBe(
      "Off. Turn it on and an AI model reads about 1 in 10 finished runs, with Claude Sonnet 4.6, up to $10 a month on acme's own key.",
    );
    expect(screen.getByRole("button", { name: "Turn it on" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  });

  it("tells a guest who sets the judge and whose key it runs on, offering no change", async () => {
    renderRoom(client(null), { viewer: GUEST });
    await screen.findByText(/^Off\./);
    expect(paragraph("Off.")).toBe(
      "Off. While it\u2019s on, an AI model reads about 1 in 10 finished runs, with Claude Sonnet 4.6, up to $10 a month on acme's own key.",
    );
    expect(paragraph("The people who edit")).toBe(
      "The people who edit this agent in Acme Corp set this. Here it runs on globex's own key.",
    );
    expect(screen.queryByRole("button", { name: "Turn it on" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  });

  it("says the judge's settings couldn't be read, and Try again reads them again", async () => {
    const mock = client(stored());
    mock.scoringrule.getByAgent = vi.fn().mockRejectedValueOnce(new Error("server unavailable")).mockResolvedValue(stored());
    renderRoom(mock);
    expect(
      await screen.findByText(
        "Its settings couldn't be read: the store did not answer. Its grades are here, and nothing changed.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^An AI model reads/)).toBeDefined();
    expect(mock.scoringrule.getByAgent).toHaveBeenCalledTimes(2);
  });

  it("opens the judge's settings form in a pop-up from Change", async () => {
    renderRoom(client(stored()));
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog", { name: "The AI judge" });
    const body = within(dialog).getByRole("region", { name: "The AI judge's settings" });
    expect(await within(body).findByLabelText("How often")).toBeDefined();
    expect(within(dialog).getByRole("button", { name: "Turn it off" })).toBeDefined();
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDefined();
    expect(within(body).getByText(/^Runs on acme\u2019s own Anthropic key\.|has no Anthropic key\.$/)).toBeDefined();
  });

  it("reads the judge again when its pop-up closes, so the line follows what was saved", async () => {
    const mock = client(null);
    renderRoom(mock);
    fireEvent.click(await screen.findByRole("button", { name: "Turn it on" }));
    const dialog = await screen.findByRole("dialog", { name: "Turn on the AI judge" });
    await within(dialog).findByRole("button", { name: "Turn it on" });
    // Saved meanwhile (by this pop-up, or another tab): the judge is on now.
    mock.scoringrule.getByAgent.mockReset().mockResolvedValue(stored());
    // The footer's Cancel closes it without writing.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(mock.scoringrule.getByAgent).toHaveBeenCalled());
    expect(await screen.findByText(/^An AI model reads about 1 in 2 finished runs/)).toBeDefined();
  });

  it("says the judge's model has no key, with Add a key linking Models & providers", async () => {
    const mock = client(stored({ modelName: "claude-haiku-4-5" }));
    renderRoom(mock);
    const notice = await screen.findByText(/needs an Anthropic key/);
    expect(notice.textContent).toBe(
      "claude-haiku-4-5 needs an Anthropic key, and acme has none. Add one in Models & providers, or pick another model.",
    );
    expect(screen.getByText("1 run wasn\u2019t graded.")).toBeDefined();
    expect(screen.getByRole("link", { name: "Add a key" }).getAttribute("href")).toBe(HUB);
    fireEvent.click(screen.getByRole("button", { name: "Pick another model" }));
    expect(await screen.findByRole("dialog", { name: "The AI judge" })).toBeDefined();
  });

  it("says so from the last run's reason when the platform default's model has no key", async () => {
    renderRoom(client(stored({}, JUDGE_NO_KEY_REASON)));
    expect(
      await screen.findByText(
        "The judge\u2019s model has no key in acme. Add one in Models & providers, or pick another model.",
      ),
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Add a key" }).getAttribute("href")).toBe(HUB);
  });

  it("says grading has stopped for the month once the limit is reached, and when it starts again", async () => {
    renderRoom(client(stored({}, JUDGE_LIMIT_REACHED_REASON)));
    expect(await screen.findByText("Grading has stopped for October.")).toBeDefined();
    expect(
      screen.getByText(
        "Each grade sets $0.25 aside first, and less than that is left of the $20 limit. 1 run wasn\u2019t graded. It starts again on November 1.",
      ),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Change the limit" }));
    expect(await screen.findByRole("dialog", { name: "The AI judge" })).toBeDefined();
  });

  it("offers a person who can't edit the agent no act on the judge, still saying its trouble", async () => {
    renderRoom(client(stored({ modelName: "claude-haiku-4-5" })), { editable: false });
    await screen.findByText(/needs an Anthropic key/);
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Turn it on" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Add a key" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pick another model" })).toBeNull();
  });

  it("offers a guest no act on the judge's trouble either", async () => {
    renderRoom(client(stored({}, JUDGE_LIMIT_REACHED_REASON)), { viewer: GUEST });
    await screen.findByText("Grading has stopped for October.");
    expect(screen.queryByRole("button", { name: "Change the limit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  });

  it("hands the days picked in How far back to the frame", async () => {
    const onDaysChange = vi.fn<(days: QualityWindow) => void>();
    renderRoom(client(stored()), { onDaysChange });
    const picker = await screen.findByRole("group", { name: "How far back" });
    fireEvent.click(within(picker).getByRole("button", { name: "7 days" }));
    expect(onDaysChange).toHaveBeenCalledWith(7);
  });
});
