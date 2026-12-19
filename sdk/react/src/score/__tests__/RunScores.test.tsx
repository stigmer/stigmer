/**
 * Pins the run-score surface inside a thread: a thread with run scores off
 * (the guest and embedded audiences) makes no score request and renders no
 * control; with them on, the session's scores are read once, the final
 * answer of a completed run carries the thumbs and the health chip (in the
 * at-risk colour the theme contract measures on the page and on the chip's
 * hover), the chip opens to each flag's reason, a completed run that ended
 * on a step with no closing message carries them at the turn's foot, under
 * its folded steps, a run the platform could not grade
 * says so, and a thumbs-down is sent as a feedback score whose value is
 * false. A second rating the server refuses with SCORE_EXISTS changes the
 * existing one.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { sentUpdate } from "../../internal/__tests__/sent-update";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  RunSchema,
  type Run,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import {
  ScoreSchema,
  type Score,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import {
  CriterionResult,
  ScoreSource,
  ScoreState,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { ScoreListSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { buildScoreProto, type ScoreInput } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { MessageThread } from "../../run/MessageThread";
import type { Turn } from "@stigmer/client";
import { samples } from "@stigmer/react-core/test";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** A one-turn thread: the completed run's record and its turn's events, folded. */
function completedTurn(id: string, answer: string): { turns: readonly Turn[]; runs: Run[] } {
  const message = "triage last night's tickets";
  const run = create(RunSchema, {
    metadata: { id, org: "org_acme" },
    spec: { message, target: { case: "sessionId", value: "ses_1" } },
    status: { phase: RunPhase.RUN_COMPLETED },
  });
  return { turns: samples.fold(samples.turnEvents({ runId: id, message, reply: answer })).turns, runs: [run] };
}

function flaggedHealth(runId: string): Score {
  return create(ScoreSchema, {
    metadata: { id: "scr_health" },
    spec: {
      runId,
      sessionId: "ses_1",
      metric: "run-health",
      source: ScoreSource.check,
      value: { case: "passed", value: false },
      criteria: [
        { name: "no-repeated-calls", result: CriterionResult.passed },
        {
          name: "last-action-succeeded",
          result: CriterionResult.failed,
          reason: "ended on a failed action: create_ticket (step 7)",
        },
      ],
    },
    status: { state: ScoreState.graded },
  });
}

function client(scores: Score[]) {
  return {
    score: {
      listBySession: vi
        .fn()
        .mockResolvedValue(
          create(ScoreListSchema, { entries: scores, nextPageToken: "" }),
        ),
      create: vi
        .fn()
        .mockImplementation(async () => create(ScoreSchema, {})),
      get: vi.fn(),
      update: vi
        .fn()
        .mockImplementation(async () => create(ScoreSchema, {})),
    },
    session: { get: vi.fn(async () => ({ spec: { subject: "" } })) },
    eval: { listCasesBySession: vi.fn(async () => ({ entries: [] })) },
    identityAccount: {
      whoAmI: vi
        .fn()
        .mockResolvedValue({ metadata: { id: "ida_me" }, spec: { idpId: "" } }),
    },
  };
}

function wrap(mock: unknown) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FetchCacheContext.Provider value={null}>
        <StigmerContext.Provider value={mock as never}>
          {children}
        </StigmerContext.Provider>
      </FetchCacheContext.Provider>
    );
  };
}

