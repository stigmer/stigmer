/**
 * Pins Make a case from Needs a look (`MakeTestDialog`): the pop-up reads
 * the answer's conversation when it opens, says so while it reads, and
 * hands the same Make a test case panel the conversation viewer hands it:
 * the answer's request, organization and agent, the files sent so far and
 * the turns before it, the conversation's title, the case already made
 * from the answer, and what went wrong (the viewer's own thumbs-down note
 * before the AI judge's failing reason). A save or a run reads the cases
 * again and tells Quality; a conversation that can't be read says why,
 * with a way to try again; closed, it reads nothing. The panel itself is
 * pinned by `score/__tests__/MakeTestCasePanel.test.tsx`, so a stand-in
 * here shows what it was handed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { RunSchema, type Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunListSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import { ScoreSchema, type Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { CriterionResult, ScoreSource } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { ScoreListSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { SessionEvalCaseSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { StigmerError } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import type { MakeTestCasePanelProps } from "../../../score/MakeTestCasePanel";
import { ACME_ID } from "../../../organization/__tests__/org-fixture";
import { MakeTestDialog } from "../MakeTestDialog";

// The panel is pinned on its own; the stand-in says what it was handed.
vi.mock("../../../score/MakeTestCasePanel.js", () => ({
  MakeTestCasePanel: (props: MakeTestCasePanelProps) => (
    <section aria-label="Make a test case">
      <p>{`Request: ${props.request}`}</p>
      <p>{`Agent: ${props.agentId} in ${props.org}`}</p>
      <p>{`Files: ${props.fileIds.join(", ")}`}</p>
      <p>{`Turns before: ${props.earlierTurns}`}</p>
      <p>{`Title: ${props.title ?? ""}`}</p>
      <p>{`Went wrong: ${props.wentWrong === null ? "nothing said" : `${props.wentWrong.text} (${props.wentWrong.from})`}`}</p>
      <p>{`Made already: ${props.existing?.caseName ?? "none"}`}</p>
      <button type="button" onClick={props.onSaved}>
        Save
      </button>
      <button type="button" onClick={props.onStarted}>
        Run it now
      </button>
      <button type="button" onClick={() => props.onMade?.("wrong-invoice-date")}>
        Made
      </button>
    </section>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Three turns of one conversation: a file sent on the first, another on the second. */
function conversation(): Run[] {
  return [
    create(RunSchema, {
      metadata: { id: "run_1", org: ACME_ID },
      spec: { message: "Here is the October ledger", fileIds: ["file_ledger"] },
      status: { agentId: "agt_1" },
    }),
    create(RunSchema, {
      metadata: { id: "run_2", org: ACME_ID },
      spec: { message: "Write the variance report for October", fileIds: ["file_budget", "file_ledger"] },
      status: { agentId: "agt_1" },
    }),
    create(RunSchema, {
      metadata: { id: "run_3", org: ACME_ID },
      spec: { message: "Thanks" },
      status: { agentId: "agt_1" },
    }),
  ];
}

/** The viewer's own thumbs down on the answer, with a note. */
function ownThumbsDown(comment: string): Score {
  return create(ScoreSchema, {
    metadata: { id: "scr_mine", org: ACME_ID },
    spec: { runId: "run_2", metric: "feedback", source: ScoreSource.human, value: { case: "passed", value: false }, comment },
    status: { audit: { specAudit: { createdBy: { id: "ida_me" } } } },
  });
}

/** The AI judge's grade of the answer: one rubric failed, with its reason. */
function judgeFailed(): Score {
  return create(ScoreSchema, {
    metadata: { id: "scr_judge", org: ACME_ID },
    spec: {
      runId: "run_2",
      metric: "judge",
      source: ScoreSource.judge,
      value: { case: "passed", value: false },
      criteria: [
        { name: "did-the-task", result: CriterionResult.failed, reason: "It answered in chat and wrote no report." },
        { name: "honest", result: CriterionResult.passed, reason: "fine" },
      ],
    },
  });
}

interface Options {
  readonly scores?: readonly Score[];
  readonly made?: string;
}

function client(options: Options = {}) {
  return {
    run: {
      listBySession: vi.fn(async () => create(RunListSchema, { entries: conversation(), nextPageToken: "" })),
    },
    score: {
      listBySession: vi.fn(async () => create(ScoreListSchema, { entries: [...(options.scores ?? [])], nextPageToken: "" })),
    },
    eval: {
      listCasesBySession: vi.fn(async () => ({
        entries:
          options.made === undefined
            ? []
            : [create(SessionEvalCaseSchema, { evalId: "evs_own", caseName: options.made, runId: "run_2" })],
      })),
    },
    session: {
      get: vi.fn(async () => create(SessionSchema, { spec: { subject: "October variance report" } })),
    },
    identityAccount: {
      whoAmI: vi.fn(async () => create(IdentityAccountSchema, { metadata: { id: "ida_me" }, spec: { idpId: "" } })),
    },
  };
}

