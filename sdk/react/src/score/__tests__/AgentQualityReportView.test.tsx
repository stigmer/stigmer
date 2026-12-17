/**
 * Pins the report at the top of the agent's Quality tab, rendered through
 * the tab itself so the grading settings below it are proven to stay:
 * a loading region while the report is read; "No graded runs in the last
 * N days" for an agent with none, the window picker asking again for 7
 * days; a refusal showing the server's message while the flagged list
 * still loads; the tiles with each rate beside its count and the judge's
 * per-rubric rates at its current rules; the version table labelled by
 * tag and "unversioned", with each version's latest finished eval linking
 * through onOpenEval (found on whichever page of the evals holds it) and
 * "no eval" where there is none, an untagged version named by the day it
 * was applied, and the judge's questions in words with headings that wrap;
 * and the flagged list naming each conversation (its title, else its
 * request's first words) and why it was flagged (the viewer's own note,
 * another member's kept theirs), dated to the minute in UTC, with links
 * that call onNavigateToRun.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { AgentQualityReport } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { agentEvalRunWith } from "../../eval-run/__tests__/eval-fixture.agent";
import { AgentQualityTab } from "../../agent/AgentQualityTab";
import { ACME_ID, orgWrapper } from "../../organization/__tests__/org-fixture";
import { VERSION_HASH, emptyReport, flaggedScore, qualityReport } from "./quality-fixture";

vi.mock("../../models/ModelSelector.js", () => ({
  ModelSelector: () => <span>model picker</span>,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const agent = create(AgentSchema, {
  metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" },
});

function client(
  report: () => Promise<AgentQualityReport>,
  opts: {
    readonly evals?: ReturnType<typeof agentEvalRunWith>[];
    /** The evals as pages, each read by the token the one before names. */
    readonly evalPages?: Record<string, { entries: ReturnType<typeof agentEvalRunWith>[]; nextPageToken: string }>;
  } = {},
) {
  return {
    score: {
      getAgentQualityReport: vi.fn(report),
      listFlaggedByAgent: vi.fn(async () => ({ entries: [
          flaggedScore("s1", "run-health", "run_health_1", ["loop"], VERSION_HASH, "", {
            sessionId: "ses_ledger",
            at: Date.UTC(2026, 11, 3, 17, 48, 30),
          }),
          flaggedScore("s2", "feedback", "run_thumbs_1", [], "", "It never wrote the variance report.", {
            sessionId: "ses_untitled",
            createdBy: "ida_me",
          }),
        ],
        nextPageToken: "" })),
    },
    identityAccount: {
      whoAmI: vi.fn(async () => ({ metadata: { id: "ida_me" }, spec: { idpId: "" } })),
    },
    session: {
      get: vi.fn(async (id: string) => ({
        spec: { subject: id === "ses_ledger" ? "Reconcile the October ledger" : "" },
      })),
    },
    run: {
      get: vi.fn(async () => ({
        spec: { message: "Pull the budget lines for marketing and finance for the quarter" },
      })),
    },
    agent: {
      listVersions: vi.fn(async () => ({
        entries: [
          { versionHash: VERSION_HASH, tag: "v2", isCurrent: true },
          { versionHash: "f".repeat(64), tag: "", appliedAt: { seconds: BigInt(Date.UTC(2026, 11, 4) / 1000), nanos: 0 } },
        ],
        nextPageToken: "",
      })),
    },
    evalrun: {
      listByAgent: vi.fn(async (req: { pageToken: string }) =>
        opts.evalPages?.[req.pageToken] ?? { entries: opts.evals ?? [], nextPageToken: "" },
      ),
    },
    scoringrule: {
      getByAgent: vi.fn(async () => {
        throw new StigmerError("not-found", "no scoring rule", Code.NotFound);
      }),
      create: vi.fn(),
      update: vi.fn(),
    },
  };
}

