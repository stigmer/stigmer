// Tests for the headless stream driver over a session's event log: every
// stored event reaches the renderer and the fold after it; the drive ends
// with the followed turn's phase, error and folded turn once that turn ends
// (another turn's end does not end it, nor an idle written before it
// began); asks are answered once each, with the run's --approve-default
// answer, only when the session idles waiting on them; a refusal because the
// call no longer waits is settled, any other failure ends the drive with a
// message naming how to re-attach; a dropped stream is classified; an abort
// exits cleanly; the follow is aborted on every way out. A call of one of the
// host app's own tools is never answered: once an idle names one, the drive
// answers the asks it names and ends, naming the calls the turn waits on the
// app for. A finished session's events replay through the renderer.
//
// With a line asker and no --approve-default, a person answers instead: one
// question at a time, the next only under a status the server re-stated after
// the last answer (so an "all" answer's siblings, settled by the server, are
// never asked); the stream is read while the person thinks, so a question
// answered from the console steps aside and the turn's end closes it; folds
// that arrive while a question is open are drawn when it closes; the flag, or
// a closed asker, answers as before (its failures and its wait on the host app
// included); the turn ending while an answer is in flight asks nothing more;
// anything the questions throw ends the drive with its message.

import { Code, ConnectError } from "@connectrpc/connect";
import type { SessionEvent } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import type { StreamSessionEventsResponse } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { eventTypeOf, NO_ONE_COULD_ANSWER, type SessionFold, type ToolUse } from "@stigmer/client";
import { describe, expect, it } from "vitest";
import { asked, confirmed, customUse, frameOf, idle, phase, said, use, user } from "../../__test-utils__/session-events.js";
import type { AskAnswer } from "../answer.js";
import { type AnswerSource, type HeadlessRenderer, type HeadlessStreamDeps, renderReplay, runHeadlessStream } from "../headless.js";

const R = "run_a";

class RecordingRenderer implements HeadlessRenderer {
  readonly types: string[] = [];
  readonly folds: SessionFold[] = [];
  readonly answered: Array<{ id: string; choice: AnswerSource; answer: AskAnswer }> = [];
  readonly withdrawnIds: string[] = [];
  event(event: SessionEvent): void {
    this.types.push(eventTypeOf(event));
  }
  fold(fold: SessionFold): void {
    this.folds.push(fold);
  }
  answering(ask: ToolUse, choice: AnswerSource, answer: AskAnswer): void {
    this.answered.push({ id: ask.id, choice, answer });
  }
  withdrawn(ask: ToolUse): void {
    this.withdrawnIds.push(ask.id);
  }
}

// A follow the test feeds as it goes: each pushed event is yielded in turn,
// and it waits for more until its signal aborts.
function feed() {
  const queue: SessionEvent[] = [];
  let wake = (): void => {};
  const seen: { signal?: AbortSignal } = {};
  return {
    seen,
    push(...events: SessionEvent[]) {
      queue.push(...events);
      wake();
    },
    async *follow(signal: AbortSignal): AsyncIterable<StreamSessionEventsResponse> {
      seen.signal = signal;
      for (;;) {
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) yield frameOf(next);
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        await new Promise<void>((resolve) => {
          wake = resolve;
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      }
    },
  };
}

// A line asker the test answers: each question waits until the test replies.
class FakeAsker {
  closed = false;
  readonly questions: Array<{ id: string; signal: AbortSignal; reply: (answer: AskAnswer | undefined) => void }> = [];
  ask(tool: ToolUse, signal: AbortSignal): Promise<AskAnswer | undefined> {
    return new Promise((resolve) => this.questions.push({ id: tool.id, signal, reply: resolve }));
  }
  ids(): string[] {
    return this.questions.map((question) => question.id);
  }
  last() {
    const question = this.questions.at(-1);
    if (question === undefined) throw new Error("nothing was asked");
    return question;
  }
}

const turns = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

function source(events: SessionEvent[]): (signal: AbortSignal) => AsyncIterable<StreamSessionEventsResponse> {
  return async function* (signal: AbortSignal) {
    for (const event of events) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      yield frameOf(event);
    }
  };
}

// A source that yields `events`, then waits until its signal aborts.
function held(events: SessionEvent[], seen: { signal?: AbortSignal }) {
  return async function* (signal: AbortSignal) {
    seen.signal = signal;
    for (const event of events) yield frameOf(event);
    await new Promise((_resolve, reject) =>
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }),
    );
  };
}