describe("run scores in a thread", () => {
  it("makes no score request and renders no control when run scores are off", async () => {
    const mock = client([flaggedHealth("run_1")]);
    render(
      <MessageThread {...completedTurn("run_1", "Labelled 12 tickets.")} />,
      {
        wrapper: wrap(mock),
      },
    );
    await screen.findByText("Labelled 12 tickets.");
    expect(mock.score.listBySession).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Good answer" })).toBeNull();
  });

  it("reads the session's scores once and shows thumbs and the flag chip", async () => {
    const mock = client([flaggedHealth("run_1")]);
    render(
      <MessageThread
        {...completedTurn("run_1", "Labelled 12 tickets.")}
        runScores
      />,
      { wrapper: wrap(mock) },
    );

    const chip = await screen.findByRole("button", { name: "1 flag" });
    expect(chip.className).toContain("stg:text-status-degraded");
    expect(mock.score.listBySession).toHaveBeenCalledTimes(1);
    expect(mock.score.listBySession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "ses_1" }),
    );
    expect(screen.getByRole("button", { name: "Good answer" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Bad answer" })).toBeDefined();

    fireEvent.click(chip);
    expect(
      screen.getByText("ended on a failed action: create_ticket (step 7)"),
    ).toBeDefined();
  });

  it("keeps the thumbs and the flag chip of a run that ended on a step, at the turn's foot", async () => {
    const mock = client([flaggedHealth("run_1")]);
    const message = "triage last night's tickets";
    const run = create(RunSchema, {
      metadata: { id: "run_1", org: "org_acme" },
      spec: { message, target: { case: "sessionId", value: "ses_1" } },
      status: { phase: RunPhase.RUN_COMPLETED },
    });
    const turns = samples.fold([
      samples.userMessageEvent(message, { runId: "run_1" }),
      samples.runStatusEvent("running", { runId: "run_1" }),
      samples.agentMessageEvent("Filing the first ticket.", { runId: "run_1" }),
      samples.toolUseEvent("create_ticket", {}, { runId: "run_1", id: "run_1.c1" }),
      samples.toolResultEvent("run_1.c1", "refused", { runId: "run_1", isError: true }),
      samples.runStatusEvent("completed", { runId: "run_1" }),
    ]).turns;
    render(<MessageThread turns={turns} runs={[run]} runScores />, { wrapper: wrap(mock) });

    const chip = await screen.findByRole("button", { name: "1 flag" });
    const how = screen.getByRole("button", { name: /^How it got there/ });
    expect(how.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Good answer" })).toHaveLength(1);
    // Its narration is folded away, not shown as an answer.
    expect(screen.queryByText("Filing the first ticket.")).toBeNull();
  });

  it("says a run was not graded, with the reason", async () => {
    const notGraded = create(ScoreSchema, {
      spec: { runId: "run_1", metric: "run-health", source: ScoreSource.check },
      status: {
        state: ScoreState.not_graded,
        notGradedReason: "grading could not start",
      },
    });
    render(
      <MessageThread {...completedTurn("run_1", "Done.")} runScores />,
      { wrapper: wrap(client([notGraded])) },
    );
    expect(
      await screen.findByText("Not graded: grading could not start"),
    ).toBeDefined();
  });

  it("records a thumbs-down as a rating of false on the run's organization", async () => {
    const mock = client([]);
    render(
      <MessageThread {...completedTurn("run_1", "Done.")} runScores />,
      {
        wrapper: wrap(mock),
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Bad answer" }));
    await waitFor(() =>
      expect(mock.score.create).toHaveBeenCalledTimes(1),
    );
    // What the SDK sends for the input the hook passed: a thumbs-down is a
    // set `false`, never a missing value.
    const sent = buildScoreProto(mock.score.create.mock.calls[0]?.[0] as ScoreInput);
    expect(sent.metadata?.org).toBe("org_acme");
    expect(sent.spec?.runId).toBe("run_1");
    expect(sent.spec?.metric).toBe("feedback");
    expect(sent.spec?.source).toBe(ScoreSource.human);
    expect(sent.spec?.value).toEqual({ case: "passed", value: false });
  });

  it("changes the existing rating when the server says this person already rated", async () => {
    const mock = client([]);
    const existing = create(ScoreSchema, {
      metadata: { id: "scr_mine", org: "org_acme" },
      spec: {
        runId: "run_1",
        metric: "feedback",
        source: ScoreSource.human,
        value: { case: "passed", value: false },
      },
    });
    mock.score.create.mockRejectedValueOnce(
      new ConnectError(
        "you already rated this run",
        Code.AlreadyExists,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: {
              reason: "SCORE_EXISTS",
              domain: "stigmer.ai",
              metadata: { score_id: "scr_mine" },
            },
          },
        ],
      ),
    );
    mock.score.get.mockResolvedValue(existing);
    render(
      <MessageThread {...completedTurn("run_1", "Done.")} runScores />,
      {
        wrapper: wrap(mock),
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Good answer" }));
    await waitFor(() =>
      expect(mock.score.update).toHaveBeenCalledTimes(1),
    );
    expect(mock.score.get).toHaveBeenCalledWith("scr_mine");
    const changed = sentUpdate<Score>(mock.score.update);
    expect(changed.id).toBe("scr_mine");
    expect(changed.paths).toEqual(["spec.passed", "spec.comment"]);
    expect(changed.resource.spec?.value).toEqual({ case: "passed", value: true });
  });
});
