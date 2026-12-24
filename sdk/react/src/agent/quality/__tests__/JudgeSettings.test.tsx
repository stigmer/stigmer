/**
 * Pins the AI judge's settings form (`JudgeSettingsForm`), as Quality's
 * judge pop-up in Checks holds it, rendered here on its own: an agent with
 * no scoring rule shows grading off as one sentence with the settings'
 * values and no field, and, when editable, switching it on creates the
 * scoring rule with one run in ten and ten dollars a month; a stored
 * scoring rule shows its settings and this month's spend and last
 * not-graded reason; Save and Discard show only once something changed,
 * beside the change in words, Discard returns the stored settings, and a
 * save updates it by id and says "Saved", after which focus goes to the
 * switch, if it was in the bar; an N outside 1 to 100 holds Save and says
 * so; switching off puts every setting back, and the off sentence reads the
 * stored values; "How often" says "one run in N" to a screen reader;
 * read-only, the controls are disabled and no save is offered. The judge's
 * model is named from the registry when none is picked. The judge's
 * questions are listed in words, each with what it checks; a judge model
 * this organization has no key for is asked about before Save keeps it,
 * and while the judge's model has no key (by the picked model, or by the
 * last run's reason) the form says so and links Models & providers. The
 * form is keyed by the agent where it mounts (`../ChecksRoom.tsx`), so
 * another agent's form never says "Saved". The judge's line and its
 * trouble notices in the room are pinned by `ChecksRoom.test.tsx`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import type { ModelInfo } from "@stigmer/react-core";
import { FetchCache, FetchCacheContext } from "@stigmer/react-core/internal";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ScoringRuleSchema, type ScoringRule } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import {
  GetModelReadinessOutputSchema,
  ProviderAvailability,
} from "@stigmer/apis/ai/stigmer/platform/v1/model_readiness_pb";
import { DEFAULT_MODELS_HUB_HREF } from "../../../billing/refusals";
import { sentUpdate } from "../../../internal/__tests__/sent-update";
import { ModelRegistryContext } from "../../../models/ModelRegistryContext";
import { modelReadinessCacheKey } from "../../../models/useModelReadiness";
import { orgWrapper } from "../../../organization/__tests__/org-fixture";
import { JudgeSettingsForm } from "../JudgeSettings";

vi.mock("../../../models/ModelSelector.js", () => ({
  ModelSelector: ({
    onValueChange,
    placeholderLabel,
  }: {
    onValueChange: (modelId: string) => void;
    placeholderLabel?: string;
  }) => (
    <>
      <button type="button" onClick={() => onValueChange("claude-haiku-4-5")}>
        pick a model
      </button>
      <span>{placeholderLabel}</span>
    </>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Where Models & providers is when the host names no other place. */
const HUB = DEFAULT_MODELS_HUB_HREF;

const agent = create(AgentSchema, { metadata: { id: "agt_1", org: "org_acme", name: "triage" } });

function stored(
  spec: { readonly modelName?: string } = {},
  lastNotGradedReason = "judge timed out",
  updatedAtSeconds?: bigint,
) {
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
      audit: updatedAtSeconds === undefined ? undefined : { specAudit: { updatedAt: { seconds: updatedAtSeconds } } },
    },
  });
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

/** The organization now holds an Anthropic key: the picker's model runs. */
const ANTHROPIC_KEY = create(GetModelReadinessOutputSchema, {
  providers: [{ provider: "anthropic", availability: ProviderAvailability.served_by_organization }],
  models: [
    {
      harness: Harness.STIGMER,
      model: "claude-haiku-4-5",
      provider: "anthropic",
      availability: ProviderAvailability.served_by_organization,
    },
  ],
});

function client(scoringRule: ReturnType<typeof stored> | null, readiness = NO_ANTHROPIC_KEY) {
  return {
    scoringrule: {
      getByAgent: scoringRule === null
        ? vi.fn().mockRejectedValue(
            // What the SDK client throws for NOT_FOUND (its error mapping).
            new StigmerError("not-found", "agent agt_1 has no scoring rule: AI grading is off", Code.NotFound),
          )
        : vi.fn().mockResolvedValue(scoringRule),
      create: vi.fn().mockImplementation(async () => stored()),
      update: vi.fn().mockImplementation(async () => stored()),
    },
    identityAccount: {
      whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })),
    },
    platform: { getModelReadiness: vi.fn(async () => readiness) },
  };
}

