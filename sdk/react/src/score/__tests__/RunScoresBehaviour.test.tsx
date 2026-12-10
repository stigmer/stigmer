/**
 * Pins the rating controls' behaviour around the thread: the note a person
 * adds after a thumb (typed, capped at 500 characters, trimmed, sent with
 * the same thumb), the bounded refetch after a run turns COMPLETED (asked
 * again until both the run's health score and a judge score arrive, then
 * never again; all three times for a run with no judge; cancelled when the
 * view goes away), a thread with no conversation yet
 * asking for nothing, a control outside a thread rendering nothing, and
 * the two write hooks' answers: a refusal other than SCORE_EXISTS is kept
 * and rethrown, a change to one's own rating is sent as the generated
 * input with the new thumb, and either hook's error clears. What the
 * scores open (a chip's details, the test case panel, the note) is drawn
 * under the chip line in the chips' order, named by its chip while shown,
 * in a block marked `data-disclosed` that loses the mark once the last
 * one closes: the mark the answer's quiet row reads to take room. A rated
 * answer reads at rest: marked `data-rated`, its thumb filled, the other
 * faint, its saved note one line with Edit; the note's Save waits for the
 * write and says "Saved", and a refusal keeps the box and its words.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { sentUpdate } from "../../internal/__tests__/sent-update";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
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
import { buildScoreProto, type ScoreInput } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { FetchCacheContext } from "@stigmer/react-core/internal";
import { RunScores } from "../RunScores";
import { RunScoresProvider } from "../RunScoresContext";
import { RATING_COMMENT_MAX_LENGTH } from "../rating-input";
import { useRateRun } from "../useRateRun";
import { useUpdateRating } from "../useUpdateRating";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function run(id: string, phase: RunPhase, sessionId = "ses_1"): Run {
  return create(RunSchema, {
    metadata: { id, org: "org_acme" },
    spec:
      sessionId === ""
        ? {}
        : { target: { case: "sessionId", value: sessionId } },
    status: { phase },
  });
}

/** A judge's graded verdict on the run: no pending poll follows it. */
function judged(runId: string): Score {
  return create(ScoreSchema, {
    metadata: { id: "scr_judge" },
    spec: {
      runId,
      sessionId: "ses_1",
      metric: "judge",
      source: ScoreSource.judge,
      value: { case: "passed", value: true },
    },
    status: { state: ScoreState.graded },
  });
}

function flaggedHealth(runId: string): Score {
  return create(ScoreSchema, {
    spec: {
      runId,
      metric: "run-health",
      source: ScoreSource.check,
      value: { case: "passed", value: false },
      criteria: [
        {
          name: "no-repeated-calls",
          result: CriterionResult.failed,
          reason: "echo was called 3 times in a row",
        },
      ],
    },
    status: { state: ScoreState.graded },
  });
}

/** The viewer's own thumbs on the run, with a note. */
function myRating(runId: string, passed: boolean, comment: string): Score {
  return create(ScoreSchema, {
    metadata: { id: "scr_mine" },
    spec: {
      runId,
      sessionId: "ses_1",
      metric: "feedback",
      source: ScoreSource.human,
      value: { case: "passed", value: passed },
      comment,
    },
    status: { state: ScoreState.graded, audit: { specAudit: { createdBy: { id: "ida_me" } } } },
  });
}

function list(scores: Score[]) {
  return create(ScoreListSchema, { entries: scores, nextPageToken: "" });
}

