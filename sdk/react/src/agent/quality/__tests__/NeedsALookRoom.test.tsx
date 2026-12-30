/**
 * Pins Quality's Needs a look (`NeedsALookRoom`), with the version names a
 * host hands it from `useVersionName`: each flagged answer as one row (its
 * conversation's title, else its request's first words; each problem on a
 * line of its own, a muted lead and its words, "Automatic check:", "AI
 * judge, <question>:", "Your thumbs down:", several grades of one run
 * joined; its day and version),
 * the title opening the conversation through onNavigateToRun and plain
 * text without it; the viewer's own note, and another member's kept
 * theirs; an untagged version named by the day it was applied, never a
 * hash; the list's own refusal in the SDK's error pattern; an empty first
 * page that may have more after it offering to look further back; what an
 * empty room says, and when every problem is in a conversation only others
 * can open; five rows of many, then the rest; the next page read once
 * every row read is shown, a grade naming no answer never a row; a
 * version picked: the request carrying its hash, the chip naming it with a
 * way back, and its counts, saying how many the viewer can open only once its list is read
 * to its end; Make a case opening the pop-up for the row's answer, or the
 * case already made, by its name in words, with how it does now; and the footers a guest and a non-editor
 * read in place of Make a case.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { StigmerError } from "@stigmer/client";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import {
  AgentQualityReportSchema,
  type AgentQualityReport,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { AUTO_PAGES, NeedsALookRoom, type NeedsALookRoomProps } from "../NeedsALookRoom";
import type { MakeTestDialogProps } from "../MakeTestDialog";
import { useVersionName } from "../../../score/useVersionName";
import { ACME_ID, orgWrapper } from "../../../organization/__tests__/org-fixture";
import { VERSION_HASH, flaggedScore } from "../../../score/__tests__/quality-fixture";

// The pop-up reads the whole conversation; the room only opens it, so a
// stand-in shows which answer it was opened for.
vi.mock("../MakeTestDialog.js", () => ({
  MakeTestDialog: ({ runId, sessionId, onClose }: MakeTestDialogProps) => (
    <section aria-label="Make a case from this answer">
      {`${runId} in ${sessionId}`}
      <button type="button" onClick={onClose}>
        Close
      </button>
    </section>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const agent = create(AgentSchema, {
  metadata: { id: "agt_1", org: ACME_ID, slug: "triage", name: "triage" },
});

/** A version applied with no tag, on 2026-12-04. */
const UNTAGGED_HASH = "f".repeat(64);

/** The report over 90 days: 130 answers, four with a problem, three of them the current version's. */
function report(): AgentQualityReport {
  return create(AgentQualityReportSchema, {
    total: { runs: 130, flaggedRuns: 4 },
    versions: [
      { agentVersionHash: VERSION_HASH, summary: { runs: 120, flaggedRuns: 3 } },
      { agentVersionHash: UNTAGGED_HASH, summary: { runs: 10, flaggedRuns: 1 } },
    ],
  });
}

/** Two answers: a check that failed on a titled conversation, and the viewer's own thumbs down on an untitled one. */
function twoAnswers(): Score[] {
  return [
    flaggedScore("s1", "run-health", "run_health_1", ["loop"], VERSION_HASH, "", {
      sessionId: "ses_ledger",
      at: Date.UTC(2026, 11, 3, 17, 48, 30),
    }),
    flaggedScore("s2", "feedback", "run_thumbs_1", [], "", "It never wrote the variance report.", {
      sessionId: "ses_untitled",
      createdBy: "ida_me",
    }),
  ];
}

interface Page {
  readonly entries: Score[];
  readonly nextPageToken: string;
}