function wrap(mock: ReturnType<typeof client>) {
  return orgWrapper(mock);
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

/** {@link wrap} under a model registry that lists the engine's default. */
function wrapWithRegistry(mock: ReturnType<typeof client>) {
  const Base = wrap(mock);
  return function Registry({ children }: { children: ReactNode }) {
    return (
      <ModelRegistryContext.Provider value={{ models: [SONNET], isLoading: false, error: null, refetch: () => {} }}>
        <Base>{children}</Base>
      </ModelRegistryContext.Provider>
    );
  };
}

describe("JudgeSettingsForm", () => {
  it("switches grading on for an agent that has none, with the defaults", async () => {
    const mock = client(null);
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    const toggle = await screen.findByRole("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mock.scoringrule.create).toHaveBeenCalledTimes(1));
    expect(mock.scoringrule.create.mock.calls[0]?.[0]).toMatchObject({
      org: "org_acme",
      agentId: "agt_1",
      enabled: true,
      sampleRate: 0.1,
      monthlyLimitUsd: 10,
    });
    expect(mock.scoringrule.update).not.toHaveBeenCalled();
  });

  it("shows the stored settings and this month, and updates by id", async () => {
    const mock = client(stored());
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    const oneIn = (await screen.findByLabelText("How often")) as HTMLInputElement;
    expect(oneIn.value).toBe("2");
    expect(screen.getByText("$1.50")).toBeDefined();
    expect(screen.getByText("$0.25")).toBeDefined();
    expect(screen.getByText("Last not graded: judge timed out")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Monthly limit"), {
      target: { value: "30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mock.scoringrule.update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<ScoringRule>(mock.scoringrule.update);
    expect(sent.id).toBe("srl_1");
    expect(sent.paths).toEqual(["spec.enabled", "spec.sample_rate", "spec.monthly_limit_usd", "spec.model_name"]);
    expect(sent.resource.spec).toMatchObject({ monthlyLimitUsd: 30, sampleRate: 0.5 });
  });

  it("warns that a limit below one grade's maximum cost grades no run", async () => {
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(client(stored())) });
    const limit = await screen.findByLabelText("Monthly limit");
    expect(screen.queryByText(/a limit\s+below \$0\.25 grades no run/)).toBeNull();
    fireEvent.change(limit, { target: { value: "0.1" } });
    expect(screen.getByText(/a limit\s+below \$0\.25 grades no run/)).toBeDefined();
  });

  it("changes the sample and the model, and shows a refused save", async () => {
    const mock = client(stored());
    // Every model can run here: Save asks nothing first.
    mock.platform.getModelReadiness = vi.fn(async () => create(GetModelReadinessOutputSchema, {}));
    mock.scoringrule.update.mockRejectedValueOnce(new Error("unauthorized to update scoring rule"));
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    fireEvent.change(await screen.findByLabelText("How often"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain("unauthorized to update scoring rule");
    expect(sentUpdate<ScoringRule>(mock.scoringrule.update).resource.spec).toMatchObject({
      sampleRate: 0.25,
      modelName: "claude-haiku-4-5",
    });
  });

  it("shows a read that failed for another reason than grading being off", async () => {
    const mock = client(stored());
    mock.scoringrule.getByAgent = vi.fn().mockRejectedValue(new Error("server unavailable"));
    render(<JudgeSettingsForm agent={agent} editable={false} modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    expect(await screen.findByText(/server unavailable/)).toBeDefined();
  });

  it("lists the judge's questions in words, each with what it checks", async () => {
    render(<JudgeSettingsForm agent={agent} editable={false} modelsHubHref={HUB} />, { wrapper: wrap(client(stored())) });
    await screen.findByRole("switch");
    for (const question of ["Did the task.", "Made nothing up.", "Did only what was asked.", "Asked when unclear."]) {
      expect(screen.getByText(question)).toBeDefined();
    }
    expect(screen.getByText("It did what was asked, all of it, or said what it left out.")).toBeDefined();
  });

  it("says off in one sentence with the settings' values, and shows the settings only while the switch is on", async () => {
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrapWithRegistry(client(null)) });
    const toggle = await screen.findByRole("switch", { name: "Grade this agent\u2019s runs with an AI judge" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(
      screen.getByText((_, node) => node?.tagName === "P" && node.textContent?.startsWith("Turn it on") === true)
        .textContent,
    ).toBe(
      "Turn it on and an AI judge grades about 1 in 10 of this agent's finished runs, with Claude Sonnet 4.6, up to $10 a month on your organization's key.",
    );
    expect(screen.queryByLabelText("How often")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change these settings" })).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByLabelText("How often")).toBeDefined();
    expect(screen.getByText("Claude Sonnet 4.6 (default)")).toBeDefined();
    expect(screen.getByText("1 change: turn grading on")).toBeDefined();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByLabelText("How often")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("offers Save and Discard only once something changed, saying the change, and Discard returns the stored settings", async () => {
    const mock = client(stored());
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    const oneIn = (await screen.findByLabelText("How often")) as HTMLInputElement;
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();

    fireEvent.change(oneIn, { target: { value: "1" } });
    expect(screen.getByText("1 change: grade every run")).toBeDefined();
    expect(screen.getByRole("button", { name: "Save" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(oneIn.value).toBe("2");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(mock.scoringrule.update).not.toHaveBeenCalled();
  });

  it("gives focus to the switch once Saved has stood and nothing is left to save", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const mock = client(stored());
      mock.scoringrule.getByAgent = vi
        .fn()
        .mockResolvedValueOnce(stored())
        .mockResolvedValue(stored({}, "judge timed out", 1_800_000_000n));
      render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
      fireEvent.change(await screen.findByLabelText("Monthly limit"), { target: { value: "30" } });
      const save = screen.getByRole("button", { name: "Save" });
      save.focus();
      fireEvent.click(save);
      // The save's fresh read remounts the form with the stored limit: nothing is left to save.
      await waitFor(() => expect(mock.scoringrule.getByAgent).toHaveBeenCalledTimes(2));
      await waitFor(() => expect((screen.getByLabelText("Monthly limit") as HTMLInputElement).value).toBe("20"));
      await waitFor(() => expect(document.activeElement?.textContent).toBe("Saved"));
      act(() => vi.advanceTimersByTime(3000));
      await waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("switch"));
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves focus where the person put it when the bar goes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const mock = client(stored());
      mock.scoringrule.getByAgent = vi
        .fn()
        .mockResolvedValueOnce(stored())
        .mockResolvedValue(stored({}, "judge timed out", 1_800_000_000n));
      render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
      fireEvent.change(await screen.findByLabelText("Monthly limit"), { target: { value: "30" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(mock.scoringrule.getByAgent).toHaveBeenCalledTimes(2));
      await waitFor(() => expect((screen.getByLabelText("Monthly limit") as HTMLInputElement).value).toBe("20"));
      // The person moved on: focus is on the page, not in the bar.
      (document.activeElement as HTMLElement | null)?.blur();
      act(() => vi.advanceTimersByTime(3000));
      await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
      expect(document.activeElement).toBe(document.body);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds Save for an N outside 1 to 100, and says what N may be", async () => {
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(client(stored())) });
    const oneIn = await screen.findByLabelText("How often");
    fireEvent.change(oneIn, { target: { value: "500" } });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("A whole number from 1 to 100.")).toBeDefined();
    fireEvent.change(oneIn, { target: { value: "0" } });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(oneIn, { target: { value: "100" } });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText("A whole number from 1 to 100.")).toBeNull();
  });

  it("puts every setting back when grading stored off is switched on, changed and off again: no change, no bar", async () => {
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrapWithRegistry(client(null)) });
    const toggle = await screen.findByRole("switch");
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("Monthly limit"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("How often"), { target: { value: "500" } });
    fireEvent.click(toggle);
    expect(screen.queryByLabelText("How often")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    const sentence = screen.getByText(
      (_, node) => node?.tagName === "P" && node.textContent?.startsWith("Turn it on") === true,
    ).textContent;
    expect(sentence).toContain("about 1 in 10 of this agent's finished runs");
    expect(sentence).toContain("up to $10 a month");

    fireEvent.click(toggle);
    expect((screen.getByLabelText("How often") as HTMLInputElement).value).toBe("10");
    expect((screen.getByLabelText("Monthly limit") as HTMLInputElement).value).toBe("10");
    expect(screen.getByText("1 change: turn grading on")).toBeDefined();
  });

  it("leaves exactly turning grading off when grading stored on is changed and switched off, and saves only that", async () => {
    const mock = client(stored());
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    fireEvent.change(await screen.findByLabelText("Monthly limit"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("How often"), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.queryByLabelText("How often")).toBeNull();
    expect(screen.getByText("1 change: turn grading off")).toBeDefined();
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(mock.scoringrule.update).toHaveBeenCalledTimes(1));
    expect(sentUpdate<ScoringRule>(mock.scoringrule.update).resource.spec).toMatchObject({
      enabled: false,
      sampleRate: 0.5,
      monthlyLimitUsd: 20,
    });
  });

  it("says what How often means to a screen reader: one run in N", async () => {
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(client(stored())) });
    const oneIn = await screen.findByLabelText("How often");
    const hint = document.getElementById(oneIn.getAttribute("aria-describedby") ?? "");
    expect(hint?.textContent).toBe("Grades one run in N. Set 1 to grade every run.");
  });

  it("says what grading would do to a person who cannot change it, offering no change", async () => {
    render(<JudgeSettingsForm agent={agent} editable={false} modelsHubHref={HUB} />, { wrapper: wrap(client(null)) });
    await screen.findByRole("switch");
    expect(screen.getByText(/^While it is on, an\s+AI judge grades/)).toBeDefined();
    expect(screen.queryByLabelText("How often")).toBeNull();
  });

  it("asks before keeping a judge model this organization has no key for, then says Saved", async () => {
    const mock = client(stored());
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    await screen.findByRole("switch");
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    await waitFor(() => expect(mock.platform.getModelReadiness).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const ask = await screen.findByRole("alert");
    expect(ask.textContent).toContain("Keep claude-haiku-4-5? Runs are not graded until an Anthropic key is added.");
    expect(mock.scoringrule.update).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Keep claude-haiku-4-5" }));
    await waitFor(() => expect(mock.scoringrule.update).toHaveBeenCalledTimes(1));
    expect(sentUpdate<ScoringRule>(mock.scoringrule.update).resource.spec).toMatchObject({
      modelName: "claude-haiku-4-5",
    });
    await waitFor(() =>
      expect(screen.getAllByRole("status").some((region) => region.textContent === "Saved")).toBe(true),
    );
  });

  it("takes the question back when the person picks another model", async () => {
    const mock = client(stored());
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    await screen.findByRole("switch");
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    await waitFor(() => expect(mock.platform.getModelReadiness).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Pick another" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mock.scoringrule.update).not.toHaveBeenCalled();
  });

  it("says the judge's model has no key, linking Models & providers", async () => {
    render(<JudgeSettingsForm agent={agent} editable={false} modelsHubHref="/acme/models" />, {
      wrapper: wrap(client(stored({ modelName: "claude-haiku-4-5" }))),
    });
    const line = await screen.findByText(/needs an Anthropic key, and this organization has none, so runs are not graded/);
    expect(line.textContent).toBe(
      "The judge\u2019s model, claude-haiku-4-5, needs an Anthropic key, and this organization has none, so runs are not graded.",
    );
    expect(screen.getByRole("link", { name: "Add a key in Models & providers" }).getAttribute("href")).toBe("/acme/models");
  });

  it("says so from the last run's reason when the platform default's model has no key", async () => {
    render(<JudgeSettingsForm agent={agent} editable={false} modelsHubHref={HUB} />, {
      wrapper: wrap(client(stored({}, "the judge's model has no key in this organization"))),
    });
    expect(
      await screen.findByText("The judge\u2019s model has no key in this organization, so runs are not graded."),
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Add a key in Models & providers" }).getAttribute("href")).toBe("/models");
  });

  it("no longer says a run's no-key reason once readiness shows the stored model's key is there", async () => {
    const mock = client(stored({ modelName: "claude-haiku-4-5" }, "the judge's model has no key in this organization"), ANTHROPIC_KEY);
    render(<JudgeSettingsForm agent={agent} editable={false} modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    await screen.findByRole("switch");
    await waitFor(() => expect(mock.platform.getModelReadiness).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText(/has no key in this organization, so runs are not graded/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Add a key in Models & providers" })).toBeNull();
  });

  it("offers Save again when the key arrives while it asks about keeping a keyless model", async () => {
    const mock = client(stored());
    mock.platform.getModelReadiness.mockResolvedValueOnce(NO_ANTHROPIC_KEY).mockResolvedValue(ANTHROPIC_KEY);
    const cache = new FetchCache();
    const Org = wrap(mock);
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <FetchCacheContext.Provider value={cache}>
          <Org>{children}</Org>
        </FetchCacheContext.Provider>
      ),
    });
    await screen.findByRole("switch");
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    await waitFor(() => expect(mock.platform.getModelReadiness).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Keep claude-haiku-4-5" });
    act(() => cache.invalidate(modelReadinessCacheKey("org_acme")));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(mock.scoringrule.update).toHaveBeenCalledTimes(1));
  });

  it("keeps Saved shown through the fresh read its own save brings, which remounts the form", async () => {
    const mock = client(stored());
    // The read after the save carries the rule's new update time: the form's key.
    mock.scoringrule.getByAgent = vi
      .fn()
      .mockResolvedValueOnce(stored())
      .mockResolvedValue(stored({}, "judge timed out", 1_800_000_000n));
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    fireEvent.change(await screen.findByLabelText("Monthly limit"), {
      target: { value: "30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mock.scoringrule.getByAgent).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect((screen.getByLabelText("Monthly limit") as HTMLInputElement).value).toBe("20"),
    );
    expect(screen.getAllByRole("status").some((region) => region.textContent === "Saved")).toBe(true);
  });

  it("hands focus from Save to Saved through the remount its fresh read brings", async () => {
    const mock = client(stored());
    mock.scoringrule.getByAgent = vi
      .fn()
      .mockResolvedValueOnce(stored())
      .mockResolvedValue(stored({}, "judge timed out", 1_800_000_000n));
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    fireEvent.change(await screen.findByLabelText("Monthly limit"), {
      target: { value: "30" },
    });
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.click(save);
    await waitFor(() => expect(mock.scoringrule.getByAgent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Saved"));
    expect(document.activeElement?.getAttribute("role")).toBe("status");
  });

  it("says nothing was saved for another agent shown right after a save", async () => {
    const mock = client(stored());
    const { rerender } = render(<JudgeSettingsForm key="agt_1" agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    fireEvent.change(await screen.findByLabelText("Monthly limit"), {
      target: { value: "30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getAllByRole("status").some((region) => region.textContent === "Saved")).toBe(true),
    );
    const other = create(AgentSchema, { metadata: { id: "agt_2", org: "org_acme", name: "billing" } });
    rerender(<JudgeSettingsForm key="agt_2" agent={other} editable modelsHubHref={HUB} />);
    await screen.findByLabelText("Monthly limit");
    expect(screen.queryAllByRole("status").some((region) => region.textContent === "Saved")).toBe(false);
  });

  it("gives focus to Saved once the Keep question's save lands, through the remount its fresh read brings", async () => {
    const mock = client(stored());
    mock.scoringrule.getByAgent = vi
      .fn()
      .mockResolvedValueOnce(stored())
      .mockResolvedValue(stored({}, "judge timed out", 1_800_000_000n));
    render(<JudgeSettingsForm agent={agent} editable modelsHubHref={HUB} />, { wrapper: wrap(mock) });
    await screen.findByRole("switch");
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    await waitFor(() => expect(mock.platform.getModelReadiness).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const keep = await screen.findByRole("button", { name: "Keep claude-haiku-4-5" });
    keep.focus();
    fireEvent.click(keep);
    await waitFor(() => expect(mock.scoringrule.getByAgent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Saved"));
    expect(document.activeElement?.getAttribute("role")).toBe("status");
  });

  it("offers no save and disables the controls when read-only", async () => {
    render(<JudgeSettingsForm agent={agent} editable={false} modelsHubHref={HUB} />, { wrapper: wrap(client(stored())) });
    const toggle = await screen.findByRole("switch");
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
