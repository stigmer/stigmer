/**
 * Pins the Checks counts of an agent's Quality (`AgentQualityReportView`),
 * rendered on its own: a loading region while the report is read; "There
 * were none in the last N days" for an agent with no finished run, and the
 * window picker ("How far back") asking again for 7 days; a refusal showing
 * the server's message in the SDK's error pattern, a permission refusal
 * included; the too-large refusal (`QUALITY_REPORT_TOO_LARGE`) drawn as its
 * own notice with "Show N days" for the next shorter window, called back
 * through onDaysChange, or read again when the view keeps its own days;
 * each automatic check's count, what it didn't apply to, and its days as
 * bars (every version, the tallest day, the days with a failure, the new
 * version marked); people's thumbs, who isn't offered them, and why an
 * agent with none may stay at none; the AI judge's questions in words, each
 * with its count or "Doesn't apply", "Not asked" while it is off, and where
 * people and the judge differ; the scope line naming whose runs are
 * counted (the current version, or every version when nobody used it);
 * "What isn't here" counting the runs that ended with no answer, zero and
 * not; and the ask for an organization when none is active.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import {
  AgentQualityReportSchema,
  type AgentQualityReport,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import {
  AgentQualityReportView,
  QUALITY_REPORT_TOO_LARGE,
  isReportTooLarge,
} from "../AgentQualityReportView";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";
import { VERSION_HASH, emptyReport } from "./quality-fixture";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const agent = create(AgentSchema, {
  metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" },
});

/** An older version of the agent, applied before the current one. */
const OLDER_HASH = "b".repeat(64);

interface Criterion {
  readonly name: string;
  readonly passed: number;
  readonly failed: number;
  readonly notApplicable?: number;
}

interface Tally {
  readonly metric: string;
  readonly evaluatorVersion: string;
  readonly passed: number;
  readonly failed: number;
  readonly pending?: number;
  readonly criteria?: readonly Criterion[];
}

function summary(runs: number, metrics: readonly Tally[], failedRuns = 0) {
  return {
    runs,
    failedRuns,
    metrics: metrics.map((tally) => ({
      metric: tally.metric,
      evaluatorVersion: tally.evaluatorVersion,
      passed: tally.passed,
      failed: tally.failed,
      notGraded: 0,
      pending: tally.pending ?? 0,
      criteria: (tally.criteria ?? []).map((criterion) => ({
        name: criterion.name,
        passed: criterion.passed,
        failed: criterion.failed,
        notApplicable: criterion.notApplicable ?? 0,
      })),
    })),
  };
}

/**
 * The current version's twelve finished runs: two failed a check, the
 * judge graded six (one more in flight), people rated four.
 */
const CURRENT_TALLIES: readonly Tally[] = [
  { metric: "feedback", evaluatorVersion: "", passed: 3, failed: 1 },
  {
    metric: "judge",
    evaluatorVersion: "judge-v2",
    passed: 4,
    failed: 2,
    pending: 1,
    criteria: [
      { name: "did-the-task", passed: 4, failed: 2 },
      { name: "made-nothing-up", passed: 5, failed: 0, notApplicable: 1 },
      { name: "acted-only-as-asked", passed: 0, failed: 0, notApplicable: 6 },
      { name: "asked-when-unclear", passed: 6, failed: 0 },
    ],
  },
  {
    metric: "run-health",
    evaluatorVersion: "health-v1",
    passed: 10,
    failed: 2,
    criteria: [
      { name: "no-repeated-calls", passed: 11, failed: 1 },
      { name: "last-action-succeeded", passed: 8, failed: 1, notApplicable: 3 },
      { name: "structured-output-delivered", passed: 0, failed: 0, notApplicable: 12 },
    ],
  },
];

/** The older version's two finished runs, both passing the checks. */
const OLDER_TALLIES: readonly Tally[] = [
  { metric: "run-health", evaluatorVersion: "health-v1", passed: 2, failed: 0 },
];

/**
 * A report over the current version and an older one, or, with
 * `currentUsed: false`, over the older one alone; `failed` sets the runs
 * that ended with no answer, the current version's and in all.
 */
