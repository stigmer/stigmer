/**
 * Pins the AI judge's pop-up body (`JudgeSettingsForm`), as Quality's
 * Checks holds it, rendered here on its own: its three rows (How often,
 * Monthly limit, Model), each with its line, shown whether the judge is on
 * or off; off, "Nothing is graded until you turn it on…" and Cancel and
 * Turn it on, which creates the scoring rule with one run in ten and ten
 * dollars a month and closes; on, this month's line ("October so far: 12
 * runs graded, $1.50. 1 not graded.") and Turn it off, Cancel and Save:
 * Save waits for a change, updates by id and closes; Turn it off writes at
 * once, the other settings as stored; Cancel writes nothing. A limit below
 * one grade's cost says it grades no run; an N outside 1 to 100 holds
 * Save. The Model row names whose key the judge runs on ("Runs on Acme's
 * own Anthropic key."), or that the organization has none for a picked
 * model, which is asked about before it is kept; while the judge's model
 * has no key (by the picked model, or by the last run's reason) the
 * pop-up says so and links Models & providers. Read-only, the controls
 * are disabled and only Close is offered. The judge's line and its trouble
 * notices in the room are pinned by `ChecksRoom.test.tsx`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import type { ModelInfo } from "@stigmer/react-core";
import { FetchCache, FetchCacheContext } from "@stigmer/react-core/internal";
import { modelReadinessCacheKey } from "../../../models/useModelReadiness";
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
import { orgWrapper } from "../../../organization/__tests__/org-fixture";
import { JudgeSettingsForm, monthNameOf } from "../JudgeSettings";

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

function form(props: { readonly editable?: boolean; readonly modelsHubHref?: string; readonly orgName?: string } = {}) {
  const onClose = vi.fn();
  const element = (
    <JudgeSettingsForm
      agent={agent}
      editable={props.editable ?? true}
      modelsHubHref={props.modelsHubHref ?? HUB}
      orgName={props.orgName ?? "Acme"}
      onClose={onClose}
    />
  );
  return { element, onClose };
}

describe("JudgeSettingsForm", () => {
  it("shows its rows while off, and Turn it on creates the rule with the defaults and closes", async () => {
    const mock = client(null);
    const { element, onClose } = form();
    render(element, { wrapper: wrap(mock) });
    expect(((await screen.findByLabelText("How often")) as HTMLInputElement).value).toBe("10");
    expect((screen.getByLabelText("Monthly limit") as HTMLInputElement).value).toBe("10");
    expect(screen.getByText("Every run is 1 in 1. Fewer runs cost less.")).toBeDefined();
    expect(screen.getByText("Each grade sets $0.25 aside first. At the limit, grading stops until next month.")).toBeDefined();
    expect(screen.getByText("Nothing is graded until you turn it on, and only runs that finish after that.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Turn it off" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Turn it on" }));
    await waitFor(() => expect(mock.scoringrule.create).toHaveBeenCalledTimes(1));
    expect(mock.scoringrule.create.mock.calls[0]?.[0]).toMatchObject({
      org: "org_acme",
      agentId: "agt_1",
      enabled: true,
      sampleRate: 0.1,
      monthlyLimitUsd: 10,
    });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("says this month's runs graded and spend while on, and Save waits for a change, updates by id and closes", async () => {
    const mock = client(stored());
    const { element, onClose } = form();
    render(element, { wrapper: wrap(mock) });
    expect(((await screen.findByLabelText("How often")) as HTMLInputElement).value).toBe("2");
    expect(screen.getByText("October so far: 12 runs graded, $1.50. 1 not graded.")).toBeDefined();
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Monthly limit"), { target: { value: "30" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(mock.scoringrule.update).toHaveBeenCalledTimes(1));
    const sent = sentUpdate<ScoringRule>(mock.scoringrule.update);
    expect(sent.id).toBe("srl_1");
    expect(sent.paths).toEqual(["spec.enabled", "spec.sample_rate", "spec.monthly_limit_usd", "spec.model_name"]);
    expect(sent.resource.spec).toMatchObject({ enabled: true, monthlyLimitUsd: 30, sampleRate: 0.5 });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("turns it off at once, the other settings as stored, whatever the rows hold", async () => {
    const mock = client(stored());
    render(form().element, { wrapper: wrap(mock) });
    fireEvent.change(await screen.findByLabelText("Monthly limit"), { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Turn it off" }));
    await waitFor(() => expect(mock.scoringrule.update).toHaveBeenCalledTimes(1));
    expect(sentUpdate<ScoringRule>(mock.scoringrule.update).resource.spec).toMatchObject({
      enabled: false,
      monthlyLimitUsd: 20,
      sampleRate: 0.5,
    });
  });

  it("writes nothing on Cancel", async () => {
    const mock = client(stored());
    const { element, onClose } = form();
    render(element, { wrapper: wrap(mock) });
    fireEvent.change(await screen.findByLabelText("How often"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mock.scoringrule.update).not.toHaveBeenCalled();
  });

  it("warns that a limit below one grade's maximum cost grades no run", async () => {
    render(form().element, { wrapper: wrap(client(stored())) });
    const limit = await screen.findByLabelText("Monthly limit");
    expect(screen.queryByText("A limit below $0.25 grades no run.")).toBeNull();
    fireEvent.change(limit, { target: { value: "0.1" } });
    expect(screen.getByText("A limit below $0.25 grades no run.")).toBeDefined();
  });

  it("holds Save for an N outside 1 to 100, and says what N may be", async () => {
    render(form().element, { wrapper: wrap(client(stored())) });
    fireEvent.change(await screen.findByLabelText("How often"), { target: { value: "0" } });
    expect(screen.getByText("A whole number from 1 to 100.")).toBeDefined();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("changes the sample and the model, and shows a refused save without closing", async () => {
    const mock = client(stored());
    // Every model can run here: Save asks nothing first.
    mock.platform.getModelReadiness = vi.fn(async () => create(GetModelReadinessOutputSchema, {}));
    mock.scoringrule.update.mockRejectedValueOnce(new Error("unauthorized to update scoring rule"));
    const { element, onClose } = form();
    render(element, { wrapper: wrap(mock) });
    fireEvent.change(await screen.findByLabelText("How often"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain("unauthorized to update scoring rule");
    expect(sentUpdate<ScoringRule>(mock.scoringrule.update).resource.spec).toMatchObject({
      sampleRate: 0.25,
      modelName: "claude-haiku-4-5",
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says it is reading the settings while the first read is out", () => {
    const mock = client(stored());
    mock.scoringrule.getByAgent = vi.fn(() => new Promise<never>(() => undefined));
    render(form().element, { wrapper: wrap(mock) });
    expect(screen.getByText("Reading the AI judge\u2019s settings\u2026")).toBeDefined();
  });

  it("shows a read that failed for another reason than grading being off", async () => {
    const mock = client(stored());
    mock.scoringrule.getByAgent = vi.fn().mockRejectedValue(new Error("server unavailable"));
    render(form({ editable: false }).element, { wrapper: wrap(mock) });
    expect(await screen.findByText(/server unavailable/)).toBeDefined();
  });

  it("names whose key the judge runs on, and the registry's default as the model", async () => {
    render(form().element, { wrapper: wrapWithRegistry(client(stored(), ANTHROPIC_KEY)) });
    expect(await screen.findByText("Runs on Acme\u2019s own Anthropic key.")).toBeDefined();
    expect(screen.getByText("Claude Sonnet 4.6 (default)")).toBeDefined();
  });

  it("asks before keeping a judge model this organization has no key for, then saves and closes", async () => {
    const mock = client(stored());
    const { element, onClose } = form();
    render(element, { wrapper: wrap(mock) });
    await screen.findByLabelText("How often");
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    await waitFor(() => expect(mock.platform.getModelReadiness).toHaveBeenCalled());
    expect(await screen.findByText("Acme has no Anthropic key.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const ask = await screen.findByRole("alert");
    expect(ask.textContent).toContain("Keep claude-haiku-4-5? Runs are not graded until an Anthropic key is added.");
    expect(mock.scoringrule.update).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Keep claude-haiku-4-5" }));
    await waitFor(() => expect(mock.scoringrule.update).toHaveBeenCalledTimes(1));
    expect(sentUpdate<ScoringRule>(mock.scoringrule.update).resource.spec).toMatchObject({ modelName: "claude-haiku-4-5" });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("saves without asking once the key arrives while it asks about keeping a keyless model", async () => {
    const mock = client(stored());
    mock.platform.getModelReadiness.mockResolvedValueOnce(NO_ANTHROPIC_KEY).mockResolvedValue(ANTHROPIC_KEY);
    const cache = new FetchCache();
    const Org = wrap(mock);
    const { element, onClose } = form();
    render(element, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <FetchCacheContext.Provider value={cache}>
          <Org>{children}</Org>
        </FetchCacheContext.Provider>
      ),
    });
    await screen.findByLabelText("How often");
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    await waitFor(() => expect(mock.platform.getModelReadiness).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Keep claude-haiku-4-5" });
    act(() => cache.invalidate(modelReadinessCacheKey("org_acme")));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Keep claude-haiku-4-5" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mock.scoringrule.update).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("takes the question back when the person picks another model", async () => {
    const mock = client(stored());
    render(form().element, { wrapper: wrap(mock) });
    await screen.findByLabelText("How often");
    fireEvent.click(screen.getByRole("button", { name: "pick a model" }));
    await waitFor(() => expect(mock.platform.getModelReadiness).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Pick another" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mock.scoringrule.update).not.toHaveBeenCalled();
  });

  it("says the judge's model has no key, linking Models & providers", async () => {
    render(form({ editable: false, modelsHubHref: "/acme/models" }).element, {
      wrapper: wrap(client(stored({ modelName: "claude-haiku-4-5" }))),
    });
    const line = await screen.findByText(/needs an Anthropic key, and this organization has none, so runs are not graded/);
    expect(line.textContent).toBe(
      "The judge\u2019s model, claude-haiku-4-5, needs an Anthropic key, and this organization has none, so runs are not graded.",
    );
    expect(screen.getByRole("link", { name: "Add a key in Models & providers" }).getAttribute("href")).toBe("/acme/models");
  });

  it("says so from the last run's reason when the platform default's model has no key", async () => {
    render(form({ editable: false }).element, {
      wrapper: wrap(client(stored({}, "the judge's model has no key in this organization"))),
    });
    expect(
      await screen.findByText("The judge\u2019s model has no key in this organization, so runs are not graded."),
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Add a key in Models & providers" }).getAttribute("href")).toBe("/models");
  });

  it("no longer says a run's no-key reason once readiness shows the stored model's key is there", async () => {
    const mock = client(stored({ modelName: "claude-haiku-4-5" }, "the judge's model has no key in this organization"), ANTHROPIC_KEY);
    render(form({ editable: false }).element, { wrapper: wrap(mock) });
    await screen.findByLabelText("How often");
    await waitFor(() => expect(mock.platform.getModelReadiness).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText(/has no key in this organization, so runs are not graded/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Add a key in Models & providers" })).toBeNull();
  });

  it("offers only Close and disables the controls when read-only", async () => {
    const { element, onClose } = form({ editable: false });
    render(element, { wrapper: wrap(client(stored())) });
    expect(((await screen.findByLabelText("How often")) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Turn it off" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("monthNameOf", () => {
  it("names the month a period is, and says this month before the first", () => {
    expect(monthNameOf("2026-07")).toBe("July");
    expect(monthNameOf("")).toBe("This month");
  });
});
