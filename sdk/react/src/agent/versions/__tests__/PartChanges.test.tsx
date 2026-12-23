/**
 * What changed, part by part: nothing changed says so; the instructions
 * show their first 14 changed lines, then "Show all", with a mark where
 * unchanged lines between two changes are left out; a part with a note
 * and no change is drawn for its note. And the subagent reads: a pinned
 * version reads by its number where the history answers one, else its
 * code; a run check that fails leaves the agent out, so the save judges it.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { StigmerContext } from "@stigmer/react-core";
import { compareAgentSpecs } from "../../agent-spec-diff";
import { PartChanges } from "../PartChanges";
import { usePinWords, useRunnableAgents } from "../useSubagentReads";

afterEach(cleanup);

function wrapperOf(client: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <StigmerContext.Provider value={client as never}>
        {children}
      </StigmerContext.Provider>
    );
  };
}

describe("PartChanges", () => {
  it("says so when nothing in the definition changed", () => {
    const spec = create(AgentSpecSchema, { instructions: "Same." });
    render(<PartChanges before={spec} after={spec} changes={[]} />);
    expect(screen.getByText("Nothing in its definition changed.")).toBeTruthy();
  });

  it("marks the unchanged lines left out between two changes far apart", () => {
    const lines = Array.from({ length: 12 }, (_, i) => `Rule ${i + 1}.`);
    const before = create(AgentSpecSchema, { instructions: lines.join("\n") });
    const after = create(AgentSpecSchema, {
      instructions: lines
        .map((line, i) =>
          i === 0 ? "Rule one." : i === 11 ? "Rule twelve." : line,
        )
        .join("\n"),
    });
    render(
      <PartChanges
        before={before}
        after={after}
        changes={compareAgentSpecs(before, after)}
      />,
    );
    expect(screen.getByText("Rule one.")).toBeTruthy();
    expect(screen.getByText("Rule twelve.")).toBeTruthy();
    expect(screen.getByText("⋯")).toBeTruthy();
    expect(screen.queryByText("Rule 6.")).toBeNull();
  });

  it("shows the first 14 changed lines of the instructions, then all of them on Show all", () => {
    const before = create(AgentSpecSchema, { instructions: "" });
    const after = create(AgentSpecSchema, {
      instructions: Array.from({ length: 20 }, (_, i) => `Rule ${i + 1}.`).join(
        "\n",
      ),
    });
    render(
      <PartChanges
        before={before}
        after={after}
        changes={compareAgentSpecs(before, after)}
      />,
    );
    expect(screen.getByText("Rule 14.")).toBeTruthy();
    expect(screen.queryByText("Rule 15.")).toBeNull();
    expect(screen.getByText(/And 6 more changed lines\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText("Rule 20.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("reads a change's name and its detail as two words", () => {
    const before = create(AgentSpecSchema, { runConfig: { modelName: "m" } });
    const after = create(AgentSpecSchema, {
      runConfig: { modelName: "m", maxCostUsd: 2 },
    });
    const { container } = render(
      <PartChanges
        before={before}
        after={after}
        changes={compareAgentSpecs(before, after)}
      />,
    );
    expect(container.textContent).toContain("Cost cap $2.00 a message");
  });

  it("draws a part that didn't change for its note", () => {
    const spec = create(AgentSpecSchema, { instructions: "Same." });
    render(
      <PartChanges
        before={spec}
        after={spec}
        changes={[]}
        notes={{ skills: <p>A note on skills.</p> }}
      />,
    );
    expect(screen.getByText("Skills")).toBeTruthy();
    expect(screen.getByText("A note on skills.")).toBeTruthy();
    expect(screen.queryByText("Nothing in its definition changed.")).toBeNull();
  });
});

describe("the subagent reads", () => {
  const PINNED = {
    id: "agt_helper",
    slug: "helper",
    org: "acme",
    version: "c".repeat(64),
  } as never;
  const OTHER = {
    id: "agt_other",
    slug: "other",
    org: "acme",
    version: "d".repeat(64),
  } as never;

  it("reads a pinned version by its number, else its short code", async () => {
    const getVersion = vi.fn(async (input: { agentId: string }) => {
      if (input.agentId === "agt_helper") return { number: 2 };
      throw new Error("not found");
    });
    const { result } = renderHook(() => usePinWords([PINNED, OTHER]), {
      wrapper: wrapperOf({ agent: { getVersion } }),
    });
    await waitFor(() => expect(result.current(PINNED)).toBe("version 2"));
    expect(result.current(OTHER)).toBe("dddddddddddd");
    expect(getVersion).toHaveBeenCalledTimes(2);
  });

  it("knows which agents the viewer may run, leaving out a check that failed", async () => {
    const checkMyPermission = vi.fn(
      async (input: { resource: { id: string } }) => {
        if (input.resource.id === "agt_other") throw new Error("unavailable");
        return { isAuthorized: false };
      },
    );
    const { result } = renderHook(
      () => useRunnableAgents(["agt_helper", "agt_other", ""]),
      {
        wrapper: wrapperOf({ grant: { checkMyPermission } }),
      },
    );
    expect(result.current.isLoading).toBe(true);
    await waitFor(() =>
      expect(result.current.runnable.get("agt_helper")).toBe(false),
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.runnable.has("agt_other")).toBe(false);
    expect(checkMyPermission).toHaveBeenCalledTimes(2);
  });
});
