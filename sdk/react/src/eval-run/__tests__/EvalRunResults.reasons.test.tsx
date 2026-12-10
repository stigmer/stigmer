/**
 * Pins why a case failed and how far an eval run is, as one eval run's
 * results show them: a failing case says so under its score, at rest, with
 * how many tries passed and the server's reading of its first failing
 * check; opened, each try lists its own result and reason; a case none of
 * whose tries has finished reads as running or not run yet, with "—" for
 * its score and pass^k, never "no" or the failing colour; and while the
 * eval run goes on, its line counts the cases finished and the spend so
 * far, never "0 of 0 cases passed". The rest of the view is pinned in
 * EvalRunResults.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { DeploymentModeContext, StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { EvalRunResults } from "../EvalRunResults";
import { evalRunOf, graded, pending } from "./eval-fixture.reasons";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function wrap(evalRun: EvalRun) {
  const mock = { evalrun: { get: vi.fn(async () => evalRun), cancel: vi.fn() } };
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <DeploymentModeContext.Provider value="cloud">
          <StigmerContext.Provider value={mock as never}>{children}</StigmerContext.Provider>
        </DeploymentModeContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

/** The run of the board: one case failed on every try, one still running, one not started. */
const RUNNING = evalRunOf(
  EvalRunPhase.running,
  [
    {
      name: "never-wrote-the-report",
      tries: [
        graded(0, "criteria: it asked which option to use and wrote no report file"),
        graded(0, "criteria: asked which option to use; no report file"),
        graded(0, "criteria: wrote a summary in chat and no report file"),
      ],
    },
    { name: "rent-over-budget", tries: [pending, pending, pending] },
    { name: "late-invoice", tries: [pending] },
  ],
  0.42,
);

/** The text of the table row naming `name`, and of the row under it. */
function rowsOf(name: string): { readonly row: HTMLElement; readonly line: string } {
  const row = screen.getByRole("button", { name }).closest("tr") as HTMLElement;
  return { row, line: row.nextElementSibling?.textContent ?? "" };
}

describe("EvalRunResults: why a case failed, and not run yet", () => {
  it("counts the cases finished and the spend so far while the eval run goes on", async () => {
    render(<EvalRunResults evalRunId="evr_1" onNavigateToRun={vi.fn()} />, { wrapper: wrap(RUNNING) });
    expect((await screen.findByRole("status")).textContent).toBe("Running: 1 of 3 cases finished · $0.42 so far");
  });

  it("says the eval run is starting, never a count of 0 cases, before the server lists its cases", async () => {
    const starting = evalRunOf(EvalRunPhase.pending, []);
    render(<EvalRunResults evalRunId="evr_1" />, { wrapper: wrap(starting) });
    expect((await screen.findByRole("status")).textContent).toBe("Starting: no case has started yet");
  });

  it("says under a failing case, at rest, that it failed, on how many tries and why", async () => {
    render(<EvalRunResults evalRunId="evr_1" />, { wrapper: wrap(RUNNING) });
    await screen.findByRole("table");
    const { row, line } = rowsOf("never-wrote-the-report");
    expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["0.00", "no"]);
    expect(line).toBe("Failed on 3 of 3 tries: criteria: it asked which option to use and wrote no report file");
  });

  it("lists each try of an opened case with its own result and reason, each opening its run", async () => {
    const onNavigateToRun = vi.fn();
    render(<EvalRunResults evalRunId="evr_1" onNavigateToRun={onNavigateToRun} />, { wrapper: wrap(RUNNING) });
    fireEvent.click(await screen.findByRole("button", { name: "never-wrote-the-report" }));
    const tries = screen.getByRole("list", { name: "Tries on stigmer/claude-sonnet-4-6" });
    expect(within(tries).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Try 1 · failed · criteria: it asked which option to use and wrote no report fileOpen",
      "Try 2 · failed · criteria: asked which option to use; no report fileOpen",
      "Try 3 · failed · criteria: wrote a summary in chat and no report fileOpen",
    ]);
    fireEvent.click(within(tries).getByRole("button", { name: "Open try 2" }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_never-wrote-the-report_2");
  });

  it("reads a case no try of which has finished as running, with a dash for its score and pass^k", async () => {
    render(<EvalRunResults evalRunId="evr_1" />, { wrapper: wrap(RUNNING) });
    await screen.findByRole("table");
    const { row, line } = rowsOf("rent-over-budget");
    const cells = within(row).getAllByRole("cell");
    expect(cells.map((cell) => cell.textContent)).toEqual(["—", "—"]);
    expect(cells[0]!.className).not.toContain("stg:text-status-degraded");
    expect(line).toBe("Running: No try finished yet: 3 tries waiting or running.");
  });

  it("reads a case as not run once the eval run ended before any of its tries finished", async () => {
    const cancelled = evalRunOf(EvalRunPhase.partial, [
      { name: "never-wrote-the-report", tries: [graded(0, "criteria: no report file")] },
      { name: "late-invoice", tries: [pending] },
    ]);
    render(<EvalRunResults evalRunId="evr_1" />, { wrapper: wrap(cancelled) });
    await screen.findByRole("table");
    expect(rowsOf("late-invoice").line).toBe("Not run: No try finished before the eval run ended.");
  });

  it("says no case finished, not 0 of 0 cases passed, for an eval run that ended before any did", async () => {
    const cancelled = evalRunOf(EvalRunPhase.partial, [{ name: "late-invoice", tries: [pending] }]);
    render(<EvalRunResults evalRunId="evr_1" />, { wrapper: wrap(cancelled) });
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("no case finished");
    expect(status.textContent).not.toContain("0 of 0 cases passed");
    const heading = screen.getByRole("heading", { name: /^variance-reporter-evals/ });
    expect(heading.textContent).toMatch(/no case finished$/);
  });

  it("says no case of an eval has finished yet in its heading while the eval run goes on", async () => {
    render(<EvalRunResults evalRunId="evr_1" />, { wrapper: wrap(RUNNING) });
    const heading = await screen.findByRole("heading", { name: /^variance-reporter-evals/ });
    expect(heading.textContent).toMatch(/no case finished yet$/);
  });
});