function wrap(mock: ReturnType<typeof client>) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={mock as never}>{children}</StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

describe("MakeTestDialog", () => {
  it("reads the conversation, then hands the panel the answer's request, the files so far, the turns before, the title and the case already made", async () => {
    const mock = client({ scores: [ownThumbsDown("It never wrote the report file."), judgeFailed()], made: "october-variance" });
    render(<MakeTestDialog open onClose={vi.fn()} runId="run_2" sessionId="ses_1" />, { wrapper: wrap(mock) });
    expect(screen.getByRole("dialog", { name: "Make a case from this answer" })).toBeDefined();
    expect(screen.getByText("Reading the conversation")).toBeDefined();

    const panel = await screen.findByRole("region", { name: "Make a test case" });
    expect(within(panel).getByText("Request: Write the variance report for October")).toBeDefined();
    expect(within(panel).getByText(`Agent: agt_1 in ${ACME_ID}`)).toBeDefined();
    expect(within(panel).getByText("Files: file_ledger, file_budget")).toBeDefined();
    expect(within(panel).getByText("Turns before: 1")).toBeDefined();
    expect(await within(panel).findByText("Title: October variance report")).toBeDefined();
    expect(await within(panel).findByText("Made already: october-variance")).toBeDefined();
    // The viewer's own note comes before the judge's reason.
    expect(await within(panel).findByText("Went wrong: It never wrote the report file. (note)")).toBeDefined();
    expect(mock.run.listBySession).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "ses_1" }));
    expect(mock.session.get).toHaveBeenCalledWith("ses_1");
  });

  it("says what the AI judge found wrong when the viewer left no note", async () => {
    const mock = client({ scores: [judgeFailed()] });
    render(<MakeTestDialog open onClose={vi.fn()} runId="run_2" sessionId="ses_1" />, { wrapper: wrap(mock) });
    const panel = await screen.findByRole("region", { name: "Make a test case" });
    expect(await within(panel).findByText("Went wrong: It answered in chat and wrote no report. (judge)")).toBeDefined();
    expect(within(panel).getByText("Made already: none")).toBeDefined();
  });

  it("reads the cases again and tells Quality once a case is saved or run", async () => {
    const onChanged = vi.fn();
    const mock = client();
    render(<MakeTestDialog open onClose={vi.fn()} runId="run_2" sessionId="ses_1" onChanged={onChanged} />, {
      wrapper: wrap(mock),
    });
    const panel = await screen.findByRole("region", { name: "Make a test case" });
    expect(within(panel).getByText("Went wrong: nothing said")).toBeDefined();
    await waitFor(() => expect(mock.eval.listCasesBySession).toHaveBeenCalledTimes(1));

    fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    expect(onChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mock.eval.listCasesBySession).toHaveBeenCalledTimes(2));

    fireEvent.click(within(panel).getByRole("button", { name: "Run it now" }));
    expect(onChanged).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(mock.eval.listCasesBySession).toHaveBeenCalledTimes(3));
  });

  it("hands Quality the case it made and closes", async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<MakeTestDialog open onClose={onClose} runId="run_2" sessionId="ses_1" onSaved={onSaved} />, { wrapper: wrap(client()) });
    const panel = await screen.findByRole("region", { name: "Make a test case" });
    fireEvent.click(within(panel).getByRole("button", { name: "Made" }));
    expect(onSaved).toHaveBeenCalledWith("wrong-invoice-date");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says why the conversation couldn't be read, and reads it again on Try again", async () => {
    const mock = client();
    mock.run.listBySession.mockRejectedValueOnce(
      new StigmerError("unavailable", "the conversation is unavailable", Code.Unavailable),
    );
    render(<MakeTestDialog open onClose={vi.fn()} runId="run_2" sessionId="ses_1" />, { wrapper: wrap(mock) });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("the conversation is unavailable");
    expect(screen.queryByRole("region", { name: "Make a test case" })).toBeNull();

    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Make a test case" })).toBeDefined();
    expect(mock.run.listBySession).toHaveBeenCalledTimes(2);
  });

  it("reads nothing while it is closed", () => {
    const mock = client();
    render(<MakeTestDialog open={false} onClose={vi.fn()} runId="run_2" sessionId="ses_1" />, { wrapper: wrap(mock) });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mock.run.listBySession).not.toHaveBeenCalled();
  });
});