describe("AgentQualityReportView in the Quality tab", () => {
  it("shows a loading region while the report is read, and the settings below", async () => {
    render(<AgentQualityTab agent={agent} />, {
      wrapper: orgWrapper(client(() => new Promise<AgentQualityReport>(() => {}))),
    });
    expect(await screen.findByText("Loading how this agent's runs went")).toBeDefined();
    expect(
      screen.getByText("Loading how this agent's runs went").parentElement?.getAttribute("aria-busy"),
    ).toBe("true");
    expect(await screen.findByRole("switch")).toBeDefined();
  });

  it("says plainly when no run was graded, and asks again for another window", async () => {
    const mock = client(async () => emptyReport());
    render(<AgentQualityTab agent={agent} />, { wrapper: orgWrapper(mock) });
    expect(await screen.findByText("No graded runs in the last 30 days.")).toBeDefined();
    expect(screen.getByText(/only completed runs.*failed before answering/)).toBeDefined();
    expect(mock.score.getAgentQualityReport).toHaveBeenCalledWith(
      expect.objectContaining({ org: ACME_ID, agentId: "agt_1", days: 30 }),
    );
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    expect(await screen.findByText("No graded runs in the last 7 days.")).toBeDefined();
    expect(mock.score.getAgentQualityReport).toHaveBeenCalledWith(expect.objectContaining({ days: 7 }));
    expect(screen.getByRole("button", { name: "7 days" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows a refusal's message, and still lists the flagged runs", async () => {
    render(<AgentQualityTab agent={agent} />, {
      wrapper: orgWrapper(
        client(async () => {
          throw new StigmerError(
            "failed-precondition",
            "too many grades to count at once: pick fewer days",
            Code.FailedPrecondition,
          );
        }),
      ),
    });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("too many grades to count at once: pick fewer days");
    expect(await screen.findByRole("list", { name: "Flagged conversations" })).toBeDefined();
  });

  it("shows a permission refusal in the SDK's error pattern", async () => {
    render(<AgentQualityTab agent={agent} />, {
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

  it("shows each rate beside its count, the judge per rubric at its current rules", async () => {
    render(<AgentQualityTab agent={agent} />, { wrapper: orgWrapper(client(async () => qualityReport())) });
    const runs = await screen.findByRole("region", { name: "Runs graded" });
    expect(within(runs).getByText("12")).toBeDefined();
    expect(screen.getByText(/only completed runs.*failed before answering/)).toBeDefined();
    const health = screen.getByRole("region", { name: "Run health" });
    expect(within(health).getByText("83% passed")).toBeDefined();
    expect(within(health).getByText("of 12 runs checked")).toBeDefined();
    const task = screen.getByRole("region", { name: "AI judge: task" });
    expect(within(task).getByText("50% passed")).toBeDefined();
    expect(within(task).getByText("of 6 runs graded")).toBeDefined();
    const honest = screen.getByRole("region", { name: "AI judge: honest" });
    expect(within(honest).getByText("of 5 runs graded")).toBeDefined();
    expect(within(screen.getByRole("region", { name: "Thumbs" })).getByText("3 up · 1 down")).toBeDefined();
    expect(screen.getByText(/The AI judge's rules changed in these days/)).toBeDefined();
    expect(screen.getByRole("img", { name: "AI judge, task, daily pass rate" })).toBeDefined();
    // The settings form still follows the report.
    expect(await screen.findByRole("switch")).toBeDefined();
  });

  it("tables each version with its latest finished eval, or no eval", async () => {
    const onOpenEval = vi.fn();
    const evals = [
      agentEvalRunWith(
        [{ slug: "p", cases: [{ name: "a", score: 1 }, { name: "b", score: 1 }, { name: "c", score: 0 }, { name: "d", score: 1 }] }],
        { id: "evr_new", version: VERSION_HASH },
      ),
      agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 0 }] }], { id: "evr_old", version: VERSION_HASH }),
    ];
    render(<AgentQualityTab agent={agent} onOpenEval={onOpenEval} />, {
      wrapper: orgWrapper(client(async () => qualityReport(), { evals })),
    });
    const table = await screen.findByRole("table", { name: "By agent version" });
    const tagged = await within(table).findByRole("row", { name: /^v2 / });
    expect(within(tagged).getByText("83% of 6")).toBeDefined();
    expect(within(tagged).getByText("3 up · 1 down")).toBeDefined();
    const evalLink = await within(tagged).findByRole("button", { name: "75% of 4 cases" });
    fireEvent.click(evalLink);
    expect(onOpenEval).toHaveBeenCalledWith("evr_new");
    const unversioned = within(table).getByRole("row", { name: /^unversioned / });
    expect(within(unversioned).getByText("no eval")).toBeDefined();
    // The judge's current rules never graded the unversioned day.
    expect(within(unversioned).getAllByText("—").length).toBeGreaterThan(0);
  });

  it("finds a version's latest finished eval on a later page of the agent's evals", async () => {
    const onOpenEval = vi.fn();
    const evalPages = {
      "": {
        entries: [
          agentEvalRunWith([{ slug: "p", cases: [{ name: "a" }] }], {
            id: "evr_running",
            version: VERSION_HASH,
            phase: EvalRunPhase.running,
          }),
        ],
        nextPageToken: "page-2",
      },
      "page-2": {
        entries: [agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 1 }] }], { id: "evr_late", version: VERSION_HASH })],
        nextPageToken: "",
      },
    };
    render(<AgentQualityTab agent={agent} onOpenEval={onOpenEval} />, {
      wrapper: orgWrapper(client(async () => qualityReport(), { evalPages })),
    });
    const table = await screen.findByRole("table", { name: "By agent version" });
    const tagged = await within(table).findByRole("row", { name: /^v2 / });
    fireEvent.click(await within(tagged).findByRole("button", { name: "100% of 1 case" }));
    expect(onOpenEval).toHaveBeenCalledWith("evr_late");
  });

  it("lists each flagged conversation as a row: its title and why, the badge, the time and the version, and the row opens it", async () => {
    const onNavigateToRun = vi.fn();
    render(<AgentQualityTab agent={agent} onNavigateToRun={onNavigateToRun} />, {
      wrapper: orgWrapper(client(async () => qualityReport())),
    });
    const list = await screen.findByRole("list", { name: "Flagged conversations" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(screen.getByText("2 in the last 30 days")).toBeDefined();
    const [health, thumbs] = within(list).getAllByRole("listitem");
    expect(await within(health!).findByText("Reconcile the October ledger")).toBeDefined();
    expect(within(health!).getByText("Run health: private reason for loop")).toBeDefined();
    // Each cell says its column in words for a screen reader.
    expect(health!.textContent).toContain("Why: Check failed");
    expect(health!.textContent).toContain("When: 2026-12-03 17:48 UTC");
    expect(health!.textContent).toContain("Version: v2");
    // No title: the request's first words stand in, read from the run.
    expect(await within(thumbs!).findByText("Pull the budget lines for marketing and\u2026")).toBeDefined();
    expect(within(thumbs!).getByText("Your note: \u201cIt never wrote the variance report.\u201d")).toBeDefined();
    expect(thumbs!.textContent).toContain("Why: Thumbs down");
    expect(thumbs!.textContent).toContain("When: 2026-10-10 12:00 UTC");
    expect(thumbs!.textContent).toContain("Version: unversioned");
    // One act per row, the conversation's title: no "Open run" beside it.
    expect(within(health!).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(health!).getByRole("button", { name: "Reconcile the October ledger" }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_health_1");
    // The column line is for the eye alone.
    expect(screen.getByText("When (UTC)").closest("[aria-hidden]")).not.toBeNull();
  });

  it("keeps another member's note theirs", async () => {
    const mock = client(async () => qualityReport());
    mock.score.listFlaggedByAgent.mockResolvedValueOnce({
      entries: [flaggedScore("s9", "feedback", "run_x", [], VERSION_HASH, "their own words", { createdBy: "ida_other" })],
      nextPageToken: "",
    });
    render(<AgentQualityTab agent={agent} />, { wrapper: orgWrapper(mock) });
    const list = await screen.findByRole("list", { name: "Flagged conversations" });
    expect(await within(list).findByText("Thumbs down from another member.")).toBeDefined();
    expect(list.textContent).not.toContain("their own words");
  });

  it("names an untagged version by the day it was applied, never a hash", async () => {
    const report = qualityReport();
    const untagged = "f".repeat(64);
    report.versions.push({ ...report.versions[0]!, agentVersionHash: untagged });
    render(<AgentQualityTab agent={agent} />, { wrapper: orgWrapper(client(async () => report)) });
    const table = await screen.findByRole("table", { name: "By agent version" });
    expect(await within(table).findByRole("row", { name: /^applied 2026-12-04 / })).toBeDefined();
    expect(table.textContent).not.toContain("f".repeat(12));
  });

  it("heads the judge's columns with its questions in words, and lets them wrap", async () => {
    const report = qualityReport();
    render(<AgentQualityTab agent={agent} />, { wrapper: orgWrapper(client(async () => report)) });
    const table = await screen.findByRole("table", { name: "By agent version" });
    const head = within(table).getByRole("columnheader", { name: "AI judge: task" });
    expect(head.className).not.toContain("stg:whitespace-nowrap");
  });

  it("lists flagged conversations without links when the host gives no route", async () => {
    render(<AgentQualityTab agent={agent} />, { wrapper: orgWrapper(client(async () => qualityReport())) });
    const list = await screen.findByRole("list", { name: "Flagged conversations" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(within(list).queryByRole("button")).toBeNull();
  });

  it("asks for an organization when none is active", async () => {
    render(<AgentQualityTab agent={agent} />, {
      wrapper: orgWrapper(client(async () => qualityReport()), []),
    });
    expect(
      await screen.findByText("Pick an organization to see how this agent's runs went in it."),
    ).toBeDefined();
  });

  it("shows the flagged list's own refusal in the SDK's error pattern", async () => {
    const mock = client(async () => qualityReport());
    mock.score.listFlaggedByAgent.mockRejectedValue(
      new StigmerError("unavailable", "the flagged list is unavailable", Code.Unavailable),
    );
    render(<AgentQualityTab agent={agent} />, { wrapper: orgWrapper(mock) });
    await waitFor(() =>
      expect(
        screen.getAllByRole("alert").some((alert) =>
          (alert.textContent ?? "").includes("the flagged list is unavailable"),
        ),
      ).toBe(true),
    );
  });

  it("says none were found yet, and offers to look further back, when a first page is empty but more may follow", async () => {
    // No count while nothing is listed and more may follow: "0+" says nothing.
    const mock = client(async () => qualityReport());
    mock.score.listFlaggedByAgent.mockResolvedValueOnce({ entries: [], nextPageToken: "t1" });
    render(<AgentQualityTab agent={agent} />, { wrapper: orgWrapper(mock) });
    expect(await screen.findByText("No flagged conversations among the most recent grades.")).toBeDefined();
    expect(screen.queryByText(/in the last 30 days$/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Look further back" }));
    const list = await screen.findByRole("list", { name: "Flagged conversations" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(mock.score.listFlaggedByAgent).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: "t1" }));
  });
});
