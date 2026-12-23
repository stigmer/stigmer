/**
 * The agent detail view's "Run defaults" section. A save writes the
 * engine and the run settings together (the server judges the model
 * against the engine), keeps the API-only bounds it does not edit, and
 * shows the server's refusal where the edit was made.
 *
 * Pins: the read view; one save carrying harness and run_config with the
 * tool bounds intact; switching the engine dropping the model; "No
 * engine" clearing both; "Choose an engine" starting an agent with no
 * engine on Stigmer; speed and thinking offered only once a model is
 * picked; a model without Fast or thinking turning both off, so a hidden
 * tier is never saved; Cancel leaving the edit unsaved; the refusal message shown.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import {
  ServiceTier,
  ThinkingMode,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ModelRegistryContext } from "../../models/ModelRegistryContext";
import type { ModelInfo } from "@stigmer/react-core";
import { AgentRunDefaultsSection, type AgentRunDefaultsSave } from "../AgentRunDefaultsSection";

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

const SONNET: ModelInfo = {
  modelId: "claude-sonnet-4-6",
  provider: "anthropic",
  displayName: "Sonnet 4.6",
  shortDescription: "",
  speedTier: "balanced",
  costTier: "standard",
  harness: "stigmer",
  featured: true,
  serviceTiers: ["fast"],
  thinkingCapable: true,
};

const HAIKU: ModelInfo = {
  ...SONNET,
  modelId: "claude-haiku-4-5",
  displayName: "Haiku 4.5",
  serviceTiers: [],
  thinkingCapable: false,
};

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <ModelRegistryContext.Provider
      value={{ models: [SONNET, HAIKU], isLoading: false, error: null, refetch: vi.fn() }}
    >
      {children}
    </ModelRegistryContext.Provider>
  );
}

const SPEC = create(AgentSpecSchema, {
  harness: Harness.STIGMER,
  runConfig: {
    modelName: "claude-sonnet-4-6",
    serviceTier: ServiceTier.FAST,
    thinkingMode: ThinkingMode.ENABLED,
    maxCostUsd: 2,
    maxToolRounds: 12,
    maxToolResultChars: 20000,
  },
});

afterEach(cleanup);

describe("AgentRunDefaultsSection", () => {
  it("reads the engine, model, its tier and thinking, and the bounds", () => {
    render(
      <AgentRunDefaultsSection spec={SPEC} editable={false} isSaving={false} onSave={vi.fn()} />,
      { wrapper: Wrapper },
    );
    expect(screen.getByText("Sonnet 4.6")).toBeTruthy();
    expect(screen.getByText("Fast")).toBeTruthy();
    expect(screen.getByText("On")).toBeTruthy();
    expect(screen.getByText("$2.00 a message")).toBeTruthy();
    expect(screen.getByText("At most 12 per message")).toBeTruthy();
  });

  it("renders nothing read-only for an agent with no run defaults", () => {
    const { container } = render(
      <AgentRunDefaultsSection
        spec={create(AgentSpecSchema, {})}
        editable={false}
        isSaving={false}
        onSave={vi.fn()}
      />,
      { wrapper: Wrapper },
    );
    expect(container.textContent).toBe("");
  });

  it("saves harness and run_config together, keeping the API-only bounds", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <AgentRunDefaultsSection spec={SPEC} editable isSaving={false} onSave={onSave} />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    fireEvent.change(screen.getByPlaceholderText("No cap"), { target: { value: "1.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toEqual({
      harness: Harness.STIGMER,
      runConfig: {
        modelName: "claude-sonnet-4-6",
        serviceTier: ServiceTier.FAST,
        thinkingMode: ThinkingMode.ENABLED,
        maxCostUsd: 1.5,
        maxToolRounds: 12,
        maxToolResultChars: 20000,
      },
    });
  });

  it("drops the model, tier and thinking when the engine changes", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <AgentRunDefaultsSection spec={SPEC} editable isSaving={false} onSave={onSave} />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    fireEvent.click(screen.getByRole("radio", { name: "Claude Agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toEqual({
      harness: Harness.CLAUDE,
      runConfig: { maxCostUsd: 2, maxToolRounds: 12, maxToolResultChars: 20000 },
    });
  });

  it("clears the engine and model together with No engine", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <AgentRunDefaultsSection
        spec={create(AgentSpecSchema, {
          harness: Harness.STIGMER,
          runConfig: { modelName: "claude-sonnet-4-6" },
        })}
        editable
        isSaving={false}
        onSave={onSave}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    fireEvent.click(screen.getByRole("button", { name: "No harness" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toEqual({ harness: undefined, runConfig: undefined });
  });

  it("starts an agent with no engine on Stigmer when an engine is chosen", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <AgentRunDefaultsSection
        spec={create(AgentSpecSchema, {})}
        editable
        isSaving={false}
        onSave={onSave}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose a harness" }));
    expect(screen.getByRole("button", { name: "No harness" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toEqual({ harness: Harness.STIGMER, runConfig: undefined });
  });

  it("offers speed and thinking only once a model is picked", () => {
    const { unmount } = render(
      <AgentRunDefaultsSection
        spec={create(AgentSpecSchema, { harness: Harness.STIGMER })}
        editable
        isSaving={false}
        onSave={vi.fn()}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    expect(screen.getByText("What a new conversation with it starts with. The person starting one can still change them.")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Speed" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Thinking" })).toBeNull();
    unmount();

    render(
      <AgentRunDefaultsSection spec={SPEC} editable isSaving={false} onSave={vi.fn()} />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    expect(screen.getByRole("radiogroup", { name: "Speed" })).toBeTruthy();
    expect(screen.getByText("Fast costs more.")).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Thinking" })).toBeTruthy();
    expect(screen.getByText("Slower, often better on hard work.")).toBeTruthy();
  });

  it("turns Fast and thinking off when the model picked offers neither", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<AgentRunDefaultsSection spec={SPEC} editable isSaving={false} onSave={onSave} />, { wrapper: Wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    fireEvent.click(screen.getByRole("button", { name: /Sonnet 4\.6/ }));
    await screen.findByPlaceholderText("Search models…");
    const haiku = screen
      .getAllByText("Haiku 4.5")
      .map((el) => el.closest<HTMLElement>("[data-model-option]"))
      .find((el) => el != null);
    fireEvent.click(haiku!);
    expect(screen.queryByRole("radiogroup", { name: "Speed" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Thinking" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0]![0] as AgentRunDefaultsSave;
    expect(saved.runConfig?.modelName).toBe("claude-haiku-4-5");
    expect(saved.runConfig?.serviceTier).toBeUndefined();
    expect(saved.runConfig?.thinkingMode).toBeUndefined();
  });

  it("saves the speed and thinking picked on their own switches", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<AgentRunDefaultsSection spec={SPEC} editable isSaving={false} onSave={onSave} />, { wrapper: Wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Speed" })).getByRole("radio", { name: "Standard" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Thinking" })).getByRole("radio", { name: "Off" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0]![0] as AgentRunDefaultsSave;
    expect(saved.runConfig?.modelName).toBe("claude-sonnet-4-6");
    expect(saved.runConfig?.serviceTier).toBeUndefined();
    expect(saved.runConfig?.thinkingMode).toBeUndefined();
  });

  it("Cancel returns to the read view without saving", () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <AgentRunDefaultsSection spec={SPEC} editable isSaving={false} onSave={onSave} />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    fireEvent.change(screen.getByPlaceholderText("No cap"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("$2.00 a message")).toBeTruthy();
  });

  it("shows the server's refusal under the section", () => {
    render(
      <AgentRunDefaultsSection
        spec={SPEC}
        editable
        isSaving={false}
        error="model gpt-5.3 is not listed for the claude engine"
        onSave={vi.fn().mockResolvedValue(false)}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit run defaults" }));
    expect(screen.getByRole("alert").textContent).toMatch(/not listed for the claude engine/);
  });
});