function report(
  opts: { readonly currentUsed?: boolean; readonly failed?: { readonly current: number; readonly total: number } } = {},
): AgentQualityReport {
  const currentUsed = opts.currentUsed ?? true;
  const failed = opts.failed ?? { current: 2, total: 3 };
  return create(AgentQualityReportSchema, {
    fromDate: "2026-11-25",
    toDate: "2026-12-24",
    total: currentUsed
      ? summary(14, CURRENT_TALLIES, failed.total)
      : summary(2, OLDER_TALLIES, failed.total),
    days: [
      { date: "2026-12-01", summary: summary(2, OLDER_TALLIES) },
      ...(currentUsed
        ? [
            { date: "2026-12-10", summary: summary(6, CURRENT_TALLIES) },
            { date: "2026-12-20", summary: summary(6, CURRENT_TALLIES) },
          ]
        : []),
    ],
    versions: [
      ...(currentUsed
        ? [
            {
              agentVersionHash: VERSION_HASH,
              firstDate: "2026-12-10",
              lastDate: "2026-12-20",
              summary: summary(12, CURRENT_TALLIES, failed.current),
            },
          ]
        : []),
      {
        agentVersionHash: OLDER_HASH,
        firstDate: "2026-12-01",
        lastDate: "2026-12-01",
        summary: summary(2, OLDER_TALLIES, failed.total - failed.current),
      },
    ],
    agreement: [{ evaluatorVersion: "judge-v2", runs: 6, thumbsDownNoneFailed: 1 }],
  });
}

function client(read: (req: { readonly days: number }) => Promise<AgentQualityReport>) {
  return {
    score: {
      getAgentQualityReport: vi.fn(read),
    },
    agent: {
      listVersions: vi.fn(async () => ({
        entries: [
          { versionHash: VERSION_HASH, number: 8, isCurrent: true, appliedAt: timestampFromMs(Date.UTC(2026, 11, 10)) },
          { versionHash: OLDER_HASH, number: 7, isCurrent: false, appliedAt: timestampFromMs(Date.UTC(2026, 11, 1)) },
        ],
        nextPageToken: "",
      })),
    },
  };
}

/** The refusal the server gives a report too large to count at once. */
function tooLarge(): StigmerError {
  const message = "too many grades to count at once: pick fewer days";
  return new StigmerError("failed-precondition", message, Code.FailedPrecondition, {
    cause: new ConnectError(message, Code.FailedPrecondition, undefined, [
      { desc: ErrorInfoSchema, value: { reason: QUALITY_REPORT_TOO_LARGE } },
    ]),
  });
}

/** A counted line by its label: the label, what it means, and its count. */
function rowOf(label: string): HTMLElement {
  const row = screen.getByText(label).parentElement?.parentElement;
  if (!row) throw new Error(`no row for ${label}`);
  return row;
}

/** The scope line under "Real conversations". */
function scopeLine(): HTMLElement {
  const line = screen.getByText(/Each finished run, one message answered, can be checked in three ways\./);
  return line;
}