function client(pages: Record<string, Page> = { "": { entries: twoAnswers(), nextPageToken: "" } }) {
  return {
    score: {
      listFlaggedByAgent: vi.fn(async (req: { readonly pageToken: string }) => {
        const page = pages[req.pageToken];
        if (page === undefined) throw new Error(`no page ${req.pageToken}`);
        return page;
      }),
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
    eval: {
      listCasesBySession: vi.fn(async (): Promise<{ entries: { caseName: string; runId: string }[] }> => ({
        entries: [],
      })),
    },
    agent: {
      listVersions: vi.fn(async () => ({
        entries: [
          { versionHash: VERSION_HASH, tag: "v2", isCurrent: true },
          { versionHash: UNTAGGED_HASH, tag: "", appliedAt: { seconds: BigInt(Date.UTC(2026, 11, 4) / 1000), nanos: 0 } },
        ],
        nextPageToken: "",
      })),
    },
  };
}

/** The room as Quality mounts it, its versions named the way the host names them. */
function Room(props: Partial<Omit<NeedsALookRoomProps, "labelOf">>) {
  const labelOf = useVersionName(ACME_ID, "triage");
  return (
    <NeedsALookRoom
      agent={agent}
      viewer={{ guest: false }}
      editable
      report={report()}
      onVersionChange={vi.fn()}
      current={VERSION_HASH}
      onOpenCase={vi.fn()}
      {...props}
      labelOf={labelOf}
    />
  );
}

/**
 * Waits for the first page to be asked for: until the organization is
 * active the room reads nothing, and must not be judged by that.
 */
/** Pages that hold none the viewer can open, each pointing at the next: t{from} to t{from + count - 1}, the last still promising more. */
function emptyPages(from: number, count: number): Record<string, Page> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`t${from + index}`, { entries: [], nextPageToken: `t${from + index + 1}` }]),
  );
}

async function read(mock: ReturnType<typeof client>): Promise<void> {
  await waitFor(() => expect(mock.score.listFlaggedByAgent).toHaveBeenCalled());
}

async function rows(count: number): Promise<HTMLElement[]> {
  const list = await screen.findByRole("list", { name: "Answers that need a look" });
  await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(count));
  return within(list).getAllByRole("listitem");
}

