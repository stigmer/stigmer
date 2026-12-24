import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { renderHook, act } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { RoutineSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { Computer, Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { routineNotApplyingCopy } from "../../agent/computer";
import { ServiceTier } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { VaultSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import type { ModelInfo } from "@stigmer/react-core";
import { useCreateRoutine } from "../useCreateRoutine";
import { CadenceField } from "../CadenceField";
import { RoutineForm, type RoutineFormProps } from "../RoutineForm";
import { browserTimeZone } from "../TimeZoneField";
import { VaultPicker } from "../../vault/VaultPicker";
import type { CadencePreset } from "../cadence";

// Base UI's Popover positioner observes its anchor; happy-dom lacks
// ResizeObserver, so provide a no-op shim.
beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
  }
});

function wrapper(client: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={client as never}>
          {children}
        </StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

const CREATED = create(RoutineSchema, {
  metadata: {
    id: "rtn_01new",
    name: "daily-fee-reminders",
    slug: "daily-fee-reminders",
    org: "isc",
  },
  spec: { cron: "0 9 * * *", timeZone: "Asia/Kolkata", enabled: false },
});

/** The org's one agent, as `agent.list` answers it (the picker's first page). */
const AGENT = {
  metadata: { id: "agt_01example", org: "isc", slug: "fee-reminder", name: "Fee Reminder", tags: [] },
  spec: { description: "Sends fee reminders.", instructions: "" },
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

// ---------------------------------------------------------------------------
// useCreateRoutine
// ---------------------------------------------------------------------------

describe("useCreateRoutine", () => {
  it("creates the input, never applies it, and returns the created routine", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = { routine: { create: createRoutine, apply: vi.fn() } };

    const { result } = renderHook(() => useCreateRoutine(), {
      wrapper: wrapper(client),
    });

    const input = {
      name: "daily-fee-reminders",
      org: "isc",
      cron: "0 9 * * *",
      timeZone: "Asia/Kolkata",
      enabled: false,
      agent: {
        agentRef: { org: "isc", slug: "fee-reminder" },
        message: "Send today's reminders.",
      },
    };

    let returned: unknown;
    await act(async () => {
      returned = await result.current.create(input);
    });

    expect(createRoutine).toHaveBeenCalledWith(input);
    expect(client.routine.apply).not.toHaveBeenCalled();
    expect(returned).toBe(CREATED);
    expect(result.current.isCreating).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("captures the error, rethrows, and clears via clearError", async () => {
    const failure = new Error("agent 'isc/fee-reminder' not found");
    const createRoutine = vi.fn().mockRejectedValue(failure);
    const client = { routine: { create: createRoutine, apply: vi.fn() } };

    const { result } = renderHook(() => useCreateRoutine(), {
      wrapper: wrapper(client),
    });

    await act(async () => {
      await expect(
        result.current.create({ name: "x", org: "isc", agent: { agentRef: { org: "isc", slug: "bot" } } }),
      ).rejects.toThrow(failure);
    });

    expect(result.current.error).toBe(failure);

    act(() => result.current.clearError());
    expect(result.current.error).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// CadenceField
// ---------------------------------------------------------------------------

function ControlledCadenceField({ initial }: { initial: CadencePreset }) {
  const [value, setValue] = useState<CadencePreset>(initial);
  return <CadenceField value={value} onChange={setValue} timeZone="UTC" />;
}

describe("CadenceField", () => {
  it("summarizes the selected preset in plain English", () => {
    render(
      <ControlledCadenceField initial={{ kind: "daily", hour: 9, minute: 0 }} />,
    );
    expect(screen.getByTestId("cadence-summary").textContent).toBe(
      "Every day at 09:00 (UTC)",
    );
  });

  it("carries the time of day across preset switches", () => {
    render(
      <ControlledCadenceField initial={{ kind: "daily", hour: 9, minute: 30 }} />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Weekly" }));
    expect(screen.getByTestId("cadence-summary").textContent).toBe(
      "Every Monday at 09:30 (UTC)",
    );
  });

  it("prefills the custom escape hatch with the generated cron", () => {
    render(
      <ControlledCadenceField initial={{ kind: "daily", hour: 9, minute: 0 }} />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Custom cron" }));
    expect(
      (screen.getByRole("textbox", { name: "Cron expression" }) as HTMLInputElement)
        .value,
    ).toBe("0 9 * * *");
  });

  it("rejects invalid custom cron with the server's wording", () => {
    render(
      <ControlledCadenceField initial={{ kind: "custom", cron: "@every 30s" }} />,
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "spec.cron must be a calendar expression — @every intervals are not supported",
    );
    expect(screen.queryByTestId("cadence-summary")).toBeNull();
  });

  it("keeps the last selected weekly day locked", () => {
    render(
      <ControlledCadenceField
        initial={{ kind: "weekly", days: [1], hour: 9, minute: 0 }}
      />,
    );
    const monday = screen.getByRole("button", { name: "Monday" });
    expect((monday as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Friday" }));
    expect(
      (screen.getByRole("button", { name: "Monday" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("warns that days 29-31 skip shorter months", () => {
    render(
      <ControlledCadenceField
        initial={{ kind: "monthly", day: 31, hour: 9, minute: 0 }}
      />,
    );
    expect(screen.getByText(/Months without day 31 are skipped/)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// RoutineForm
// ---------------------------------------------------------------------------

function createClient(overrides?: {
  createRoutine?: ReturnType<typeof vi.fn>;
  list?: ReturnType<typeof vi.fn>;
  vault?: { getMine: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn> };
  /** Whether the caller may change the agent picked (creating a routine asks it). */
  mayEditAgent?: boolean;
  /** The permission check itself fails (closed: a failure is a no). */
  checkFails?: boolean;
  /** Reading the picked agent fails. */
  agentReadFails?: boolean;
  /** The picked agent's computer (`AgentSpec.computer`); unset by default. */
  computer?: Computer;
}) {
  return {
    routine: { create: overrides?.createRoutine ?? vi.fn().mockResolvedValue(CREATED), apply: vi.fn() },
    grant: {
      checkMyPermission: vi.fn(async () => {
        if (overrides?.checkFails) throw new Error("authorizer unavailable");
        return { isAuthorized: overrides?.mayEditAgent ?? true };
      }),
    },
    agent: {
      list:
        overrides?.list ?? vi.fn().mockResolvedValue({ entries: [AGENT], nextPageToken: "" }),
      // The Version field names the picked agent's versions.
      listVersions: vi.fn().mockResolvedValue({
        entries: [
          { versionHash: "b".repeat(64), number: 2, isCurrent: true },
          { versionHash: "a".repeat(64), number: 1, tag: "stable" },
        ],
        nextPageToken: "",
      }),
      // The Environment field names the picked agent's default.
      getByReference: overrides?.agentReadFails
        ? vi.fn().mockRejectedValue(new Error("agent store unavailable"))
        : vi.fn().mockResolvedValue({
            metadata: { id: "agt_fee", org: "isc", slug: "fee-reminder" },
            spec:
              overrides?.computer === undefined
                ? { environmentRef: { org: "isc", slug: "data-science" } }
                : { computer: overrides.computer },
          }),
    },
    organization: { get: vi.fn().mockResolvedValue({ metadata: { id: "isc" }, spec: {} }) },
    // The Files field offers the Library's Files.
    file: {
      list: vi.fn().mockResolvedValue({
        entries: [{ metadata: { id: "file_ledger", org: "isc" }, spec: { filename: "q3-ledger.xlsx" }, status: {} }],
        nextPageToken: "",
      }),
    },
    environment: {
      list: vi.fn().mockResolvedValue({
        entries: [
          { metadata: { id: "env_ds", org: "isc", slug: "data-science", name: "Data science" } },
          { metadata: { id: "env_gpu", org: "isc", slug: "gpu-box", name: "GPU box" } },
        ],
        nextPageToken: "",
      }),
    },
    ...(overrides?.vault ? { vault: overrides.vault } : {}),
  };
}

const MY_VAULT = create(VaultSchema, {
  metadata: { id: "vlt_mine", org: "isc", slug: "my-vault-0a1b2c", name: "My vault" },
  spec: { owner: { case: "person", value: "ida_ana" } },
});
const TEAM_VAULT = create(VaultSchema, {
  metadata: { id: "vlt_team", org: "isc", slug: "team-keys", name: "Team keys" },
  spec: { owner: { case: "org", value: "isc" } },
});

/** A client whose caller has a My vault in "isc" beside one shared vault. */
function vaultClient(createRoutine = vi.fn().mockResolvedValue(CREATED)) {
  return createClient({
    createRoutine,
    vault: {
      getMine: vi.fn().mockResolvedValue(MY_VAULT),
      list: vi.fn().mockResolvedValue({ entries: [MY_VAULT, TEAM_VAULT], nextPageToken: "" }),
    },
  });
}

function optionLabels(group: HTMLElement): string[] {
  return within(group)
    .getAllByRole("option")
    .map((option) => option.textContent ?? "");
}

async function pickAgent() {
  fireEvent.click(screen.getByText("Choose an agent…"));
  const result = await screen.findByRole("option", { name: /Fee Reminder/ });
  fireEvent.click(result);
  // The agent picked is read, then asked whether the caller may change it.
  await waitFor(() => expect(screen.getByText(/Each run starts this agent|so you can.t schedule it/)).toBeTruthy());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("RoutineForm", () => {
  it("disables submit until name, agent, and message are provided", async () => {
    const client = createClient();
    render(<RoutineForm org="isc" />, { wrapper: wrapper(client) });

    const submit = screen.getByRole("button", { name: "Create routine" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "daily-fee-reminders" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Send today's reminders." },
    });
    expect((submit as HTMLButtonElement).disabled).toBe(true);

    await pickAgent();
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
  });

  it("says under the agent when the caller may not change it, and holds Create", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = createClient({ createRoutine, mayEditAgent: false });
    render(<RoutineForm org="isc" />, { wrapper: wrapper(client) });

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "daily-fee-reminders" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Send today's reminders." } });
    await pickAgent();

    const refusal = await screen.findByText(/so you can.t schedule it\. Pick an agent you may change, or ask its owner\./);
    expect(refusal.closest("[role='alert']")).not.toBeNull();
    expect(client.grant.checkMyPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        relation: "can_edit",
        resource: expect.objectContaining({ kind: "agent", id: "agt_fee" }),
      }),
    );
    const submit = screen.getByRole("button", { name: "Create routine" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(createRoutine).not.toHaveBeenCalled();
  });

  it("holds Create when the check itself fails: a failed check is a no", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = createClient({ createRoutine, checkFails: true });
    render(<RoutineForm org="isc" />, { wrapper: wrapper(client) });

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "daily-fee-reminders" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Send today's reminders." } });
    await pickAgent();

    await screen.findByText(/so you can.t schedule it/);
    const submit = screen.getByRole("button", { name: "Create routine" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it("says why Create waits when the picked agent can't be read, and tries again", async () => {
    const client = createClient({ agentReadFails: true });
    render(<RoutineForm org="isc" />, { wrapper: wrapper(client) });

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "daily-fee-reminders" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Send today's reminders." } });
    await pickAgent();

    await screen.findByText(/Couldn.t check whether you may change .*, so Create waits\./);
    expect((screen.getByRole("button", { name: "Create routine" }) as HTMLButtonElement).disabled).toBe(true);
    const before = client.agent.getByReference.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(client.agent.getByReference.mock.calls.length).toBeGreaterThan(before));
  });

  it("submits the generated cron, browser time zone, and staged-disabled default", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = createClient({ createRoutine });
    const onComplete = vi.fn();

    render(<RoutineForm org="isc" onComplete={onComplete} />, {
      wrapper: wrapper(client),
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "daily-fee-reminders" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "  Send today's reminders.  " },
    });
    await pickAgent();

    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    expect(createRoutine).toHaveBeenCalledWith({
      name: "daily-fee-reminders",
      org: "isc",
      // The default cadence: daily at 09:00.
      cron: "0 9 * * *",
      timeZone: browserTimeZone(),
      // Staged-disabled by default — validate with Run now, then enable.
      enabled: false,
      agent: {
        agentRef: { org: "isc", slug: "fee-reminder", kind: 40 },
        message: "Send today's reminders.",
      },
    });
  });

  it("opens with the agent the host picked, and runs the version picked", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = createClient({ createRoutine });
    render(<RoutineForm org="isc" agent={{ org: "isc", slug: "fee-reminder", name: "Fee Reminder" }} />, {
      wrapper: wrapper(client),
    });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "daily-fee-reminders" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Send today's reminders." } });
    expect(screen.queryByText("Choose an agent…")).toBeNull();
    expect(screen.getByText("Each run starts on the version you pick.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("radio", { name: /Stay on one version/ }));
    const submit = screen.getByRole("button", { name: "Create routine" });
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(submit);
    await waitFor(() => expect(createRoutine).toHaveBeenCalledTimes(1));
    expect(createRoutine.mock.calls[0]![0].agent.agentRef).toEqual(
      expect.objectContaining({ org: "isc", slug: "fee-reminder", version: "b".repeat(64) }),
    );
  });

  it("submits the budget as runConfig.maxCostUsd, dropping the blank model", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = createClient({ createRoutine });
    const onComplete = vi.fn();

    render(<RoutineForm org="isc" onComplete={onComplete} />, {
      wrapper: wrapper(client),
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "daily-fee-reminders" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Send today's reminders." },
    });
    await pickAgent();
    fireEvent.change(screen.getByLabelText(/Budget per run/), {
      target: { value: "0.50" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    const input = createRoutine.mock.calls[0][0];
    expect(input.agent.runConfig).toEqual({ maxCostUsd: 0.5 });
    // No model picked: neither a model nor a harness is pinned.
    expect(input.agent.harness).toBeUndefined();
  });

  it("submits git workspace entries added through the manual URL input", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = createClient({ createRoutine });
    const onComplete = vi.fn();

    render(<RoutineForm org="isc" onComplete={onComplete} />, {
      wrapper: wrapper(client),
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "daily-fee-reminders" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Send today's reminders." },
    });
    await pickAgent();

    // No GitHub connection in this client, so the workspace editor's
    // GitHub action drills into the manual URL panel — no OAuth flow.
    fireEvent.click(screen.getByRole("button", { name: /Connect GitHub/ }));
    fireEvent.change(screen.getByLabelText("Git repository URL"), {
      target: { value: "https://github.com/isc/fee-data.git" },
    });
    fireEvent.change(screen.getByLabelText("Branch (optional)"), {
      target: { value: "main" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    const input = createRoutine.mock.calls[0][0];
    expect(input.agent.resources).toEqual([
      {
        name: "isc/fee-data",
        gitRepository: { url: "https://github.com/isc/fee-data.git", branch: "main" },
      },
    ]);
  });

  it("names the Library Files picked as file resources, each with no name and no mount path", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = createClient({ createRoutine });
    const onComplete = vi.fn();

    render(<RoutineForm org="isc" onComplete={onComplete} />, {
      wrapper: wrapper(client),
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "nightly-ledger" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Reconcile the ledger." },
    });
    await pickAgent();

    await screen.findByRole("option", { name: "q3-ledger.xlsx" });
    fireEvent.change(screen.getByLabelText("Add a file"), { target: { value: "file_ledger" } });
    expect(within(screen.getByRole("list", { name: "Chosen files" })).getByText("q3-ledger.xlsx")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    expect(client.file.list.mock.calls[0]![0]).toMatchObject({ org: "isc", withoutSession: true });
    expect(createRoutine.mock.calls[0][0].agent.resources).toEqual([{ file: { fileId: "file_ledger" } }]);
  });

  it("picking a model pins the engine it belongs to (harness + model travel together)", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = createClient({ createRoutine });
    const onComplete = vi.fn();

    const registryModel: ModelInfo = {
      modelId: "claude-sonnet-4-6",
      provider: "anthropic",
      displayName: "Claude Sonnet 4.6",
      shortDescription: "Balanced default",
      speedTier: "balanced",
      costTier: "standard",
      harness: "claude",
      featured: true,
      serviceTiers: [],
    };

    function RegistryWrapper({ children }: { children: ReactNode }) {
      const Base = wrapper(client);
      return (
        <ModelRegistryContext.Provider
          value={{
            models: [registryModel],
            isLoading: false,
            error: null,
            refetch: () => {},
          }}
        >
          <Base>{children}</Base>
        </ModelRegistryContext.Provider>
      );
    }

    render(<RoutineForm org="isc" onComplete={onComplete} />, {
      wrapper: RegistryWrapper,
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "daily-fee-reminders" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Send today's reminders." },
    });
    await pickAgent();

    // Nothing pinned yet: the trigger shows the placeholder. The picker
    // browses the Stigmer harness first; switch it to Claude to list the model.
    fireEvent.click(screen.getByRole("button", { name: /Platform default/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Harness:/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Claude Agent" }));
    fireEvent.click(
      await screen.findByRole("option", { name: /Claude Sonnet 4\.6/ }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    const input = createRoutine.mock.calls[0][0];
    expect(input.agent.runConfig).toEqual({ modelName: "claude-sonnet-4-6" });
    expect(input.agent.harness).toBe(Harness.CLAUDE);
  });

  it("toggling the fast tier on a capable model lands service_tier on run_config (#357)", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = createClient({ createRoutine });
    const onComplete = vi.fn();

    const fastCapable: ModelInfo = {
      modelId: "claude-opus-4-8",
      provider: "anthropic",
      displayName: "Claude Opus 4.8",
      shortDescription: "Frontier model with a fast tier",
      speedTier: "slow",
      costTier: "premium",
      harness: "stigmer",
      featured: true,
      serviceTiers: ["fast"],
    };

    function RegistryWrapper({ children }: { children: ReactNode }) {
      const Base = wrapper(client);
      return (
        <ModelRegistryContext.Provider
          value={{
            models: [fastCapable],
            isLoading: false,
            error: null,
            refetch: () => {},
          }}
        >
          <Base>{children}</Base>
        </ModelRegistryContext.Provider>
      );
    }

    render(<RoutineForm org="isc" onComplete={onComplete} />, {
      wrapper: RegistryWrapper,
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "daily-fee-reminders" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Send today's reminders." },
    });
    await pickAgent();

    fireEvent.click(screen.getByRole("button", { name: /Platform default/ }));
    fireEvent.click(await screen.findByRole("option", { name: /Claude Opus 4\.8/ }));

    // The popover closed on selection; reopen it — the options-area switch
    // renders only for the now-selected fast-capable model.
    fireEvent.click(screen.getByRole("button", { name: /Claude Opus 4\.8/ }));
    fireEvent.click(await screen.findByRole("switch", { name: "Fast tier" }));

    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    const input = createRoutine.mock.calls[0][0];
    expect(input.agent.runConfig).toEqual({
      modelName: "claude-opus-4-8",
      serviceTier: ServiceTier.FAST,
    });
  });

  it("surfaces the server error verbatim and stays editable", async () => {
    const createRoutine = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "spec.cron must be a calendar expression — @every intervals are not supported",
        ),
      );
    const client = createClient({ createRoutine });
    const onComplete = vi.fn();

    render(<RoutineForm org="isc" onComplete={onComplete} />, {
      wrapper: wrapper(client),
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "daily-fee-reminders" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Send today's reminders." },
    });
    await pickAgent();
    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("@every intervals are not supported");
    expect(onComplete).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("button", { name: "Create routine" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  describe("when the name is taken", () => {
    /** The server's own refusal of a taken name, id and all. */
    const taken = new StigmerError(
      "already-exists",
      "Routine already exists: slug 'daily-fee-reminders' in org 'isc' (id: rtn_01example)",
      Code.AlreadyExists,
    );

    /** The form filled in and sent under a name the organization already has. */
    async function sendTaken(props: Partial<RoutineFormProps> = {}, createRoutine = vi.fn().mockRejectedValue(taken)) {
      const client = createClient({ createRoutine });
      render(<RoutineForm org="isc" {...props} />, { wrapper: wrapper(client) });
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Daily Fee Reminders" } });
      fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Send today's reminders." } });
      await pickAgent();
      screen.getByRole("button", { name: "Create routine" }).focus();
      fireEvent.click(screen.getByRole("button", { name: "Create routine" }));
      const said = await screen.findByText("isc already has a routine named daily-fee-reminders.");
      return { client, said, name: screen.getByLabelText("Name") as HTMLInputElement };
    }

    it("says it under Name, puts the focus there, and says nothing above the buttons", async () => {
      const { client, said, name } = await sendTaken();

      expect(name.getAttribute("aria-invalid")).toBe("true");
      expect(name.getAttribute("aria-describedby")).toBe(said.id);
      await waitFor(() => expect(document.activeElement).toBe(name));
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.queryByText("Couldn't create the routine.")).toBeNull();
      expect(client.routine.apply).not.toHaveBeenCalled();
      expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Send today's reminders.");
    });

    it("clears once the name changes, and Create then makes the routine", async () => {
      const onComplete = vi.fn();
      const { name } = await sendTaken({ onComplete }, vi.fn().mockRejectedValueOnce(taken).mockResolvedValue(CREATED));

      fireEvent.change(name, { target: { value: "Weekly fee reminders" } });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(name.getAttribute("aria-invalid")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Create routine" }));
      await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    });

    it("links to the routine that has the name, by the host's address for it", async () => {
      await sendTaken({ routineHref: ({ org, slug }) => `/routines/${org}/${slug}` });
      expect(screen.getByRole("link", { name: "Open it" }).getAttribute("href")).toBe("/routines/isc/daily-fee-reminders");
    });

    it("offers no link without an address", async () => {
      await sendTaken();
      expect(screen.queryByRole("link", { name: "Open it" })).toBeNull();
    });
  });

  it("names its creator's My vault by default, and sends it with the routine", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const client = vaultClient(createRoutine);
    const onComplete = vi.fn();
    render(<RoutineForm org="isc" onComplete={onComplete} />, {
      wrapper: wrapper(client),
    });

    const selected = await screen.findByRole("list", { name: "Selected vaults (in order)" });
    await waitFor(() => expect(within(selected).getByText("My vault")).toBeTruthy());
    expect(client.vault?.getMine).toHaveBeenCalledWith(expect.objectContaining({ org: "isc" }));

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "daily-fee-reminders" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Send today's reminders." },
    });
    await pickAgent();
    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    expect(createRoutine.mock.calls[0][0].agent.vaults).toEqual([
      { org: "isc", slug: "my-vault-0a1b2c" },
    ]);
  });

  it("names the agent's default Environment as its first row, and sends the one picked", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const onComplete = vi.fn();
    render(<RoutineForm org="isc" onComplete={onComplete} />, { wrapper: wrapper(createClient({ createRoutine })) });

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "nightly-training" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Train tonight's model." } });
    await pickAgent();
    const environment = screen.getByRole("combobox", { name: "Environment" });
    await screen.findByRole("option", { name: "Default: Data science (the agent's default)" });
    await screen.findByRole("option", { name: "GPU box" });
    fireEvent.change(environment, { target: { value: "gpu-box" } });
    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    expect(createRoutine.mock.calls[0][0].agent.environmentRef).toEqual({ org: "isc", slug: "gpu-box" });
  });

  it("sends no Environment when it is left to the defaults", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const onComplete = vi.fn();
    render(<RoutineForm org="isc" onComplete={onComplete} />, { wrapper: wrapper(createClient({ createRoutine })) });

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "nightly-training" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Train tonight's model." } });
    await pickAgent();
    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    expect(createRoutine.mock.calls[0][0].agent).not.toHaveProperty("environmentRef");
  });

  it("leaves out the workspace and Environment for an agent without a computer, saying why, and sends neither", async () => {
    const createRoutine = vi.fn().mockResolvedValue(CREATED);
    const onComplete = vi.fn();
    render(<RoutineForm org="isc" onComplete={onComplete} />, {
      wrapper: wrapper(createClient({ createRoutine, computer: Computer.NONE })),
    });

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "ticket-digest" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Summarise today's tickets." } });
    expect(screen.getByText("Workspace")).toBeTruthy();
    await pickAgent();

    expect(await screen.findByText(routineNotApplyingCopy("Fee Reminder"))).toBeTruthy();
    expect(screen.queryByText("Workspace")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Environment" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create routine" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(CREATED));
    const agent = createRoutine.mock.calls[0][0].agent;
    expect(agent).not.toHaveProperty("environmentRef");
    expect(agent).not.toHaveProperty("resources");
  });

  it("keeps the workspace and Environment for an agent with a computer", async () => {
    render(<RoutineForm org="isc" />, { wrapper: wrapper(createClient({ computer: Computer.REQUIRED })) });
    await pickAgent();
    expect(screen.getByText("Workspace")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Environment" })).toBeTruthy();
    expect(screen.queryByText(routineNotApplyingCopy("Fee Reminder"))).toBeNull();
  });

  it("offers My vault in its picker, and a picker elsewhere does not", async () => {
    const client = vaultClient();
    const { unmount } = render(<RoutineForm org="isc" />, { wrapper: wrapper(client) });

    // Removing the default puts My vault back among the offered vaults.
    fireEvent.click(await screen.findByRole("button", { name: "Remove My vault" }));
    const group = screen.getByRole("group", { name: "Vaults" });
    await waitFor(() => expect(optionLabels(group)).toEqual(["+ Add vault", "My vault", "Team keys"]));
    unmount();

    // Any other surface (an agent, a conversation, a share) names shared vaults only.
    render(<VaultPicker org="isc" value={[]} onChange={() => {}} />, { wrapper: wrapper(client) });
    const other = screen.getByRole("group", { name: "Vaults" });
    await waitFor(() => expect(optionLabels(other)).toEqual(["+ Add vault", "Team keys"]));
  });

  it("fires onCancel", () => {
    const client = createClient();
    const onCancel = vi.fn();
    render(<RoutineForm org="isc" onCancel={onCancel} />, {
      wrapper: wrapper(client),
    });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });
});