function deps(overrides: Partial<HeadlessStreamDeps>): HeadlessStreamDeps {
  return {
    follow: source([]),
    answer: async () => {},
    approveDefault: "",
    renderer: new RecordingRenderer(),
    sessionId: "ses_1",
    runId: R,
    signal: new AbortController().signal,
    ...overrides,
  };
}

/** A turn that waits on two asks. */
function waitingTurn(): SessionEvent[] {
  return [
    user(R, "clean up"),
    phase(R, "running"),
    use(R, "c1", "shell", { permission: "ask" }),
    asked(R, "c1"),
    use(R, "c2", "delete", { permission: "ask" }),
    asked(R, "c2"),
    idle("requires_action", [`${R}.c1`, `${R}.c2`]),
  ];
}

describe("runHeadlessStream", () => {
  it("renders every event and the fold after it, and ends with the turn's phase", async () => {
    const renderer = new RecordingRenderer();
    const result = await runHeadlessStream(
      deps({
        follow: source([user(R, "hi"), phase(R, "running"), said(R, 0, "Hello."), phase(R, "completed"), said(R, 1, "late")]),
        renderer,
      }),
    );
    expect(result.phase).toBe("completed");
    expect(result.error).toBe("");
    expect(result.turn?.answer).toBe("Hello.");
    expect(renderer.types).toEqual(["user.message", "stigmer.run.status", "agent.message", "stigmer.run.status"]);
    expect(renderer.folds).toHaveLength(4);
  });

  it("carries a failed turn's error", async () => {
    const result = await runHeadlessStream(deps({ follow: source([user(R, "hi"), phase(R, "failed", "model refused")]) }));
    expect([result.phase, result.error]).toEqual(["failed", "model refused"]);
  });

  it("follows past another turn's end until its own turn ends", async () => {
    const renderer = new RecordingRenderer();
    const result = await runHeadlessStream(
      deps({
        follow: source([user("run_0", "before"), phase("run_0", "completed"), user(R, "now"), phase(R, "completed")]),
        renderer,
      }),
    );
    expect(result.turn?.runId).toBe(R);
    expect(renderer.types).toHaveLength(4);
  });

  it("follows a turn sent after the session idled until that turn ends (stigmer#2553)", async () => {
    const renderer = new RecordingRenderer();
    const result = await runHeadlessStream(
      deps({
        follow: source([user("run_0", "before"), phase("run_0", "completed"), idle("end_turn"), user(R, "now"), phase(R, "completed")]),
        renderer,
      }),
    );
    expect([result.turn?.runId, result.phase]).toEqual([R, "completed"]);
    expect(renderer.types).toHaveLength(5);
  });

  it("CLI-06 answers each ask the session waits on once, with the --approve-default answer", async () => {
    const renderer = new RecordingRenderer();
    const answers: Array<[string, AskAnswer]> = [];
    const result = await runHeadlessStream(
      deps({
        follow: source([...waitingTurn(), user("run_x", "unrelated"), phase(R, "completed")]),
        answer: async (id, answer) => void answers.push([id, answer]),
        approveDefault: "allow",
        renderer,
      }),
    );
    expect(answers).toEqual([
      [`${R}.c1`, { kind: "allow" }],
      [`${R}.c2`, { kind: "allow" }],
    ]);
    expect(renderer.answered.map((a) => [a.id, a.choice])).toEqual([
      [`${R}.c1`, "allow"],
      [`${R}.c2`, "allow"],
    ]);
    expect(result.phase).toBe("completed");
  });

  it("answers only the asks an idle names, each once across idles", async () => {
    const answers: string[] = [];
    await runHeadlessStream(
      deps({
        follow: source([
          ...waitingTurn().slice(0, 6),
          idle("requires_action", [`${R}.c1`]),
          idle("requires_action", [`${R}.c1`, `${R}.c2`]),
          phase(R, "completed"),
        ]),
        answer: async (id) => void answers.push(id),
      }),
    );
    expect(answers).toEqual([`${R}.c1`, `${R}.c2`]);
  });

  it("never answers a call of the host app's own tool: it answers the asks the idle names, then ends waiting on the app", async () => {
    const answers: string[] = [];
    const seen: { signal?: AbortSignal } = {};
    const result = await runHeadlessStream(
      deps({
        follow: held(
          [
            user(R, "register"),
            phase(R, "running"),
            use(R, "c1", "shell", { permission: "ask" }),
            asked(R, "c1"),
            customUse(R, "c2", "show_registration_form", { service: "payments" }),
            idle("requires_action", [`${R}.c1`, `${R}.c2`]),
          ],
          seen,
        ),
        answer: async (id) => void answers.push(id),
      }),
    );
    expect(answers).toEqual([`${R}.c1`]);
    expect([result.phase, result.error, result.waitingOnHost.map((call) => [call.id, call.name])]).toEqual([
      "waiting",
      "",
      [[`${R}.c2`, "show_registration_form"]],
    ]);
    expect(seen.signal?.aborted, "the follow is closed").toBe(true);
  });

  it("answers nothing before the session idles waiting on the ask", async () => {
    const answers: string[] = [];
    await runHeadlessStream(
      deps({
        follow: source([user(R, "go"), use(R, "c1", "shell", { permission: "ask" }), asked(R, "c1"), phase(R, "cancelled")]),
        answer: async (id) => void answers.push(id),
      }),
    );
    expect(answers).toEqual([]);
  });

  it("CLI-06 denies saying nobody could answer when --approve-default is unset (an older server ran the turn interactive)", async () => {
    const answers: AskAnswer[] = [];
    await runHeadlessStream(
      deps({ follow: source([...waitingTurn().slice(0, 4), idle("requires_action", [`${R}.c1`]), phase(R, "completed")]), answer: async (_id, answer) => void answers.push(answer) }),
    );
    expect(answers).toEqual([{ kind: "deny", reason: NO_ONE_COULD_ANSWER }]);
  });

  it("settles a refusal whose call no longer waits and answers the rest", async () => {
    const answers: string[] = [];
    const result = await runHeadlessStream(
      deps({
        follow: source([...waitingTurn(), phase(R, "completed")]),
        approveDefault: "allow-all",
        answer: async (id) => {
          answers.push(id);
          if (id === `${R}.c2`) throw new ConnectError(`tool use ${id} was already answered otherwise`, Code.FailedPrecondition);
        },
      }),
    );
    expect(answers).toEqual([`${R}.c1`, `${R}.c2`]);
    expect([result.phase, result.error]).toEqual(["completed", ""]);
  });

  it("ends with a re-attach message when an answer fails for good", async () => {
    const result = await runHeadlessStream(
      deps({
        follow: source(waitingTurn()),
        sessionId: "ses_9",
        answer: async () => {
          throw new ConnectError("nope", Code.PermissionDenied);
        },
      }),
    );
    expect(result.phase).toBe("");
    expect(result.error).toContain("Failed to answer the shell call");
    expect(result.error).toContain("stigmer resume ses_9");
    expect(result.turn?.runId).toBe(R);
  });

  it("names no resume when the run has no session", async () => {
    const result = await runHeadlessStream(
      deps({
        follow: source(waitingTurn()),
        sessionId: "",
        answer: async () => {
          throw new ConnectError("refused", Code.PermissionDenied);
        },
      }),
    );
    expect(result.error).toBe("Failed to answer the shell call: [permission_denied] refused");
  });

  it("returns empty when aborted while answering", async () => {
    const controller = new AbortController();
    const result = await runHeadlessStream(
      deps({
        follow: source(waitingTurn()),
        signal: controller.signal,
        answer: async () => {
          controller.abort();
          throw new ConnectError("cancelled", Code.Canceled);
        },
      }),
    );
    expect(result).toEqual({ phase: "", error: "", turn: undefined, waitingOnHost: [] });
  });

  it("classifies a dropped stream with a resume hint", async () => {
    const result = await runHeadlessStream(
      deps({
        follow: async function* () {
          yield frameOf(user(R, "hi"));
          throw new ConnectError("gone", Code.Unavailable);
        },
      }),
    );
    expect(result.error).toContain("Connection to server lost.");
    expect(result.error).toContain("stigmer resume ses_1");
  });

  it("returns empty when the follow ends before the turn does", async () => {
    const result = await runHeadlessStream(deps({ follow: source([user(R, "hi"), phase(R, "running")]) }));
    expect(result).toEqual({ phase: "", error: "", turn: undefined, waitingOnHost: [] });
  });

  it("skips a frame that changes nothing", async () => {
    const event = user(R, "hi");
    const renderer = new RecordingRenderer();
    await runHeadlessStream(deps({ follow: source([event, event]), renderer }));
    expect(renderer.types).toHaveLength(2);
    expect(renderer.folds).toHaveLength(1);
  });

  it("aborts the follow once the turn has ended", async () => {
    const seen: { signal?: AbortSignal } = {};
    const result = await runHeadlessStream(deps({ follow: held([user(R, "hi"), phase(R, "completed")], seen) }));
    expect(result.phase).toBe("completed");
    expect(seen.signal?.aborted).toBe(true);
  });

  it("passes the caller's abort through to the follow and exits cleanly", async () => {
    const controller = new AbortController();
    const seen: { signal?: AbortSignal } = {};
    const running = runHeadlessStream(deps({ follow: held([user(R, "hi")], seen), signal: controller.signal }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(seen.signal?.aborted).toBe(false);
    controller.abort();
    expect(await running).toEqual({ phase: "", error: "", turn: undefined, waitingOnHost: [] });
    expect(seen.signal?.aborted).toBe(true);
  });
});

describe("runHeadlessStream with a person at the terminal", () => {
  function person(overrides: Partial<HeadlessStreamDeps> = {}) {
    const stream = feed();
    const asker = new FakeAsker();
    const renderer = new RecordingRenderer();
    const answers: Array<[string, AskAnswer]> = [];
    const running = runHeadlessStream(
      deps({ follow: (signal) => stream.follow(signal), asker, renderer, answer: async (id, answer) => void answers.push([id, answer]), ...overrides }),
    );
    return { stream, asker, renderer, answers, running };
  }

  it("asks one question at a time, the next only once the server re-states what still waits", async () => {
    const { stream, asker, renderer, answers, running } = person();
    stream.push(...waitingTurn());
    await turns();
    expect(asker.ids()).toEqual([`${R}.c1`]);
    asker.last().reply({ kind: "allow" });
    await turns();
    expect(answers).toEqual([[`${R}.c1`, { kind: "allow" }]]);
    expect(asker.ids(), "no second question under the status the answer was given under").toEqual([`${R}.c1`]);
    stream.push(confirmed(R, "c1", "allow"), idle("requires_action", [`${R}.c2`]));
    await turns();
    expect(asker.ids()).toEqual([`${R}.c1`, `${R}.c2`]);
    asker.last().reply({ kind: "deny", reason: "not that one" });
    stream.push(phase(R, "completed"));
    expect((await running).phase).toBe("completed");
    expect(answers.at(-1)).toEqual([`${R}.c2`, { kind: "deny", reason: "not that one" }]);
    expect(renderer.answered.map((a) => [a.id, a.choice])).toEqual([
      [`${R}.c1`, "person"],
      [`${R}.c2`, "person"],
    ]);
  });

  it("never asks about a call an all answer settled: the server's re-stated idle leaves it out", async () => {
    const { stream, asker, answers, running } = person();
    stream.push(...waitingTurn(), use(R, "c3", "fetch", { permission: "ask" }), asked(R, "c3"), idle("requires_action", [`${R}.c1`, `${R}.c2`, `${R}.c3`]));
    await turns();
    asker.last().reply({ kind: "grant" });
    await turns();
    stream.push(confirmed(R, "c1", "allow"), confirmed(R, "c2", "allow"), idle("requires_action", [`${R}.c3`]));
    await turns();
    expect(asker.ids()).toEqual([`${R}.c1`, `${R}.c3`]);
    asker.last().reply({ kind: "allow" });
    stream.push(phase(R, "completed"));
    await running;
    expect(answers.map(([id, answer]) => [id, answer.kind])).toEqual([
      [`${R}.c1`, "grant"],
      [`${R}.c3`, "allow"],
    ]);
  });

  it("opens the next question when the re-stated idle arrived while the answer was in flight", async () => {
    let release = (): void => {};
    const { stream, asker, running } = person({ answer: () => new Promise<void>((resolve) => (release = resolve)) });
    stream.push(...waitingTurn());
    await turns();
    asker.last().reply({ kind: "allow" });
    await turns();
    stream.push(confirmed(R, "c1", "allow"), idle("requires_action", [`${R}.c2`]));
    await turns();
    expect(asker.ids()).toEqual([`${R}.c1`]);
    release();
    await turns();
    expect(asker.ids()).toEqual([`${R}.c1`, `${R}.c2`]);
    stream.push(phase(R, "completed"));
    await running;
  });

  it("lets --approve-default answer when it is set, asking no one", async () => {
    const { stream, asker, answers, running } = person({ approveDefault: "allow" });
    stream.push(...waitingTurn(), phase(R, "completed"));
    await running;
    expect(asker.ids()).toEqual([]);
    expect(answers.map(([id]) => id)).toEqual([`${R}.c1`, `${R}.c2`]);
  });

  it("answers as an unattended run does once the asker is closed", async () => {
    const stream = feed();
    const asker = Object.assign(new FakeAsker(), { closed: true });
    const renderer = new RecordingRenderer();
    const answers: AskAnswer[] = [];
    const running = runHeadlessStream(deps({ follow: (signal) => stream.follow(signal), asker, renderer, answer: async (_id, answer) => void answers.push(answer) }));
    stream.push(...waitingTurn(), phase(R, "completed"));
    await running;
    expect(asker.ids()).toEqual([]);
    expect(answers).toEqual([
      { kind: "deny", reason: NO_ONE_COULD_ANSWER },
      { kind: "deny", reason: NO_ONE_COULD_ANSWER },
    ]);
    expect(renderer.answered.map((a) => a.choice)).toEqual(["", ""]);
  });

  it("answers the rest as an unattended run once Ctrl-D closes the input mid-question", async () => {
    const { stream, asker, renderer, answers, running } = person();
    stream.push(...waitingTurn());
    await turns();
    asker.closed = true;
    asker.last().reply({ kind: "deny", reason: "closed" });
    await turns();
    stream.push(confirmed(R, "c1", "deny"), idle("requires_action", [`${R}.c2`]));
    await turns();
    stream.push(phase(R, "completed"));
    await running;
    expect(asker.ids()).toEqual([`${R}.c1`]);
    expect(answers).toEqual([
      [`${R}.c1`, { kind: "deny", reason: "closed" }],
      [`${R}.c2`, { kind: "deny", reason: NO_ONE_COULD_ANSWER }],
    ]);
    expect(renderer.answered.map((a) => a.choice)).toEqual(["person", ""]);
  });

  it("ends with the re-attach message when a closed asker's flag answer fails for good", async () => {
    const stream = feed();
    const asker = Object.assign(new FakeAsker(), { closed: true });
    const running = runHeadlessStream(
      deps({
        follow: (signal) => stream.follow(signal),
        asker,
        sessionId: "ses_9",
        answer: async () => {
          throw new ConnectError("nope", Code.PermissionDenied);
        },
      }),
    );
    stream.push(...waitingTurn());
    const result = await running;
    expect(result.error).toContain("Failed to answer the shell call");
    expect(result.error).toContain("stigmer resume ses_9");
  });

  it("ends waiting on the host app after a closed asker's flag answers", async () => {
    const stream = feed();
    const asker = Object.assign(new FakeAsker(), { closed: true });
    const answers: string[] = [];
    const running = runHeadlessStream(deps({ follow: (signal) => stream.follow(signal), asker, answer: async (id) => void answers.push(id) }));
    stream.push(
      user(R, "register"),
      phase(R, "running"),
      use(R, "c1", "shell", { permission: "ask" }),
      asked(R, "c1"),
      customUse(R, "c2", "show_registration_form"),
      idle("requires_action", [`${R}.c1`, `${R}.c2`]),
    );
    const result = await running;
    expect(answers).toEqual([`${R}.c1`]);
    expect([result.phase, result.waitingOnHost.map((call) => call.id)]).toEqual(["waiting", [`${R}.c2`]]);
  });

  it("asks nothing more when the turn ends while the person's answer is in flight", async () => {
    let release = (): void => {};
    const { stream, asker, running } = person({ answer: () => new Promise<void>((resolve) => (release = resolve)) });
    stream.push(...waitingTurn());
    await turns();
    asker.last().reply({ kind: "allow" });
    await turns();
    stream.push(confirmed(R, "c1", "allow"), idle("requires_action", [`${R}.c2`]), phase(R, "cancelled"));
    expect((await running).phase).toBe("cancelled");
    release();
    await turns();
    expect(asker.ids()).toEqual([`${R}.c1`]);
  });

  it("ends the drive with the message when answering throws", async () => {
    const renderer = Object.assign(new RecordingRenderer(), {
      answering(): void {
        throw new Error("the renderer broke");
      },
    });
    const { stream, asker, running } = person({ renderer });
    stream.push(...waitingTurn());
    await turns();
    asker.last().reply({ kind: "allow" });
    const result = await running;
    expect(result.error).toBe("the renderer broke");
    expect(stream.seen.signal?.aborted).toBe(true);
  });

  it("withdraws a question answered from the console, and asks the next", async () => {
    const { stream, asker, renderer, answers, running } = person();
    stream.push(...waitingTurn());
    await turns();
    const first = asker.last();
    stream.push(confirmed(R, "c1", "allow"), idle("requires_action", [`${R}.c2`]));
    await turns();
    expect(first.signal.aborted).toBe(true);
    expect(renderer.withdrawnIds).toEqual([`${R}.c1`]);
    expect(asker.ids()).toEqual([`${R}.c1`, `${R}.c2`]);
    first.reply(undefined);
    asker.last().reply({ kind: "allow" });
    stream.push(phase(R, "completed"));
    await running;
    expect(answers.map(([id]) => id)).toEqual([`${R}.c2`]);
  });

  it("keeps a question open while the ask still waits under a newer status", async () => {
    const { stream, asker, renderer, running } = person();
    stream.push(...waitingTurn());
    await turns();
    stream.push(confirmed(R, "c2", "allow"), idle("requires_action", [`${R}.c1`]));
    await turns();
    expect(asker.last().signal.aborted).toBe(false);
    expect(renderer.withdrawnIds).toEqual([]);
    asker.last().reply({ kind: "allow" });
    stream.push(phase(R, "completed"));
    await running;
    expect(asker.ids()).toEqual([`${R}.c1`]);
  });

  it("draws the folds that arrived while a question was open once it closes", async () => {
    const { stream, asker, renderer, running } = person();
    stream.push(...waitingTurn());
    await turns();
    const drawn = renderer.folds.length;
    stream.push(said(R, 0, "while you think"));
    await turns();
    expect(renderer.folds).toHaveLength(drawn);
    asker.last().reply({ kind: "allow" });
    await turns();
    expect(renderer.folds).toHaveLength(drawn + 1);
    expect(renderer.folds.at(-1)?.turns.at(-1)?.answer).toBe("while you think");
    stream.push(phase(R, "completed"));
    await running;
  });

  it("closes an open question when the turn ends, and draws the last fold", async () => {
    const { stream, asker, renderer, running } = person();
    stream.push(...waitingTurn());
    await turns();
    stream.push(said(R, 0, "stopped"), phase(R, "cancelled"));
    const result = await running;
    expect(result.phase).toBe("cancelled");
    expect(asker.last().signal.aborted).toBe(true);
    expect(renderer.folds.at(-1)?.turns.at(-1)?.answer).toBe("stopped");
    expect(stream.seen.signal?.aborted).toBe(true);
  });

  it("ends with the re-attach message when the person's answer fails for good", async () => {
    const { stream, asker, running } = person({
      sessionId: "ses_9",
      answer: async () => {
        throw new ConnectError("nope", Code.PermissionDenied);
      },
    });
    stream.push(...waitingTurn());
    await turns();
    asker.last().reply({ kind: "allow" });
    const result = await running;
    expect(result.error).toContain("Failed to answer the shell call");
    expect(result.error).toContain("stigmer resume ses_9");
    expect(stream.seen.signal?.aborted).toBe(true);
  });

  it("returns stopped when Ctrl-C leaves the question unanswered", async () => {
    const controller = new AbortController();
    const { stream, asker, answers, running } = person({ signal: controller.signal });
    stream.push(...waitingTurn());
    await turns();
    controller.abort();
    asker.last().reply(undefined);
    expect(await running).toEqual({ phase: "", error: "", turn: undefined, waitingOnHost: [] });
    expect(answers).toEqual([]);
  });

  it("asks about the asks an idle names beside a host app's call, then ends waiting on the app", async () => {
    const { stream, asker, running } = person();
    stream.push(
      user(R, "register"),
      phase(R, "running"),
      use(R, "c1", "shell", { permission: "ask" }),
      asked(R, "c1"),
      customUse(R, "c2", "show_registration_form"),
      idle("requires_action", [`${R}.c1`, `${R}.c2`]),
    );
    await turns();
    asker.last().reply({ kind: "allow" });
    await turns();
    stream.push(confirmed(R, "c1", "allow"), idle("requires_action", [`${R}.c2`]));
    const result = await running;
    expect([result.phase, result.waitingOnHost.map((call) => call.id)]).toEqual(["waiting", [`${R}.c2`]]);
    expect(stream.seen.signal?.aborted).toBe(true);
  });
});

describe("renderReplay", () => {
  it("hands each stored event to the renderer, then the fold of them all", () => {
    const renderer = new RecordingRenderer();
    renderReplay([user(R, "hi"), said(R, 0, "Hello."), phase(R, "completed")], renderer);
    expect(renderer.types).toEqual(["user.message", "agent.message", "stigmer.run.status"]);
    expect(renderer.folds).toHaveLength(1);
    expect(renderer.folds[0]?.turns[0]?.answer).toBe("Hello.");
  });
});