describe("NeedsALookRoom", () => {
  it("lists each flagged answer as a row: its title, why, the day and the version, and the title opens it", async () => {
    const onNavigateToRun = vi.fn();
    const mock = client();
    render(<Room onNavigateToRun={onNavigateToRun} />, { wrapper: orgWrapper(mock) });
    const [health, thumbs] = await rows(2);
    expect(mock.score.listFlaggedByAgent).toHaveBeenCalledWith(
      expect.objectContaining({ org: ACME_ID, agentId: "agt_1", days: 90, agentVersionHash: "" }),
    );
    expect(
      screen.getByText(
        "Answers someone marked down, or that failed a check or the judge. Only the ones you can open are listed.",
      ),
    ).toBeDefined();
    expect(screen.getByText("2")).toBeDefined();

    expect(await within(health!).findByText("Reconcile the October ledger")).toBeDefined();
    expect(health!.textContent).toContain("Automatic check: private reason for loop");
    expect(within(health!).getByText("Automatic check:").className).toContain("stg:text-muted-foreground");
    expect(within(health!).getByText("2026-12-03 \u00b7 current version")).toBeDefined();

    // No title: the request's first words stand in, read from the run.
    expect(await within(thumbs!).findByText("Pull the budget lines for marketing and\u2026")).toBeDefined();
    expect(await within(thumbs!).findByText("Your thumbs down:")).toBeDefined();
    expect(thumbs!.textContent).toContain("Your thumbs down: \u201cIt never wrote the variance report.\u201d");
    expect(within(thumbs!).getByText("2026-10-10 \u00b7 unversioned")).toBeDefined();

    fireEvent.click(within(health!).getByRole("button", { name: "Reconcile the October ledger" }));
    expect(onNavigateToRun).toHaveBeenCalledWith("run_health_1");
  });

  it("lists the answers without links when the host gives no route", async () => {
    render(<Room editable={false} />, { wrapper: orgWrapper(client()) });
    const [health] = await rows(2);
    expect(await within(health!).findByText("Reconcile the October ledger")).toBeDefined();
    const list = screen.getByRole("list", { name: "Answers that need a look" });
    expect(within(list).queryAllByRole("button")).toHaveLength(0);
  });

  it("keeps another member's note theirs", async () => {
    const mock = client({
      "": {
        entries: [
          flaggedScore("s9", "feedback", "run_x", [], VERSION_HASH, "their own words", { createdBy: "ida_other" }),
          flaggedScore("s10", "feedback", "run_y", [], VERSION_HASH, "", { createdBy: "ida_me" }),
        ],
        nextPageToken: "",
      },
    });
    render(<Room />, { wrapper: orgWrapper(mock) });
    const [theirs, mine] = await rows(2);
    // The viewer is known once their own rating reads as theirs.
    expect(await within(mine!).findByText("Your thumbs down, with no note.")).toBeDefined();
    expect(within(theirs!).getByText("Thumbs down from another member")).toBeDefined();
    expect(theirs!.textContent).not.toContain("their own words");
  });

  it("names an untagged version by the day it was applied, never a hash", async () => {
    const mock = client({
      "": { entries: [flaggedScore("s3", "run-health", "run_old", ["loop"], UNTAGGED_HASH)], nextPageToken: "" },
    });
    render(<Room />, { wrapper: orgWrapper(mock) });
    const [row] = await rows(1);
    expect(await within(row!).findByText("2026-10-10 \u00b7 applied 2026-12-04")).toBeDefined();
    expect(row!.textContent).not.toContain("f".repeat(12));
  });

  it("joins several grades of one run into one row, each problem on its own line", async () => {
    const mock = client({
      "": {
        entries: [
          flaggedScore("s4", "judge", "run_both", ["did-the-task"], VERSION_HASH, "", { sessionId: "ses_ledger" }),
          flaggedScore("s5", "run-health", "run_both", ["loop"], VERSION_HASH, "", { sessionId: "ses_ledger" }),
        ],
        nextPageToken: "",
      },
    });
    render(<Room />, { wrapper: orgWrapper(mock) });
    const [row] = await rows(1);
    expect(screen.getByText("1")).toBeDefined();
    expect(row!.textContent).toContain("AI judge, Did the task: private reason for did-the-task");
    expect(row!.textContent).toContain("Automatic check: private reason for loop");
    expect(within(row!).getByText("AI judge, Did the task:").className).toContain("stg:text-muted-foreground");
  });

  it("shows the list's own refusal in the SDK's error pattern", async () => {
    const mock = client();
    mock.score.listFlaggedByAgent.mockRejectedValue(
      new StigmerError("unavailable", "the flagged list is unavailable", Code.Unavailable),
    );
    render(<Room />, { wrapper: orgWrapper(mock) });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn\u2019t read the answers that need a look.");
    expect(alert.textContent).toContain("Nothing was lost: only this read failed.");
    expect(alert.textContent).toContain("the flagged list is unavailable");
    expect(screen.queryByRole("list", { name: "Answers that need a look" })).toBeNull();
  });

  it("says how a case made from an answer does now beside its name", async () => {
    const mock = client();
    mock.eval.listCasesBySession.mockImplementation(async () => ({
      entries: [{ caseName: "untitled-budget", runId: "run_thumbs_1" }],
    }));
    const caseStateOf = vi.fn((caseName: string) => (caseName === "untitled-budget" ? "passes now" : ""));
    render(<Room caseStateOf={caseStateOf} />, { wrapper: orgWrapper(mock) });
    const [, thumbs] = await rows(2);
    await within(thumbs!).findByRole("button", { name: "Case: untitled budget" });
    expect(within(thumbs!).getByText("passes now")).toBeDefined();
  });

  it("reads on by itself when a first page holds none the viewer can open", async () => {
    const mock = client({
      "": { entries: [], nextPageToken: "t1" },
      t1: { entries: twoAnswers(), nextPageToken: "" },
    });
    render(<Room />, { wrapper: orgWrapper(mock) });
    await rows(2);
    expect(mock.score.listFlaggedByAgent).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: "t1" }));
    expect(screen.queryByText("None among the most recent grades.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Look further back" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Show / })).toBeNull();
    // Read to its end: the count is the rows listed, and the rest are said once.
    expect(screen.getByText("2")).toBeDefined();
    expect(
      screen.getByText("2 more need a look, in conversations you can\u2019t open: a conversation is private to the person who had it."),
    ).toBeDefined();
  });

  it("offers to look further back only once it has read its pages by itself and found none", async () => {
    const mock = client({ "": { entries: [], nextPageToken: "t1" }, ...emptyPages(1, AUTO_PAGES + 5) });
    render(<Room />, { wrapper: orgWrapper(mock) });
    const further = await screen.findByRole("button", { name: "Look further back" });
    expect(mock.score.listFlaggedByAgent).toHaveBeenCalledTimes(AUTO_PAGES + 1);
    // No count while nothing is listed and more may follow, and no claim
    // that the window holds nothing.
    expect(screen.queryByText("More than 20")).toBeNull();
    expect(screen.getByText("None among the most recent grades.")).toBeTruthy();
    expect(screen.queryByText(/^Nothing in the last/)).toBeNull();
    fireEvent.click(further);
    await waitFor(() =>
      expect(mock.score.listFlaggedByAgent).toHaveBeenLastCalledWith(
        expect.objectContaining({ pageToken: `t${AUTO_PAGES + 1}` }),
      ),
    );
  });

  it("reads the next page by itself while every row read is shown, and lists no grade that names no answer", async () => {
    const mock = client({
      "": {
        entries: [...twoAnswers(), flaggedScore("s0", "run-health", "", ["loop"])],
        nextPageToken: "t1",
      },
      t1: {
        entries: [flaggedScore("s6", "judge", "run_later", ["did-the-task"], VERSION_HASH, "", { sessionId: "ses_ledger" })],
        nextPageToken: "",
      },
    });
    render(<Room />, { wrapper: orgWrapper(mock) });
    await rows(3);
    expect(mock.score.listFlaggedByAgent).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: "t1" }));
    expect(screen.queryByRole("button", { name: /^Show / })).toBeNull();
  });

  it("asks for an organization when none is active, reading nothing", async () => {
    const mock = client();
    render(<Room />, { wrapper: orgWrapper(mock, []) });
    expect(await screen.findByText("Pick an organization to see the answers that need a look in it.")).toBeTruthy();
    expect(mock.score.listFlaggedByAgent).not.toHaveBeenCalled();
  });

  it("says what lands here when an agent has no answers yet", async () => {
    const mock = client({ "": { entries: [], nextPageToken: "" } });
    render(<Room report={create(AgentQualityReportSchema, { total: { runs: 0 } })} />, { wrapper: orgWrapper(mock) });
    await read(mock);
    expect(await screen.findByText("Nothing yet.")).toBeDefined();
    expect(
      screen.getByText(
        "When someone marks an answer down, or a check fails, the conversation lands here, and you can make it a case.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Look further back" })).toBeNull();
  });

  it("says when every problem is in a conversation the viewer can't open", async () => {
    const mock = client({ "": { entries: [], nextPageToken: "" } });
    render(<Room />, { wrapper: orgWrapper(mock) });
    await read(mock);
    expect(await screen.findByText("None that you can open.")).toBeDefined();
    expect(
      screen.getByText("4 answers need a look, in conversations you can\u2019t open: a conversation is private to the person who had it."),
    ).toBeDefined();
  });

  it("shows five rows of many, then the rest", async () => {
    const many = Array.from({ length: 10 }, (_, index) =>
      flaggedScore(`m${index}`, "run-health", `run_${index}`, ["loop"]),
    );
    render(<Room />, { wrapper: orgWrapper(client({ "": { entries: many, nextPageToken: "" } })) });
    await rows(5);
    expect(screen.getByText("10")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
    await rows(10);
    expect(screen.queryByRole("button", { name: /^Show / })).toBeNull();
  });

  it("shows twenty more on each press across pages, reading the next page ahead once every row read is shown", async () => {
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => flaggedScore(`p${from + index}`, "run-health", `run_${from + index}`, ["loop"]));
    const mock = client({
      "": { entries: page(0, 20), nextPageToken: "t1" },
      t1: { entries: page(20, 15), nextPageToken: "" },
    });
    render(<Room />, { wrapper: orgWrapper(mock) });
    await rows(5);
    fireEvent.click(screen.getByRole("button", { name: "Show 15 more" }));
    await rows(20);
    // Every row read is shown: the next page is read ahead, so the button
    // names rows that are there.
    await waitFor(() =>
      expect(mock.score.listFlaggedByAgent).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: "t1" })),
    );
    expect(mock.score.listFlaggedByAgent).toHaveBeenCalledTimes(2);
    fireEvent.click(await screen.findByRole("button", { name: "Show the next 15" }));
    await rows(35);
    expect(mock.score.listFlaggedByAgent).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: /^Show / })).toBeNull();
  });

  it("narrows to a picked version, says how many of its answers the viewer can open once its list is read to its end", async () => {
    const onVersionChange = vi.fn();
    const mock = client();
    render(<Room version={VERSION_HASH} onVersionChange={onVersionChange} />, { wrapper: orgWrapper(mock) });
    await rows(2);
    expect(mock.score.listFlaggedByAgent).toHaveBeenCalledWith(
      expect.objectContaining({ agentVersionHash: VERSION_HASH, days: 90 }),
    );
    expect(await screen.findByText("v2 (current)")).toBeDefined();
    expect(screen.getByText("3 of 120 answers had a problem. You can open 2 of them.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Show every version" }));
    expect(onVersionChange).toHaveBeenCalledWith(undefined);
  });

  it("says the rest are in conversations the viewer can't open while a picked version's list has more to read", async () => {
    const mock = client({ "": { entries: twoAnswers(), nextPageToken: "t1" }, ...emptyPages(1, AUTO_PAGES + 5) });
    render(<Room version={VERSION_HASH} />, { wrapper: orgWrapper(mock) });
    await rows(2);
    await waitFor(() => expect(mock.score.listFlaggedByAgent).toHaveBeenCalledTimes(AUTO_PAGES + 1));
    expect(
      screen.getByText(
        "3 of 120 answers had a problem. The ones you can open are below; the rest are in conversations you can\u2019t open.",
      ),
    ).toBeDefined();
    expect(screen.queryByText(/You can open/)).toBeNull();
    // Two rows and more may follow: no count that promises rows not there.
    expect(screen.queryByText("More than 20")).toBeNull();
    expect(screen.getByRole("button", { name: "Show the next 20" })).toBeDefined();
  });

  it("says nobody used a picked version the report doesn't hold", async () => {
    const other = "c".repeat(64);
    const mock = client({ "": { entries: [], nextPageToken: "" } });
    render(<Room version={other} />, { wrapper: orgWrapper(mock) });
    await read(mock);
    expect(await screen.findByText("Nobody has used it in the last 90 days.")).toBeDefined();
  });

  it("opens Make a case for the row's answer, and names a case already made from it", async () => {
    const onOpenCase = vi.fn();
    const mock = client();
    mock.eval.listCasesBySession.mockImplementation(async () => ({
      entries: [{ caseName: "untitled-budget", runId: "run_thumbs_1" }],
    }));
    render(<Room onOpenCase={onOpenCase} />, { wrapper: orgWrapper(mock) });
    const [health, thumbs] = await rows(2);
    fireEvent.click(await within(thumbs!).findByRole("button", { name: "Case: untitled budget" }));
    expect(onOpenCase).toHaveBeenCalledWith("untitled-budget");
    expect(within(thumbs!).queryByRole("button", { name: /^Make a case from / })).toBeNull();

    fireEvent.click(within(health!).getByRole("button", { name: /^Make a case from / }));
    const popup = screen.getByRole("region", { name: "Make a case from this answer" });
    expect(popup.textContent).toContain("run_health_1 in ses_ledger");
    fireEvent.click(within(popup).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Make a case from this answer" })).toBeNull();
  });

  it("tells a guest where cases are made, and reads none of the agent's cases", async () => {
    const mock = client();
    render(<Room viewer={{ guest: true, owner: "Acme", here: "Globex" }} />, { wrapper: orgWrapper(mock) });
    await rows(2);
    expect(screen.getByText("Cases for this agent are made in Acme, where it belongs.")).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Make a case from / })).toBeNull();
    expect(mock.eval.listCasesBySession).not.toHaveBeenCalled();
  });

  it("tells someone who can't edit the agent who makes cases", async () => {
    render(<Room editable={false} />, { wrapper: orgWrapper(client()) });
    await rows(2);
    expect(screen.getByText("Someone who can edit this agent\u2019s cases can make one from an answer.")).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Make a case from / })).toBeNull();
  });
});