describe("AgentQualityReportView", () => {
  it("shows a loading region while the report is read", async () => {
    render(<AgentQualityReportView agent={agent} />, {
      wrapper: orgWrapper(client(() => new Promise<AgentQualityReport>(() => {}))),
    });
    const label = await screen.findByText("Loading how this agent's runs were checked");
    expect(label.parentElement?.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Counting the last 90 days.")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Real conversations" })).toBeDefined();
  });

  it("says plainly when no run finished, and asks again for another window", async () => {
    const mock = client(async () => emptyReport());
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(mock) });
    expect(await screen.findByText(/There were none in the last 90 days\.$/)).toBeDefined();
    expect(mock.score.getAgentQualityReport).toHaveBeenCalledWith(
      expect.objectContaining({ org: ACME_ID, agentId: "agt_1", days: 90 }),
    );
    expect(within(rowOf("It didn\u2019t get stuck")).getByText("No runs")).toBeDefined();
    expect(screen.getAllByText("No runs")).toHaveLength(3);
    expect(within(rowOf("Did the task")).getByText("None yet")).toBeDefined();
    // Nothing finished and nothing failed: no count of runs with no answer.
    expect(screen.queryByText(/ended that way\.$/)).toBeNull();

    const picker = screen.getByRole("group", { name: "How far back" });
    expect(within(picker).getByRole("button", { name: "90 days" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(picker).getByRole("button", { name: "7 days" }));
    expect(await screen.findByText(/There were none in the last 7 days\.$/)).toBeDefined();
    expect(screen.getByText("Counting the last 7 days.")).toBeDefined();
    expect(mock.score.getAgentQualityReport).toHaveBeenLastCalledWith(expect.objectContaining({ days: 7 }));
    expect(within(picker).getByRole("button", { name: "7 days" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("hands a picked window to the host when it keeps the days", async () => {
    const onDaysChange = vi.fn();
    const mock = client(async () => report());
    render(<AgentQualityReportView agent={agent} days={30} onDaysChange={onDaysChange} />, {
      wrapper: orgWrapper(mock),
    });
    expect(await screen.findByText("Counting the last 30 days.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    expect(onDaysChange).toHaveBeenCalledWith(7);
    // The host keeps the days: until it passes 7, the view counts 30.
    expect(screen.getByText("Counting the last 30 days.")).toBeDefined();
    expect(mock.score.getAgentQualityReport).not.toHaveBeenCalledWith(expect.objectContaining({ days: 7 }));
  });

  it("shows a refusal's message in the SDK's error pattern", async () => {
    render(<AgentQualityReportView agent={agent} />, {
      wrapper: orgWrapper(
        client(async () => {
          throw new StigmerError("unavailable", "the report is unavailable right now", Code.Unavailable);
        }),
      ),
    });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("the report is unavailable right now");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("shows a permission refusal in the SDK's error pattern", async () => {
    render(<AgentQualityReportView agent={agent} />, {
      wrapper: orgWrapper(
        client(async () => {
          throw new StigmerError("permission-denied", "you cannot view this organization", Code.PermissionDenied);
        }),
      ),
    });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("You don't have access to this.");
    expect(alert.textContent).toContain("you cannot view this organization");
  });

  it("knows the too-large refusal by its reason", () => {
    expect(isReportTooLarge(tooLarge())).toBe(true);
    expect(isReportTooLarge(new StigmerError("failed-precondition", "other", Code.FailedPrecondition))).toBe(false);
    expect(isReportTooLarge(null)).toBe(false);
  });

  it("draws a report too large to count as its own notice, offering the next shorter window", async () => {
    const onDaysChange = vi.fn();
    const mock = client(async () => {
      throw tooLarge();
    });
    const { rerender } = render(<AgentQualityReportView agent={agent} days={90} onDaysChange={onDaysChange} />, {
      wrapper: orgWrapper(mock),
    });
    expect(await screen.findByText("Too many to count at once.")).toBeDefined();
    expect(screen.getByText(/This agent has too many runs in the last 90 days to count in one go\./)).toBeDefined();
    expect(screen.getByText("Pick a shorter time. Nothing is wrong with the agent.")).toBeDefined();
    // Not the error pattern: the server's message is not shown.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/pick fewer days/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 30 days" }));
    expect(onDaysChange).toHaveBeenCalledWith(30);

    rerender(<AgentQualityReportView agent={agent} days={30} onDaysChange={onDaysChange} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show 7 days" }));
    expect(onDaysChange).toHaveBeenLastCalledWith(7);

    // At the shortest window there is nothing shorter to offer.
    rerender(<AgentQualityReportView agent={agent} days={7} onDaysChange={onDaysChange} />);
    expect(await screen.findByText(/too many runs in the last 7 days/)).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Show \d+ days$/ })).toBeNull();
  });

  it("reads the shorter window itself when it keeps its own days", async () => {
    const mock = client(async ({ days }) => {
      if (days === 90) throw tooLarge();
      return report();
    });
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(mock) });
    fireEvent.click(await screen.findByRole("button", { name: "Show 30 days" }));
    expect(await screen.findByText("Counting the last 30 days.")).toBeDefined();
    expect(mock.score.getAgentQualityReport).toHaveBeenLastCalledWith(expect.objectContaining({ days: 30 }));
    expect(await screen.findByText("11 of 12")).toBeDefined();
    expect(screen.getByRole("button", { name: "30 days" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("counts each automatic check, says what it didn't apply to, and draws its days", async () => {
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(client(async () => report())) });
    const stuck = await waitFor(() => rowOf("It didn\u2019t get stuck"));
    expect(within(stuck).getByText("11 of 12")).toBeDefined();
    expect(stuck.textContent).toContain("No step was taken three times in a row with the same result.");

    const lastStep = rowOf("It didn\u2019t stop on a failed step");
    expect(within(lastStep).getByText("8 of 9")).toBeDefined();
    expect(lastStep.textContent).toContain("The last tool it used worked. Doesn\u2019t apply to 3 that used no tools.");

    const shape = rowOf("It kept to the shape asked for");
    expect(within(shape).getByText("Doesn\u2019t apply")).toBeDefined();
    expect(shape.textContent).toContain("No run was asked for one.");

    expect(screen.getByText("passed all that apply", { exact: false }).textContent).toBe("10 of 12 passed all that apply");
    expect(screen.getByText("Stigmer looks at every finished run. Free.")).toBeDefined();

    // Day by day opens the checks' days as bars, every version, with the days that had a failure.
    const checksDays = screen.getByRole("button", { name: "Day by day Automatic checks" });
    fireEvent.click(checksDays);
    expect(
      screen.getByRole("img", {
        name: "Runs checked each day from 2026-11-25 to 2026-12-24: 22 passed every check, 4 failed a check",
      }),
    ).toBeDefined();
    expect(screen.getByText("Runs checked, each day")).toBeDefined();
    expect(screen.getByText("Every version. The tallest day has 12.")).toBeDefined();
    expect(screen.getByText("Days with a failure: 2026-12-10 (2 of 12), 2026-12-20 (2 of 12).")).toBeDefined();
    expect(screen.getByText(/^New version: /).textContent).toContain("version 8, 2026-12-10");
    expect(checksDays.textContent).toBe("Hide the days");
    expect(screen.getByRole("button", { name: "Hide the days Automatic checks" })).toBe(checksDays);
  });

  it("counts people's thumbs, and says who isn't offered them", async () => {
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(client(async () => report())) });
    expect(await screen.findByText("3 up, 1 down")).toBeDefined();
    expect(screen.getByText("4 ratings")).toBeDefined();
    expect(screen.getByText("People using it inside your product or through a chat link aren't offered thumbs.")).toBeDefined();
  });

  it("says why an agent with no thumbs may stay at none", async () => {
    const none = report();
    for (const summary of [none.total, ...none.days.map((day) => day.summary), ...none.versions.map((version) => version.summary)]) {
      if (summary !== undefined) summary.metrics = summary.metrics.filter((tally) => tally.metric !== "feedback");
    }
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(client(async () => none)) });
    expect(
      await screen.findByText(
        "People using it inside your product or through a chat link aren't offered thumbs, so an agent used only there stays at none.",
      ),
    ).toBeDefined();
  });

  it("asks the judge's questions in words, each with its count or doesn't apply", async () => {
    render(
      <AgentQualityReportView
        agent={agent}
        judge={<span>Judged by a small model.</span>}
        judgeTrouble={<p>The judge has no key.</p>}
      />,
      { wrapper: orgWrapper(client(async () => report())) },
    );
    const task = await waitFor(() => rowOf("Did the task"));
    expect(within(task).getByText("4 of 6")).toBeDefined();
    expect(task.textContent).toContain("It did what was asked, all of it, or said what it left out.");

    const honest = rowOf("Made nothing up");
    expect(within(honest).getByText("5 of 5")).toBeDefined();
    expect(honest.textContent).toContain("Doesn\u2019t apply to 1 that claimed nothing to check.");

    // A question that never applied says so, and why.
    const asked = rowOf("Did only what was asked");
    expect(within(asked).getByText("Doesn\u2019t apply")).toBeDefined();
    expect(asked.textContent).toContain("Doesn\u2019t apply to 6 that changed nothing.");

    expect(within(rowOf("Asked when unclear")).getByText("6 of 6")).toBeDefined();
    expect(screen.getByText("passed every question", { exact: false }).textContent).toBe("4 of 6 passed every question");
    expect(screen.getByText("1 run is being graded now.")).toBeDefined();
    expect(screen.getByText("Judged by a small model.")).toBeDefined();
    expect(screen.getByText("The judge has no key.")).toBeDefined();
    expect(
      screen.getByText(
        "Where people and the judge differ, in every version: 1 answer people marked down, the judge passed.",
      ),
    ).toBeDefined();
  });

  it("says Not asked for each question while the judge is off", async () => {
    render(<AgentQualityReportView agent={agent} judgeOn={false} />, {
      wrapper: orgWrapper(client(async () => report())),
    });
    await screen.findByText("11 of 12");
    expect(screen.getAllByText("Not asked")).toHaveLength(4);
    expect(screen.queryByText(/passed every question/)).toBeNull();
    expect(screen.queryByText(/is being graded now/)).toBeNull();
    expect(screen.queryByText(/Where people and the judge differ/)).toBeNull();
  });

  it("names the current version as whose runs are counted, and counts its runs with no answer", async () => {
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(client(async () => report())) });
    await waitFor(() =>
      expect(scopeLine().textContent).toContain("These count the current version, version 8."),
    );
    expect(screen.getByText("What isn't here")).toBeDefined();
    expect(
      screen.getByText("Runs that failed or hit a limit before answering aren\u2019t here: there was no answer to check."),
    ).toBeDefined();
    expect(screen.getByText("2 runs of this version ended that way.")).toBeDefined();
    expect(screen.getByText(/^Days are UTC\./)).toBeDefined();
  });

  it("says when none of the current version's runs ended with no answer", async () => {
    render(<AgentQualityReportView agent={agent} />, {
      wrapper: orgWrapper(client(async () => report({ failed: { current: 0, total: 0 } }))),
    });
    expect(await screen.findByText("None of this version\u2019s runs ended that way.")).toBeDefined();
  });

  it("counts every version when nobody has used the current one, and says so", async () => {
    const mock = client(async () => report({ currentUsed: false, failed: { current: 0, total: 3 } }));
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(mock) });
    await waitFor(() => expect(mock.agent.listVersions).toHaveBeenCalled());
    await waitFor(() =>
      expect(scopeLine().textContent).toContain("Nobody has used the current version, so these count every version."),
    );
    expect(await screen.findByText("3 runs ended that way.")).toBeDefined();
    expect(screen.getByText("passed all that apply", { exact: false }).textContent).toBe("2 of 2 passed all that apply");
  });

  it("says when none of every version's runs ended with no answer", async () => {
    const mock = client(async () => report({ currentUsed: false, failed: { current: 0, total: 0 } }));
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(mock) });
    await waitFor(() => expect(mock.agent.listVersions).toHaveBeenCalled());
    expect(await screen.findByText("None of its runs ended that way.")).toBeDefined();
  });

  it("counts other versions' runs with no answer as every version's, never this version's, when none finished", async () => {
    const mock = client(async () =>
      create(AgentQualityReportSchema, {
        fromDate: "2026-11-24",
        toDate: "2026-12-23",
        total: { runs: 0, failedRuns: 3 },
        versions: [{ agentVersionHash: OLDER_HASH, summary: { runs: 0, failedRuns: 3 } }],
      }),
    );
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(mock) });
    expect(await screen.findByText("3 runs ended that way.")).toBeDefined();
    expect(screen.queryByText(/of this version ended that way/)).toBeNull();
  });

  it("says whose runs are counted only once the agent's versions are read", async () => {
    const mock = client(async () => report({ currentUsed: true }));
    mock.agent.listVersions.mockImplementation(() => new Promise(() => undefined));
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(mock) });
    await waitFor(() => expect(mock.score.getAgentQualityReport).toHaveBeenCalled());
    await screen.findByText(/ended that way\.$/);
    expect(scopeLine().textContent).not.toMatch(/Nobody has used|These count/);
  });

  it("asks for an organization when none is active", async () => {
    const mock = client(async () => report());
    render(<AgentQualityReportView agent={agent} />, { wrapper: orgWrapper(mock, []) });
    expect(
      await screen.findByText("Pick an organization to see how this agent's runs went in it."),
    ).toBeDefined();
    expect(mock.score.getAgentQualityReport).not.toHaveBeenCalled();
  });
});