function client() {
  return {
    score: {
      listBySession: vi.fn().mockResolvedValue(list([])),
      // The server answers with the stored rating: what was sent, as a score.
      create: vi
        .fn()
        .mockImplementation(async (input: ScoreInput) =>
          buildScoreProto(input),
        ),
      get: vi.fn(),
      update: vi.fn().mockImplementation(async () => create(ScoreSchema, {})),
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

function thread(runs: readonly Run[], runId: string) {
  return (
    <RunScoresProvider runs={runs}>
      <RunScores runId={runId} />
    </RunScoresProvider>
  );
}

describe("the rating control", () => {
  it("renders nothing outside a thread that shows run scores", () => {
    const { container } = render(<RunScores runId="run_1" />, {
      wrapper: wrap(client()),
    });
    expect(container.innerHTML).toBe("");
  });

  it("opens a note after a thumb, capped at 500 characters, and sends it trimmed with the same thumb", async () => {
    const mock = client();
    render(thread([run("run_1", RunPhase.RUN_COMPLETED)], "run_1"), {
      wrapper: wrap(mock),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Bad answer" }));
    await waitFor(() => expect(mock.score.create).toHaveBeenCalledTimes(1));

    const note = await screen.findByRole("textbox", {
      name: "What was wrong with this answer?",
    });
    expect(note.getAttribute("maxlength")).toBe(
      String(RATING_COMMENT_MAX_LENGTH),
    );
    expect(RATING_COMMENT_MAX_LENGTH).toBe(500);
    fireEvent.change(note, { target: { value: "  picked the wrong label  " } });
    fireEvent.submit(note.closest("form") as HTMLFormElement);

    await waitFor(() => expect(mock.score.create).toHaveBeenCalledTimes(2));
    const sent = buildScoreProto(
      mock.score.create.mock.calls[1]?.[0] as ScoreInput,
    );
    expect(sent.spec?.comment).toBe("picked the wrong label");
    expect(sent.spec?.value).toEqual({ case: "passed", value: false });
    // The box closes once the write lands, and says so.
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(screen.getByRole("status", { name: "" }).textContent).toBe("Saved");
  });

  it("shows a rated answer at rest: its row held shown, the thumb filled, the note with Edit", async () => {
    const mock = client();
    mock.score.listBySession.mockResolvedValue(list([myRating("run_1", false, "It never wrote the report.")]));
    const { container } = render(thread([run("run_1", RunPhase.RUN_COMPLETED)], "run_1"), {
      wrapper: wrap(mock),
    });
    const bad = await screen.findByRole("button", { name: "Bad answer" });
    await waitFor(() => expect(bad.getAttribute("aria-pressed")).toBe("true"));
    // The root's mark keeps the answer's quiet row shown with the pointer elsewhere.
    expect(container.querySelector("[data-rated]")).not.toBeNull();
    expect(bad.querySelector("svg")?.getAttribute("fill")).toBe("currentColor");
    // The other thumb stays shown, faint; it is not held to the row's reveal.
    const good = screen.getByRole("button", { name: "Good answer" });
    expect(good.className).not.toContain("stg:opacity-0");
    expect(good.querySelector("svg")?.getAttribute("fill")).toBe("none");
    const line = screen.getByText(/Your note:/);
    expect(line.textContent).toBe("Your note: \u201cIt never wrote the report.\u201d Edit");
    expect(line.hasAttribute("data-noted")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const note = await screen.findByRole("textbox", { name: "What was wrong with this answer?" });
    expect((note as HTMLTextAreaElement).value).toBe("It never wrote the report.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText(/Your note:/)).toBeDefined();
  });

  it("an unrated answer carries no mark, and its thumbs keep the row's reveal", async () => {
    const { container } = render(thread([run("run_1", RunPhase.RUN_COMPLETED)], "run_1"), {
      wrapper: wrap(client()),
    });
    const good = await screen.findByRole("button", { name: "Good answer" });
    expect(container.querySelector("[data-rated]")).toBeNull();
    expect(good.className).toContain("stg:opacity-0");
    expect(container.querySelector("[data-noted]")).toBeNull();
  });

  it("holds the note's Save while the write is in flight, and keeps the box and the refusal when it fails", async () => {
    const mock = client();
    render(thread([run("run_1", RunPhase.RUN_COMPLETED)], "run_1"), { wrapper: wrap(mock) });
    fireEvent.click(await screen.findByRole("button", { name: "Bad answer" }));
    await waitFor(() => expect(mock.score.create).toHaveBeenCalledTimes(1));
    const note = await screen.findByRole("textbox", { name: "What was wrong with this answer?" });

    let refuse: (error: Error) => void = () => {};
    mock.score.create.mockImplementationOnce(
      () => new Promise((_, reject) => { refuse = reject; }),
    );
    fireEvent.change(note, { target: { value: "wrong label" } });
    fireEvent.submit(note.closest("form") as HTMLFormElement);
    const saving = await screen.findByRole("button", { name: "Saving\u2026" });
    expect((saving as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("textbox")).toBeDefined();

    await act(async () => {
      refuse(new ConnectError("only members of this organization can rate its answers", Code.PermissionDenied));
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDefined());
    expect(screen.getByRole("textbox")).toBeDefined();
    expect(screen.getByText(/only members of this organization can rate its answers/)).toBeDefined();
  });

  it("asks for nothing while the thread has no conversation yet", async () => {
    const mock = client();
    render(thread([run("run_1", RunPhase.RUN_COMPLETED, "")], "run_1"), {
      wrapper: wrap(mock),
    });
    await screen.findByRole("button", { name: "Good answer" });
    expect(mock.score.listBySession).not.toHaveBeenCalled();
  });
});

describe("the refetch after a run completes", () => {
  it("asks again until the run's health and judge scores arrive, then stops", async () => {
    const mock = client();
    mock.score.listBySession
      .mockResolvedValueOnce(list([]))
      .mockResolvedValue(list([flaggedHealth("run_1"), judged("run_1")]));
    // A run with no id is skipped, never tracked.
    const unnamed = create(RunSchema, {
      spec: { target: { case: "sessionId", value: "ses_1" } },
      status: { phase: RunPhase.RUN_IN_PROGRESS },
    });
    const view = render(
      thread([run("run_1", RunPhase.RUN_IN_PROGRESS), unnamed], "run_1"),
      { wrapper: wrap(mock) },
    );
    await waitFor(() =>
      expect(mock.score.listBySession).toHaveBeenCalledTimes(1),
    );

    view.rerender(
      thread([run("run_1", RunPhase.RUN_COMPLETED), unnamed], "run_1"),
    );
    expect(
      await screen.findByRole("button", { name: "1 flag" }, { timeout: 2_500 }),
    ).toBeDefined();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 3_000));
    });
    expect(mock.score.listBySession).toHaveBeenCalledTimes(2);
  }, 10_000);

  it("asks all three times for a run whose agent has no AI grading", async () => {
    const mock = client();
    mock.score.listBySession
      .mockResolvedValueOnce(list([]))
      .mockResolvedValue(list([flaggedHealth("run_1")]));
    const view = render(thread([run("run_1", RunPhase.RUN_IN_PROGRESS)], "run_1"), {
      wrapper: wrap(mock),
    });
    await waitFor(() => expect(mock.score.listBySession).toHaveBeenCalledTimes(1));
    view.rerender(thread([run("run_1", RunPhase.RUN_COMPLETED)], "run_1"));
    await waitFor(() => expect(mock.score.listBySession).toHaveBeenCalledTimes(4), {
      timeout: 6_000,
    });
  }, 12_000);

  it("cancels the schedule when the view goes away", async () => {
    const mock = client();
    const view = render(
      thread([run("run_1", RunPhase.RUN_IN_PROGRESS)], "run_1"),
      {
        wrapper: wrap(mock),
      },
    );
    await waitFor(() =>
      expect(mock.score.listBySession).toHaveBeenCalledTimes(1),
    );
    view.rerender(thread([run("run_1", RunPhase.RUN_COMPLETED)], "run_1"));
    view.unmount();
    await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
    expect(mock.score.listBySession).toHaveBeenCalledTimes(1);
  });
});

describe("the write hooks", () => {
  it("keeps and rethrows a refusal that is not SCORE_EXISTS, and clears it", async () => {
    const mock = client();
    const refusal = new ConnectError(
      "run run_1 has not completed; only a completed run is scored",
      Code.FailedPrecondition,
    );
    mock.score.create.mockRejectedValueOnce(refusal);
    const { result } = renderHook(() => useRateRun(), { wrapper: wrap(mock) });

    await act(async () => {
      await expect(
        result.current.rateRun({
          org: "org_acme",
          runId: "run_1",
          passed: true,
        }),
      ).rejects.toBe(refusal);
    });
    expect(mock.score.get).not.toHaveBeenCalled();
    expect(result.current.error?.message).toContain("has not completed");
    act(() => result.current.clearError());
    expect(result.current.error).toBeNull();
  });

  it("changes one's own rating to the new thumb and comment", async () => {
    const mock = client();
    const mine = create(ScoreSchema, {
      metadata: { id: "scr_mine", org: "org_acme" },
      spec: {
        runId: "run_1",
        metric: "feedback",
        source: ScoreSource.human,
        value: { case: "passed", value: true },
        comment: "fine",
      },
    });
    const { result } = renderHook(() => useUpdateRating(), {
      wrapper: wrap(mock),
    });
    await act(async () => {
      await result.current.updateRating(mine, { passed: false });
    });
    const sent = sentUpdate<Score>(mock.score.update);
    expect(sent.id).toBe("scr_mine");
    expect(sent.paths).toEqual(["spec.passed", "spec.comment"]);
    expect(sent.resource.spec?.value).toEqual({ case: "passed", value: false });
    expect(sent.resource.spec?.comment).toBe("");
    expect(result.current.isUpdating).toBe(false);
  });

  it("keeps and rethrows an update's refusal, and clears it", async () => {
    const mock = client();
    const refusal = new ConnectError(
      "only a person's feedback can be changed; a check's verdict is final",
      Code.FailedPrecondition,
    );
    mock.score.update.mockRejectedValueOnce(refusal);
    const { result } = renderHook(() => useUpdateRating(), {
      wrapper: wrap(mock),
    });
    await act(async () => {
      await expect(
        result.current.updateRating(flaggedHealth("run_1"), { passed: true }),
      ).rejects.toBe(refusal);
    });
    expect(result.current.error?.message).toContain("verdict is final");
    act(() => result.current.clearError());
    expect(result.current.error).toBeNull();
  });
});

describe("what the scores open", () => {
  /** A graded score from `source` under `metric`, failing one criterion with a reason. */
  function graded(metric: string, source: ScoreSource, criterion: string, reason: string): Score {
    return create(ScoreSchema, {
      spec: {
        runId: "run_1",
        sessionId: "ses_1",
        metric,
        source,
        value: { case: "passed", value: false },
        criteria: [{ name: criterion, result: CriterionResult.failed, reason }],
      },
      status: { state: ScoreState.graded },
    });
  }

  function renderOpenable() {
    const mock = client();
    mock.score.listBySession.mockResolvedValue(
      list([
        flaggedHealth("run_1"),
        graded("judge", ScoreSource.judge, "acted-only-as-asked", "changed the totals' format too"),
        graded("eval", ScoreSource.eval, "rounds-at-the-total", "rounded each line"),
      ]),
    );
    const withEvals = {
      ...mock,
      eval: { listCasesBySession: vi.fn(async () => ({ entries: [] })), list: vi.fn().mockResolvedValue({ entries: [], nextPageToken: "" }) },
      grant: { checkMyPermission: vi.fn().mockResolvedValue({ isAuthorized: true }) },
    };
    const asked = create(RunSchema, {
      metadata: { id: "run_1", org: "org_acme" },
      spec: { message: "Fix the invoice rounding.", target: { case: "sessionId", value: "ses_1" } },
      status: { phase: RunPhase.RUN_COMPLETED },
    });
    const { container } = render(thread([asked], "run_1"), { wrapper: wrap(withEvals) });
    return container;
  }

  /** The block under the chip line, when anything is open. */
  function disclosed(container: HTMLElement): HTMLElement | null {
    return container.querySelector<HTMLElement>("[data-disclosed]");
  }

  it("draws each opened detail under the chip line, in the chips' order, and names it from its chip", async () => {
    const container = renderOpenable();
    const flags = await screen.findByRole("button", { name: "1 flag" });
    expect(disclosed(container)).toBeNull();
    expect(flags.getAttribute("aria-controls")).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "Eval: 1 of 1 failed" }));
    fireEvent.click(screen.getByRole("button", { name: "Judge: 1 of 1 failed" }));
    fireEvent.click(flags);

    const block = disclosed(container);
    expect(block).not.toBeNull();
    const shown = [...(block?.children ?? [])].map((detail) => detail.textContent ?? "");
    expect(shown).toEqual([
      "echo was called 3 times in a row",
      expect.stringContaining("changed the totals' format too"),
      expect.stringContaining("rounded each line"),
    ]);
    // Each chip names the detail it opened, and the detail sits outside the chip line.
    const detail = document.getElementById(flags.getAttribute("aria-controls") ?? "");
    expect(detail?.textContent).toBe("echo was called 3 times in a row");
    expect(flags.parentElement?.contains(detail ?? null)).toBe(false);
    expect(flags.getAttribute("aria-expanded")).toBe("true");
  });

  it("marks the block while the test case panel or the note is open, and removes the mark once the last closes", async () => {
    const container = renderOpenable();
    const makeCase = await screen.findByRole("button", { name: "Make a test case" });
    fireEvent.click(makeCase);
    expect(disclosed(container)?.querySelector("section[aria-label='Make a test case']")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Good answer" }));
    await screen.findByRole("textbox", { name: "What made this answer good?" });
    fireEvent.click(makeCase);
    expect(disclosed(container)).not.toBeNull();
    expect(makeCase.getAttribute("aria-controls")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(disclosed(container)).toBeNull());
  });
});
